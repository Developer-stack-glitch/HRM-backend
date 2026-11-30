const { pool } = require('../Config/dbConfig');

const withTransaction = async (fn) => {
    const conn = await pool.getConnection();
    try {
        await conn.beginTransaction();
        const result = await fn(conn);
        await conn.commit();
        return result;
    } catch (error) {
        await conn.rollback();
        throw error;
    } finally {
        conn.release();
    }
};

const normalizeVal = (val) => (val === null || val === undefined ? '' : String(val).trim().toLowerCase());

const countMatchesForRow = (users, field, row) => {
    const idKey = String(row.id);
    const nameKey = normalizeVal(row.name);
    let count = 0;
    for (const u of users) {
        const val = normalizeVal(u[field]);
        if (!val) continue;
        if (val === idKey || (nameKey && val === nameKey)) {
            count++;
        }
    }
    return count;
};

const countUsersInDepartment = (users, childDesigs, deptId, deptName) => {
    const deptIdKey = String(deptId);
    const deptNameKey = normalizeVal(deptName);
    let count = 0;
    for (const u of users) {
        const uDept = normalizeVal(u.department);
        const uDesig = normalizeVal(u.designation);
        const matchesDept = uDept && (uDept === deptIdKey || (deptNameKey && uDept === deptNameKey));
        const matchesChildDesig = uDesig && childDesigs.some(des => {
            const desIdKey = String(des.id);
            const desNameKey = normalizeVal(des.name);
            return uDesig === desIdKey || (desNameKey && uDesig === desNameKey);
        });
        if (matchesDept || matchesChildDesig) {
            count++;
        }
    }
    return count;
};

class Organization {
    // Company methods
    static async createCompany(data) {
        const { name, registration_number, email, phone, address, website, logo } = data;
        const [result] = await pool.execute(
            'INSERT INTO companies (name, registration_number, email, phone, address, website, logo) VALUES (?, ?, ?, ?, ?, ?, ?)',
            [name || null, registration_number || null, email || null, phone || null, address || null, website || null, logo || null]
        );
        return result.insertId;
    }

    static async updateCompany(id, data) {
        const { name, registration_number, email, phone, address, website, logo } = data;
        let query = 'UPDATE companies SET name = ?, registration_number = ?, email = ?, phone = ?, address = ?, website = ?';
        const params = [name || null, registration_number || null, email || null, phone || null, address || null, website || null];

        if (logo) {
            query += ', logo = ?';
            params.push(logo);
        }

        query += ' WHERE id = ?';
        params.push(id || null);

        console.log('Updating company:', { id, logo: logo || 'No change' });
        await pool.execute(query, params);
    }

    static async updateCompanyDbName(id, dbName) {
        await pool.execute('UPDATE companies SET db_name = ? WHERE id = ?', [dbName || null, id || null]);
    }

    static async updateCompanyDbUser(id, dbUser) {
        await pool.execute('UPDATE companies SET db_user = ? WHERE id = ?', [dbUser || null, id || null]);
    }

    static async getAllCompanies() {
        const [rows] = await pool.execute('SELECT * FROM companies ORDER BY created_at DESC');
        return rows;
    }

    static async getCompanyById(id) {
        const [rows] = await pool.execute('SELECT * FROM companies WHERE id = ?', [id || null]);
        return rows[0];
    }

    // Branch methods
    static async createBranch(data, poolOverride = null) {
        const { company_id, name, branch_code, address, phone } = data;
        const targetPool = poolOverride || pool;

        if (poolOverride || !company_id) {
            // Tenant database or no company_id provided: NO company_id column
            const [result] = await targetPool.execute(
                'INSERT INTO branches (name, branch_code, address, phone) VALUES (?, ?, ?, ?)',
                [name || null, branch_code || null, address || null, phone || null]
            );
            return result.insertId;
        } else {
            // Main database: HAS company_id column
            const [result] = await targetPool.execute(
                'INSERT INTO branches (company_id, name, branch_code, address, phone) VALUES (?, ?, ?, ?, ?)',
                [company_id || null, name || null, branch_code || null, address || null, phone || null]
            );
            return result.insertId;
        }
    }

    static async getAllBranches() {
        let rows;
        try {
            [rows] = await pool.execute(`
                SELECT b.*, c.name as company_name
                FROM branches b 
                LEFT JOIN companies c ON b.company_id = c.id 
                ORDER BY b.created_at DESC
            `);
        } catch (error) {
            [rows] = await pool.execute('SELECT * FROM branches ORDER BY created_at DESC');
        }
        const [users] = await pool.execute("SELECT branch FROM users WHERE branch IS NOT NULL AND branch != ''");
        return rows.map(row => ({
            ...row,
            user_count: countMatchesForRow(users, 'branch', row)
        }));
    }

    static async getBranchById(id) {
        const [rows] = await pool.execute('SELECT * FROM branches WHERE id = ?', [id || null]);
        return rows[0] || null;
    }

    static async countUsersByBranch(id, name = '') {
        const trimmedName = (name || '').trim();
        const [rows] = await pool.execute(
            `SELECT COUNT(*) as total FROM users WHERE TRIM(branch) = ? OR (? != '' AND LOWER(TRIM(branch)) = LOWER(?))`,
            [String(id), trimmedName, trimmedName]
        );
        return rows[0].total;
    }

    static async updateBranch(id, data) {
        const { name, branch_code, address, phone } = data;
        const newName = (name || '').trim();

        return withTransaction(async (conn) => {
            const [existingRows] = await conn.execute('SELECT * FROM branches WHERE id = ?', [id]);
            const existing = existingRows[0];
            if (!existing) return null;

            const oldName = (existing.name || '').trim();

            await conn.execute(
                'UPDATE branches SET name = ?, branch_code = ?, address = ?, phone = ? WHERE id = ?',
                [newName, branch_code || null, address || null, phone || null, id]
            );

            if (oldName && oldName !== newName) {
                // Propagate renamed branch to any text-stored branch columns across the DB
                await conn.execute('UPDATE users SET branch = ? WHERE LOWER(TRIM(branch)) = LOWER(?)', [newName, oldName]);
                await conn.execute('UPDATE jobs SET branch = ? WHERE LOWER(TRIM(branch)) = LOWER(?)', [newName, oldName]);
                await conn.execute('UPDATE assets SET branch = ? WHERE LOWER(TRIM(branch)) = LOWER(?)', [newName, oldName]);
            }

            return { ...existing, name: newName, branch_code, address, phone };
        });
    }

    static async deleteBranch(id) {
        const [result] = await pool.execute('DELETE FROM branches WHERE id = ?', [id]);
        return result.affectedRows;
    }

    // Designation methods
    static async createDesignation(data, poolOverride = null) {
        const { company_id, department_id, name, description } = data;
        const targetPool = poolOverride || pool;

        if (poolOverride || !company_id) {
            // Tenant database or no company_id: NO company_id column
            const [result] = await targetPool.execute(
                'INSERT INTO designations (department_id, name, description) VALUES (?, ?, ?)',
                [department_id || null, name, description || null]
            );
            return result.insertId;
        } else {
            // Main database: HAS company_id and department_id
            const [result] = await targetPool.execute(
                'INSERT INTO designations (company_id, department_id, name, description) VALUES (?, ?, ?, ?)',
                [company_id || null, department_id || null, name, description || null]
            );
            return result.insertId;
        }
    }

    static async getAllDesignations() {
        let rows;
        try {
            [rows] = await pool.execute(`
                SELECT d.*, c.name as company_name, dep.name as department_name
                FROM designations d 
                LEFT JOIN companies c ON d.company_id = c.id 
                LEFT JOIN departments dep ON d.department_id = dep.id 
                ORDER BY d.created_at DESC
            `);
        } catch (error) {
            [rows] = await pool.execute(`
                SELECT d.*, dep.name as department_name
                FROM designations d 
                LEFT JOIN departments dep ON d.department_id = dep.id 
                ORDER BY d.created_at DESC
            `);
        }
        const [users] = await pool.execute("SELECT designation FROM users WHERE designation IS NOT NULL AND designation != ''");
        return rows.map(row => ({
            ...row,
            user_count: countMatchesForRow(users, 'designation', row)
        }));
    }

    static async getDesignationById(id) {
        const [rows] = await pool.execute('SELECT * FROM designations WHERE id = ?', [id || null]);
        return rows[0] || null;
    }

    static async countUsersByDesignation(id, name = '') {
        const trimmedName = (name || '').trim();
        const [rows] = await pool.execute(
            `SELECT COUNT(*) as total FROM users WHERE TRIM(designation) = ? OR (? != '' AND LOWER(TRIM(designation)) = LOWER(?))`,
            [String(id), trimmedName, trimmedName]
        );
        return rows[0].total;
    }

    static async updateDesignation(id, data) {
        const { department_id, name, description } = data;
        const newName = (name || '').trim();
        const newDeptId = department_id ? String(department_id) : null;

        return withTransaction(async (conn) => {
            const [existingRows] = await conn.execute('SELECT * FROM designations WHERE id = ?', [id]);
            const existing = existingRows[0];
            if (!existing) return null;

            const oldName = (existing.name || '').trim();
            const oldDeptId = existing.department_id ? String(existing.department_id) : null;

            await conn.execute(
                'UPDATE designations SET department_id = ?, name = ?, description = ? WHERE id = ?',
                [newDeptId, newName, description || null, id]
            );

            if (oldName && oldName !== newName) {
                await conn.execute('UPDATE users SET designation = ? WHERE LOWER(TRIM(designation)) = LOWER(?)', [newName, oldName]);
                await conn.execute('UPDATE payroll_items SET designation = ? WHERE LOWER(TRIM(designation)) = LOWER(?)', [newName, oldName]);
            }

            if (newDeptId && oldDeptId !== newDeptId) {
                // Keep users mapped to this designation aligned with its new parent department
                await conn.execute(
                    `UPDATE users SET department = ? WHERE TRIM(designation) = ? OR (? != '' AND LOWER(TRIM(designation)) = LOWER(?))`,
                    [newDeptId, String(id), newName, newName]
                );
            }

            return { ...existing, department_id: newDeptId, name: newName, description };
        });
    }

    static async deleteDesignation(id) {
        const [result] = await pool.execute('DELETE FROM designations WHERE id = ?', [id]);
        return result.affectedRows;
    }

    // Shift methods
    static async createShift(data) {
        const { name, start_time, end_time } = data;
        const [result] = await pool.execute(
            'INSERT INTO shifts (name, start_time, end_time) VALUES (?, ?, ?)',
            [name || null, start_time || null, end_time || null]
        );
        return result.insertId;
    }

    static async getAllShifts() {
        const [rows] = await pool.execute('SELECT * FROM shifts ORDER BY created_at DESC');
        const [users] = await pool.execute('SELECT id, shift FROM users');
        let rosterRows = [];
        try {
            [rosterRows] = await pool.execute('SELECT DISTINCT shift_id, user_id FROM shift_roster');
        } catch {
            rosterRows = [];
        }
        const rosterByShift = new Map();
        for (const r of rosterRows) {
            const key = String(r.shift_id);
            if (!rosterByShift.has(key)) rosterByShift.set(key, new Set());
            rosterByShift.get(key).add(String(r.user_id));
        }

        return rows.map(row => {
            const idKey = String(row.id);
            const nameKey = normalizeVal(row.name);
            const rosterUsers = rosterByShift.get(idKey) || new Set();
            let count = 0;
            for (const u of users) {
                const shiftVal = normalizeVal(u.shift);
                const matchesUserShift = shiftVal && (shiftVal === idKey || (nameKey && shiftVal === nameKey));
                if (matchesUserShift || rosterUsers.has(String(u.id))) {
                    count++;
                }
            }
            return { ...row, user_count: count };
        });
    }

    static async getShiftById(id) {
        const [rows] = await pool.execute('SELECT * FROM shifts WHERE id = ?', [id || null]);
        return rows[0] || null;
    }

    static async countUsersByShift(id, name = '') {
        const trimmedName = (name || '').trim();
        const [rows] = await pool.execute(
            `SELECT COUNT(*) as total FROM users u 
             WHERE TRIM(u.shift) = ? 
                OR (? != '' AND LOWER(TRIM(u.shift)) = LOWER(?))
                OR EXISTS (SELECT 1 FROM shift_roster sr WHERE sr.shift_id = ? AND sr.user_id = u.id)`,
            [String(id), trimmedName, trimmedName, id]
        );
        return rows[0].total;
    }

    static async updateShift(id, data) {
        const { name, start_time, end_time } = data;
        const newName = (name || '').trim();

        return withTransaction(async (conn) => {
            const [existingRows] = await conn.execute('SELECT * FROM shifts WHERE id = ?', [id]);
            const existing = existingRows[0];
            if (!existing) return null;

            const oldName = (existing.name || '').trim();
            const oldFormatted = `${oldName} (${existing.start_time} - ${existing.end_time})`;
            const newFormatted = `${newName} (${start_time} - ${end_time})`;

            await conn.execute(
                'UPDATE shifts SET name = ?, start_time = ?, end_time = ? WHERE id = ?',
                [newName, start_time, end_time, id]
            );

            if (oldName && oldName !== newName) {
                await conn.execute('UPDATE users SET shift = ? WHERE LOWER(TRIM(shift)) = LOWER(?)', [newName, oldName]);
                await conn.execute('UPDATE biometric_logs SET shift = ? WHERE LOWER(TRIM(shift)) = LOWER(?)', [newName, oldName]);
            }

            if (oldFormatted !== newFormatted) {
                await conn.execute('UPDATE biometric_logs SET shift = ? WHERE shift = ?', [newFormatted, oldFormatted]);
            }

            return { ...existing, name: newName, start_time, end_time };
        });
    }

    static async deleteShift(id) {
        const [result] = await pool.execute('DELETE FROM shifts WHERE id = ?', [id]);
        return result.affectedRows;
    }

    // Department methods
    static async createDepartment(data, poolOverride = null) {
        const { company_id, name, description } = data;
        const targetPool = poolOverride || pool;

        if (poolOverride || !company_id) {
            // Tenant database or no company_id: NO company_id column
            const [result] = await targetPool.execute(
                'INSERT INTO departments (name, description) VALUES (?, ?)',
                [name, description || null]
            );
            return result.insertId;
        } else {
            // Main database: HAS company_id
            const [result] = await targetPool.execute(
                'INSERT INTO departments (company_id, name, description) VALUES (?, ?, ?)',
                [company_id || null, name, description || null]
            );
            return result.insertId;
        }
    }

    static async getAllDepartments() {
        let rows;
        try {
            [rows] = await pool.execute(`
                SELECT d.*, d.name AS department_name, c.name as company_name
                FROM departments d 
                LEFT JOIN companies c ON d.company_id = c.id 
                ORDER BY d.created_at DESC
            `);
        } catch (error) {
            [rows] = await pool.execute('SELECT *, name AS department_name FROM departments ORDER BY created_at DESC');
        }
        const [users] = await pool.execute('SELECT department, designation FROM users');
        const [desigs] = await pool.execute('SELECT id, department_id, name FROM designations');
        const desigsByDept = new Map();
        for (const des of desigs) {
            const dKey = String(des.department_id);
            if (!desigsByDept.has(dKey)) desigsByDept.set(dKey, []);
            desigsByDept.get(dKey).push(des);
        }

        return rows.map(row => ({
            ...row,
            user_count: countUsersInDepartment(users, desigsByDept.get(String(row.id)) || [], row.id, row.name)
        }));
    }

    static async getDepartmentById(id) {
        const [rows] = await pool.execute('SELECT * FROM departments WHERE id = ?', [id || null]);
        return rows[0] || null;
    }

    static async countUsersByDepartment(id, name = '') {
        const [users] = await pool.execute('SELECT department, designation FROM users');
        const [childDesigs] = await pool.execute('SELECT id, name FROM designations WHERE department_id = ?', [id]);
        return countUsersInDepartment(users, childDesigs, id, name);
    }

    static async updateDepartment(id, data) {
        const { name, description } = data;
        const newName = (name || '').trim();

        return withTransaction(async (conn) => {
            const [existingRows] = await conn.execute('SELECT * FROM departments WHERE id = ?', [id]);
            const existing = existingRows[0];
            if (!existing) return null;

            const oldName = (existing.name || '').trim();

            await conn.execute(
                'UPDATE departments SET name = ?, description = ? WHERE id = ?',
                [newName, description || null, id]
            );

            if (oldName && oldName !== newName) {
                await conn.execute('UPDATE users SET department = ? WHERE LOWER(TRIM(department)) = LOWER(?)', [newName, oldName]);
                await conn.execute('UPDATE jobs SET department = ? WHERE LOWER(TRIM(department)) = LOWER(?)', [newName, oldName]);
                await conn.execute('UPDATE payroll_items SET department = ? WHERE LOWER(TRIM(department)) = LOWER(?)', [newName, oldName]);
            }

            return { ...existing, name: newName, description };
        });
    }

    static async deleteDepartment(id) {
        const [result] = await pool.execute('DELETE FROM departments WHERE id = ?', [id]);
        return result.affectedRows;
    }

    static async deleteCompany(id) {
        // 1. Get company details to find db_name and db_user
        const [rows] = await pool.execute('SELECT db_name, db_user FROM companies WHERE id = ?', [id || null]);
        const company = rows[0];

        // 2. Delete company from main database
        await pool.execute('DELETE FROM companies WHERE id = ?', [id || null]);

        // 3. Drop the tenant database and user if they exist
        if (company) {
            if (company.db_name) {
                await pool.execute(`DROP DATABASE IF EXISTS \`${company.db_name}\``);
            }
            if (company.db_user) {
                try {
                    await pool.execute(`DROP USER IF EXISTS ?@'localhost'`, [company.db_user]);
                    await pool.execute(`DROP USER IF EXISTS ?@'%'`, [company.db_user]);
                } catch (dropError) {
                    console.error(`Error dropping database user ${company.db_user}:`, dropError.message);
                }
            }
        }
    }

    static async getAllEmploymentTypes() {
        const [rows] = await pool.execute('SELECT * FROM employment_types ORDER BY name ASC');
        return rows;
    }

    static async getAllWorkLocations() {
        const [rows] = await pool.execute('SELECT * FROM work_locations ORDER BY name ASC');
        return rows;
    }

    static async getMetadata() {
        const [branches] = await pool.execute('SELECT * FROM branches');
        const [departments] = await pool.execute('SELECT * FROM departments');
        const [shifts] = await pool.execute('SELECT * FROM shifts');
        const [employmentTypes] = await pool.execute('SELECT * FROM employment_types');
        const [workLocations] = await pool.execute('SELECT * FROM work_locations');
        return { branches, departments, shifts, employmentTypes, workLocations };
    }
}

module.exports = Organization;
