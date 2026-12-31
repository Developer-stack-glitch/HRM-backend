const { User, USER_COLUMNS } = require('../models/userModel');
const SalaryStructure = require('../models/salaryStructureModel');
const Organization = require('../models/organizationModel');
const { pool } = require('../Config/dbConfig');
const ExcelJS = require('exceljs');
const fs = require('fs');
const bcrypt = require('bcryptjs');
const { sendOnboardingEmails, generateRandomPassword } = require('../utils/onboardingEmail');
const { verifySmtpConnection, sendEmail } = require('../utils/emailService');
const { isUserAdmin } = require('../middleware/authMiddleware');

const createUser = async (req, res) => {
    try {
        const userData = { ...req.body };

        // Normalize booleans from FormData (strings like "true"/"false" to 1/0)
        Object.keys(userData).forEach(key => {
            if (key === 'team_lead') {
                userData[key] = (userData[key] === 'true' || userData[key] === 1 || userData[key] === true) ? 'yes' : 'no';
            } else {
                if (userData[key] === 'true') userData[key] = 1;
                if (userData[key] === 'false') userData[key] = 0;
            }

            // Convert empty strings to null for numeric/ID fields
            if (userData[key] === '' || userData[key] === 'null' || userData[key] === 'undefined') {
                userData[key] = null;
            }
        });

        // Normalize reporting_manager (support multiple IDs as comma-separated string)
        if (userData.reporting_manager) {
            if (Array.isArray(userData.reporting_manager)) {
                userData.reporting_manager = userData.reporting_manager.map(String).filter(Boolean).join(',') || null;
            } else if (typeof userData.reporting_manager === 'string') {
                userData.reporting_manager = userData.reporting_manager.split(',').map(s => s.trim()).filter(Boolean).join(',') || null;
            }
        }

        // Automatically set company from logged in user (not chooseable)
        if (req.user && req.user.company) {
            userData.company = req.user.company;
        }

        // Handle file uploads if present
        if (req.files) {
            Object.keys(req.files).forEach(key => {
                const files = req.files[key];
                // Map frontend names like 'aadhar_file' to DB 'document_aadhar'
                const baseName = key.replace('_file', '');
                const dbKey = `document_${baseName}`;

                if (files.length > 1 || key === 'payslips') {
                    userData[dbKey] = JSON.stringify(files.map(f => f.path.replace(/\\/g, '/')));
                } else {
                    userData[dbKey] = files[0].path.replace(/\\/g, '/');
                }
            });
        }

        // Resolve numeric role ID to string name if needed
        if (userData.role && !isNaN(userData.role)) {
            const [roleRows] = await pool.execute('SELECT role FROM role_permissions WHERE id = ?', [userData.role]);
            if (roleRows.length > 0) {
                userData.role = roleRows[0].role;
            }
        }

        // Security: Prevent non-superadmin from creating a superadmin account
        if (
            userData.role &&
            String(userData.role).toLowerCase().trim() === 'superadmin' &&
            String(req.user?.role || '').toLowerCase().trim() !== 'superadmin'
        ) {
            return res.status(403).json({ message: 'Forbidden: Only Superadmin can assign the Superadmin role.' });
        }

        // 3. Validate mandatory fields
        const mandatoryFields = ['department', 'designation', 'branch', 'shift', 'reporting_manager'];
        for (const field of mandatoryFields) {
            if (!userData[field]) {
                const label = field.charAt(0).toUpperCase() + field.slice(1);
                return res.status(400).json({ message: `${label} is mandatory.` });
            }
        }

        // 4. Prevent duplicate Employee ID, Biometric ID, and Office Mail ID
        if (userData.emp_id) {
            const [existingEmpId] = await pool.execute('SELECT id, employee_name FROM users WHERE emp_id = ?', [userData.emp_id.toString().trim()]);
            if (existingEmpId.length > 0) {
                const owner = existingEmpId[0].employee_name ? ` (assigned to ${existingEmpId[0].employee_name})` : '';
                return res.status(400).json({ message: `Employee ID "${userData.emp_id}" is already assigned to another staff${owner}.` });
            }
        }

        if (userData.biometric_id) {
            const [existingBioId] = await pool.execute('SELECT id, employee_name FROM users WHERE biometric_id = ?', [userData.biometric_id.toString().trim()]);
            if (existingBioId.length > 0) {
                const owner = existingBioId[0].employee_name ? ` (assigned to ${existingBioId[0].employee_name})` : '';
                return res.status(400).json({ message: `Biometric ID "${userData.biometric_id}" is already assigned to another staff${owner}.` });
            }
        }

        const mailToCheck = (userData.off_mail_id || userData.email || '').toString().trim();
        if (mailToCheck) {
            const [existingMail] = await pool.execute('SELECT id, employee_name FROM users WHERE off_mail_id = ? OR email = ?', [mailToCheck, mailToCheck]);
            if (existingMail.length > 0) {
                const owner = existingMail[0].employee_name ? ` (assigned to ${existingMail[0].employee_name})` : '';
                return res.status(400).json({ message: `Office Mail ID "${mailToCheck}" is already registered to another staff${owner}.` });
            }
        }

        // Restriction: Only one Team Lead per department
        if (userData.team_lead === 'yes' && userData.department) {
            const [existingLead] = await pool.execute(
                'SELECT employee_name FROM users WHERE department = ? AND team_lead = "yes"',
                [userData.department]
            );
            if (existingLead.length > 0) {
                return res.status(400).json({
                    message: `Department already has a Team Lead: ${existingLead[0].employee_name}. Only one Team Lead is allowed per department.`
                });
            }
        }

        // 5. Ensure name and email are always set
        if (!userData.name && userData.employee_name) {
            userData.name = userData.employee_name;
        }
        if (!userData.email) {
            userData.email = userData.off_mail_id || userData.per_mail_id;
        }

        // Auto-generate random alphanumeric password (letters & numbers) for newly created employee
        const rawPassword = (!userData.password || userData.password === 'password123' || userData.password === 'acte@123')
            ? generateRandomPassword(10)
            : userData.password;
        userData.password = rawPassword;

        const userId = await User.create(userData);

        // Dispatch onboarding welcome email with credentials to both official and personal email addresses
        let emailResults = [];
        let emailWarning = null;
        try {
            const emailDispatch = await sendOnboardingEmails({ userId, rawPassword });
            if (emailDispatch && emailDispatch.results) {
                emailResults = emailDispatch.results;
                if (!emailDispatch.success) {
                    emailWarning = emailDispatch.summary || 'Failed to deliver onboarding email';
                }
            }
        } catch (emailErr) {
            console.error('Non-blocking onboarding email error:', emailErr);
            emailWarning = emailErr.message;
        }

        res.status(201).json({ 
            message: 'User created successfully', 
            userId,
            emailDispatched: emailResults,
            emailWarning
        });
    } catch (error) {
        console.error('Error creating user:', error);
        let message = 'Error creating user';
        let statusCode = 500;

        if (error.code === 'ER_DUP_ENTRY') {
            statusCode = 400;
            if (error.message.includes('email')) message = 'This email address is already registered. Please use a different email.';
            else if (error.message.includes('emp_id')) message = 'This Employee ID is already in use.';
            else if (error.message.includes('biometric_id')) message = 'This Biometric ID is already in use.';
            else message = 'A record with this information already exists.';
        } else if (error.code === 'ER_TRUNCATED_WRONG_VALUE_FOR_FIELD' || error.code === 'ER_WRONG_VALUE_COUNT_ON_ROW') {
            statusCode = 400;
            message = 'Invalid data provided for one or more fields. Please check your inputs.';
        } else if (error.code === 'ER_NO_REFERENCED_ROW_2' || error.code === 'ER_NO_REFERENCED_ROW') {
            statusCode = 400;
            message = 'One of the selected options (Department, Role, etc.) is invalid or no longer exists.';
        } else if (error.code === 'ER_DATA_TOO_LONG') {
            statusCode = 400;
            message = 'One of the fields contains too much information. Please shorten your input.';
        } else if (error.message.includes('Incorrect integer value')) {
            statusCode = 400;
            message = 'A numeric field received an invalid value. Please ensure all selections are correct.';
        } else {
            // For unmapped errors, use the actual error message
            message = error.message;
        }

        res.status(statusCode).json({ 
            message, 
            error: error.message,
            code: error.code
        });
    }
};

const getMilestones = async (req, res) => {
    try {
        const [rows] = await pool.execute(`
            SELECT 
                u.id, 
                u.employee_name, 
                u.dob, 
                u.doj, 
                d.name as department_name
            FROM users u
            LEFT JOIN departments d ON u.department = d.id
            WHERE u.role != 'superadmin'
        `);
        res.status(200).json(rows);
    } catch (error) {
        console.error('Error fetching milestones:', error);
        res.status(500).json({ message: 'Error fetching milestones', error: error.message });
    }
};

const getUsers = async (req, res) => {
    try {
        const { page = 1, limit = 10, search = '', ...queryFilters } = req.query;
        const userRole = req.user.role;
        const userId = req.user.id;

        // Normalize keys (remove [] if present) and remove pagination/search params
        const filters = {};
        Object.keys(queryFilters).forEach(key => {
            const cleanKey = key.replace('[]', '');
            if (!['page', 'limit', 'search'].includes(cleanKey)) {
                filters[cleanKey] = queryFilters[key];
            }
        });

        // Security: If not an administrator or HR, they can only "get" themselves
        if (!isUserAdmin(req.user)) {
            const result = await User.findById(userId);
            return res.status(200).json({
                users: result ? [result] : [],
                total: result ? 1 : 0
            });
        }

        const result = await User.getPaginated(parseInt(page), parseInt(limit), search, filters);
        res.status(200).json(result);
    } catch (error) {
        console.error('Error fetching users:', error);
        res.status(500).json({ message: 'Error fetching users', error: error.message });
    }
};

const getUserAttendance = async (req, res) => {
    try {
        const { page = 1, limit = 10, search = '', ...queryFilters } = req.query;
        const userRole = req.user.role;
        const userId = req.user.id;

        const filters = {};
        Object.keys(queryFilters).forEach(key => {
            const cleanKey = key.replace('[]', '');
            if (!['page', 'limit', 'search'].includes(cleanKey)) {
                filters[cleanKey] = queryFilters[key];
            }
        });

        if (userRole === 'employee') {
            const user = await User.findById(userId);
            return res.status(200).json({
                users: user ? [user] : [],
                total: user ? 1 : 0
            });
        }

        const result = await User.getUserAttendance(parseInt(page), parseInt(limit), search, filters);
        res.status(200).json(result);
    } catch (error) {
        console.error('Error fetching user attendance:', error);
        res.status(500).json({ message: 'Error fetching user attendance', error: error.message });
    }
};

const getUserById = async (req, res) => {
    try {
        const user = await User.findById(req.params.id);
        if (!user) {
            return res.status(404).json({ message: 'User not found' });
        }

        const caller = req.user;
        const isOwner = caller && String(caller.id) === String(req.params.id);
        const isAdmin = isUserAdmin(caller);

        // Security: If caller is not an Admin/HR and not the profile owner, redact sensitive financial and PII fields
        if (!isAdmin && !isOwner) {
            delete user.aadhar;
            delete user.pan;
            delete user.bank_ac_no;
            delete user.ifsc;
            delete user.uan;
            delete user.year_gross_salary;
            delete user.variable;
            delete user.travel_allowance;
            delete user.employer_epfo;
            delete user.epf;
            delete user.pt;
            delete user.last_increment;
            delete user.upcoming_increment;
            delete user.increment_type;
            delete user.per_contact_no;
            delete user.per_mail_id;
            delete user.temp_address;
            delete user.perm_address;
            delete user.father_spouse_name;
            delete user.father_spouse_contact;
            delete user.mother_name;
            delete user.mother_contact;
            delete user.document_resume;
            delete user.document_test_paper;
            delete user.document_10th;
            delete user.document_12th;
            delete user.document_ug;
            delete user.document_pg;
            delete user.document_aadhar;
            delete user.document_pan;
            delete user.document_passbook;
            delete user.document_relieving_letter;
            delete user.document_exp_letter;
            delete user.document_payslips;
            delete user.document_emp_details_form;
        }

        res.status(200).json(user);
    } catch (error) {
        console.error('Error fetching user:', error);
        res.status(500).json({ message: 'Error fetching user' });
    }
};

const getProfile = async (req, res) => {
    try {
        const user = await User.findById(req.user.id);
        if (!user) {
            return res.status(404).json({ message: 'User not found' });
        }
        res.status(200).json(user);
    } catch (error) {
        console.error('Error fetching profile:', error);
        res.status(500).json({ message: 'Error fetching profile', error: error.message });
    }
};

const updateUser = async (req, res) => {
    try {
        const { id } = req.params;
        const caller = req.user;
        const isAdmin = isUserAdmin(caller);

        // Security Check 1: Employees can only edit their own account
        if (!isAdmin && String(caller.id) !== String(id)) {
            return res.status(403).json({ message: "Forbidden: You are not authorized to edit another user's profile." });
        }

        // Security Check 2: Protect Superadmin accounts from being edited by non-superadmins
        const [targetUserRows] = await pool.execute('SELECT id, role FROM users WHERE id = ?', [id]);
        if (targetUserRows.length === 0) {
            return res.status(404).json({ message: 'User not found' });
        }
        const targetUser = targetUserRows[0];
        if (targetUser.role === 'superadmin' && caller.role !== 'superadmin') {
            return res.status(403).json({ message: 'Forbidden: Only Superadmin can modify a Superadmin account.' });
        }

        const rawData = { ...req.body };
        const userData = {};

        // Security Check 3: Field Allowlist enforcement
        // Non-admin employees are strictly prohibited from modifying roles, salary, organizational IDs, etc.
        const EMPLOYEE_ALLOWED_FIELDS = [
            'off_contact_no', 'per_contact_no', 'per_mail_id', 'blood_group',
            'mother_tongue', 'temp_address', 'perm_address', 'father_spouse_name',
            'father_spouse_contact', 'mother_name', 'mother_contact', 'password'
        ];

        Object.keys(rawData).forEach(key => {
            if (isAdmin) {
                // Admin cannot escalate someone to superadmin unless caller is superadmin
                if (key === 'role' && rawData[key] === 'superadmin' && caller.role !== 'superadmin') {
                    return;
                }
                userData[key] = rawData[key];
            } else if (EMPLOYEE_ALLOWED_FIELDS.includes(key)) {
                userData[key] = rawData[key];
            }
        });

        // Normalize booleans from FormData (strings like "true"/"false" to 1/0)
        Object.keys(userData).forEach(key => {
            if (key === 'team_lead') {
                userData[key] = (userData[key] === 'true' || userData[key] === 1 || userData[key] === true) ? 'yes' : 'no';
            } else {
                if (userData[key] === 'true') userData[key] = 1;
                if (userData[key] === 'false') userData[key] = 0;
            }

            // Convert empty strings to null for numeric/ID fields
            if (userData[key] === '' || userData[key] === 'null' || userData[key] === 'undefined') {
                userData[key] = null;
            }
        });

        // Normalize reporting_manager (support multiple IDs as comma-separated string)
        if (userData.reporting_manager) {
            if (Array.isArray(userData.reporting_manager)) {
                userData.reporting_manager = userData.reporting_manager.map(String).filter(Boolean).join(',') || null;
            } else if (typeof userData.reporting_manager === 'string') {
                userData.reporting_manager = userData.reporting_manager.split(',').map(s => s.trim()).filter(Boolean).join(',') || null;
            }
        }

        // Handle existing files and new uploads
        // First, check for any existing files sent back
        Object.keys(userData).forEach(key => {
            if (key.endsWith('_existing')) {
                const realKey = key.replace('_existing', '');
                const baseName = realKey.replace('_file', '');
                const dbKey = `document_${baseName}`;
                userData[dbKey] = userData[key];
                delete userData[key];
            } else if (key.endsWith('_existing[]')) {
                const realKey = key.replace('_existing[]', '');
                const baseName = realKey.replace('_file', '');
                const dbKey = `document_${baseName}`;
                // For arrays, ensure it's normalized
                let existing = userData[key];
                if (!Array.isArray(existing)) existing = [existing];
                userData[dbKey] = existing;
                delete userData[key];
            }
        });

        if (req.files) {
            Object.keys(req.files).forEach(key => {
                const files = req.files[key];
                const baseName = key.replace('_file', '');
                const dbKey = `document_${baseName}`;
                const newPaths = files.map(f => f.path);

                if (key === 'payslips') {
                    // Merge new payslips with existing ones
                    const existing = Array.isArray(userData[dbKey]) ? userData[dbKey] :
                        (typeof userData[dbKey] === 'string' && userData[dbKey].startsWith('[') ? JSON.parse(userData[dbKey]) : []);
                    userData[dbKey] = JSON.stringify([...existing, ...newPaths].map(p => p.replace(/\\/g, '/')));
                } else {
                    userData[dbKey] = newPaths[0].replace(/\\/g, '/');
                }
            });
        }

        // Resolve numeric role ID to string name if needed
        if (userData.role && !isNaN(userData.role)) {
            const [roleRows] = await pool.execute('SELECT role FROM role_permissions WHERE id = ?', [userData.role]);
            if (roleRows.length > 0) {
                userData.role = roleRows[0].role;
            }
        }

        // Security: Enforce superadmin escalation check AFTER resolving numeric role ID
        if (
            userData.role &&
            String(userData.role).toLowerCase().trim() === 'superadmin' &&
            String(caller.role || '').toLowerCase().trim() !== 'superadmin'
        ) {
            return res.status(403).json({ message: 'Forbidden: Only Superadmin can assign the Superadmin role.' });
        }

        // Security: Enforce password complexity when password is updated
        if (userData.password) {
            const pwd = String(userData.password);
            if (pwd.length < 8 || !/[a-zA-Z]/.test(pwd) || !/[0-9]/.test(pwd)) {
                return res.status(400).json({ message: 'Password must be at least 8 characters long and contain both letters and numbers.' });
            }
        }

        // 3. Validate mandatory fields (only if present in request, to allow partial updates like password/photo)
        const mandatoryFields = ['department', 'designation', 'branch', 'shift', 'reporting_manager'];
        for (const field of mandatoryFields) {
            if (Object.keys(userData).includes(field) && !userData[field]) {
                const label = field.charAt(0).toUpperCase() + field.slice(1);
                return res.status(400).json({ message: `${label} is mandatory.` });
            }
        }

        // 4. Prevent duplicate Employee ID, Biometric ID, or Office Mail ID (excluding current user)
        if (userData.emp_id) {
            const [existingEmpId] = await pool.execute('SELECT id, employee_name FROM users WHERE emp_id = ? AND id != ?', [userData.emp_id.toString().trim(), id]);
            if (existingEmpId.length > 0) {
                const owner = existingEmpId[0].employee_name ? ` (assigned to ${existingEmpId[0].employee_name})` : '';
                return res.status(400).json({ message: `Employee ID "${userData.emp_id}" is already assigned to another staff${owner}.` });
            }
        }

        if (userData.biometric_id) {
            const [existingBioId] = await pool.execute('SELECT id, employee_name FROM users WHERE biometric_id = ? AND id != ?', [userData.biometric_id.toString().trim(), id]);
            if (existingBioId.length > 0) {
                const owner = existingBioId[0].employee_name ? ` (assigned to ${existingBioId[0].employee_name})` : '';
                return res.status(400).json({ message: `Biometric ID "${userData.biometric_id}" is already assigned to another staff${owner}.` });
            }
        }

        const mailToCheck = (userData.off_mail_id || userData.email || '').toString().trim();
        if (mailToCheck) {
            const [existingMail] = await pool.execute('SELECT id, employee_name FROM users WHERE (off_mail_id = ? OR email = ?) AND id != ?', [mailToCheck, mailToCheck, id]);
            if (existingMail.length > 0) {
                const owner = existingMail[0].employee_name ? ` (assigned to ${existingMail[0].employee_name})` : '';
                return res.status(400).json({ message: `Office Mail ID "${mailToCheck}" is already registered to another staff${owner}.` });
            }
        }

        // Restriction: Only one Team Lead per department
        if (userData.team_lead === 'yes' && userData.department) {
            const [existingLead] = await pool.execute(
                'SELECT employee_name FROM users WHERE department = ? AND team_lead = "yes" AND id != ?',
                [userData.department, id]
            );
            if (existingLead.length > 0) {
                return res.status(400).json({
                    message: `Department already has a Team Lead: ${existingLead[0].employee_name}. Only one Team Lead is allowed per department.`
                });
            }
        }

        const affectedRows = await User.update(id, userData);
        if (affectedRows === 0) {
            return res.status(404).json({ message: 'User not found or no changes made' });
        }
        res.status(200).json({ message: 'User updated successfully' });
    } catch (error) {
        console.error('Error updating user:', error);
        let message = 'Error updating user';
        let statusCode = 500;

        if (error.code === 'ER_DUP_ENTRY') {
            statusCode = 400;
            if (error.message.includes('email')) message = 'This email address is already registered.';
            else if (error.message.includes('emp_id')) message = 'This Employee ID is already in use.';
            else if (error.message.includes('biometric_id')) message = 'This Biometric ID is already in use.';
            else message = 'The record already exists.';
        } else if (error.code === 'ER_TRUNCATED_WRONG_VALUE_FOR_FIELD') {
            statusCode = 400;
            message = 'Invalid data provided. Please check numeric fields and dates.';
        } else if (error.code === 'ER_NO_REFERENCED_ROW_2') {
            statusCode = 400;
            message = 'Invalid selection for one of the related fields (e.g. Department, Role).';
        } else if (error.code === 'WARN_DATA_TRUNCATED' || error.code === 'ER_DATA_TOO_LONG') {
            statusCode = 400;
            message = error.message.includes('role') 
                ? 'The selected role is not supported by the database schema. Please alter users.role to VARCHAR(100).'
                : `Invalid data length or format: ${error.message}`;
        } else if (error.message.includes('Incorrect integer value')) {
            statusCode = 400;
            message = 'Invalid numeric value provided for a field.';
        } else {
            message = error.message;
        }

        res.status(statusCode).json({ 
            message, 
            error: error.message,
            code: error.code
        });
    }
};

const deleteUser = async (req, res) => {
    try {
        const { id } = req.params;
        const caller = req.user;

        if (!isUserAdmin(caller)) {
            return res.status(403).json({ message: 'Forbidden: Administrator privileges required.' });
        }

        if (String(caller.id) === String(id)) {
            return res.status(400).json({ message: 'Forbidden: You cannot delete your own account.' });
        }

        const [rows] = await pool.execute('SELECT role FROM users WHERE id = ?', [id]);
        if (rows.length === 0) {
            return res.status(404).json({ message: 'User not found' });
        }
        if (rows[0].role === 'superadmin') {
            return res.status(400).json({ message: 'Forbidden: Superadmin account cannot be deleted.' });
        }

        const affectedRows = await User.delete(id);
        if (affectedRows === 0) {
            return res.status(404).json({ message: 'User not found' });
        }
        res.status(200).json({ message: 'User deleted successfully' });
    } catch (error) {
        console.error('Error deleting user:', error);
        res.status(500).json({ message: 'Error deleting user' });
    }
};

const downloadBulkTemplate = async (req, res) => {
    try {
        const { salary_structure_id } = req.query;
        if (!salary_structure_id) return res.status(400).json({ message: 'Salary structure ID is required' });

        const structure = await SalaryStructure.getById(salary_structure_id);
        const components = await SalaryStructure.getComponents(salary_structure_id);

        const workbook = new ExcelJS.Workbook();
        const worksheet = workbook.addWorksheet('Employee Template');

        const baseColumns = [
            'Employee Name', 'Off Mail ID', 'Emp ID', 'Biometric ID', 'Role ID', 
            'Department ID', 'Designation ID', 'Branch ID', 'Shift ID', 
            'Employment Type ID', 'Work Location ID', 'DOJ (DD-MM-YYYY)', 'DOR (DD-MM-YYYY)',
            'DOB (DD-MM-YYYY)', 'Gender', 'Per Mail ID', 'Off Contact No', 'Per Contact No',
            'ESI No', 'PF No', 'Aadhar No', 'PAN No', 'Bank A/C No', 'IFSC Code', 'UAN',
            'Blood Group', 'Mother Tongue', 'Father/Spouse Name', 'Father/Spouse Contact',
            'Mother Name', 'Mother Contact', 'Temp Address', 'Perm Address',
            'Year Gross Salary', 'Has Work Experience? (Yes/No)', 'Allow Web Clock-In (Yes/No)', 'Team Lead (Yes/No)',
            'Reporting Manager ID'
        ];

        const componentColumns = components.map(c => c.name);
        const allColumns = [...baseColumns, ...componentColumns];

        worksheet.columns = allColumns.map(col => ({ header: col, key: col, width: 25 }));

        // Style the header row
        const headerRow = worksheet.getRow(1);
        headerRow.height = 30;
        headerRow.eachCell((cell) => {
            cell.font = { name: 'Segoe UI', size: 10, bold: true, color: { argb: 'FFFFFFFF' } };
            cell.fill = {
                type: 'pattern',
                pattern: 'solid',
                fgColor: { argb: 'FF2F75B5' }
            };
            cell.alignment = { vertical: 'middle', horizontal: 'center' };
            cell.border = {
                top: { style: 'thin', color: { argb: 'FFDBE5F1' } },
                left: { style: 'thin', color: { argb: 'FFDBE5F1' } },
                bottom: { style: 'thin', color: { argb: 'FFDBE5F1' } },
                right: { style: 'thin', color: { argb: 'FFDBE5F1' } }
            };
        });

        // Add dummy data for first row
        const dummyRow = {};
        allColumns.forEach(col => {
            if (col === 'Employee Name') dummyRow[col] = 'John Doe';
            else if (col === 'Off Mail ID') dummyRow[col] = 'john@company.com';
            else if (col === 'Emp ID') dummyRow[col] = 'EMP001';
            else if (col.includes('Date') || col.includes('DOJ') || col.includes('DOR') || col.includes('DOB')) dummyRow[col] = '01-01-1995';
            else if (['Role ID', 'Department ID', 'Designation ID', 'Branch ID', 'Shift ID'].includes(col)) dummyRow[col] = '1';
            else if (col === 'Year Gross Salary') dummyRow[col] = '500000';
            else if (['Has Work Experience? (Yes/No)', 'Allow Web Clock-In (Yes/No)', 'Team Lead (Yes/No)'].includes(col)) dummyRow[col] = 'No';
            else dummyRow[col] = '';
        });
        const dummyRowInstance = worksheet.addRow(dummyRow);

        // Add data validation (dropdowns) for Yes/No columns
        const yesNoColumns = [
            allColumns.indexOf('Has Work Experience? (Yes/No)') + 1,
            allColumns.indexOf('Allow Web Clock-In (Yes/No)') + 1,
            allColumns.indexOf('Team Lead (Yes/No)') + 1
        ];

        yesNoColumns.forEach(colIndex => {
            if (colIndex > 0) {
                const colLetter = worksheet.getColumn(colIndex).letter;
                // Apply validation to 100 rows
                for (let i = 2; i <= 100; i++) {
                    worksheet.getCell(`${colLetter}${i}`).dataValidation = {
                        type: 'list',
                        allowBlank: true,
                        formulae: ['"Yes,No"']
                    };
                }
            }
        });
        dummyRowInstance.height = 20;
        dummyRowInstance.eachCell((cell) => {
            cell.font = { name: 'Segoe UI', size: 10 };
            cell.alignment = { vertical: 'middle' };
            cell.border = {
                around: { style: 'thin', color: { argb: 'FFD9D9D9' } }
            };
        });

        res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
        res.setHeader('Content-Disposition', `attachment; filename="Template_${structure.name.replace(/\s+/g, '_')}.xlsx"`);

        await workbook.xlsx.write(res);
    } catch (error) {
        res.status(500).json({ message: 'Error generating template', error: error.message });
    }
};

const downloadReferenceIds = async (req, res) => {
    try {
        const workbook = new ExcelJS.Workbook();
        const worksheet = workbook.addWorksheet('Reference IDs');

        worksheet.columns = [
            { header: 'Type', key: 'type', width: 25 },
            { header: 'ID', key: 'id', width: 12 },
            { header: 'Name', key: 'name', width: 50 }
        ];

        // Style the header row
        const headerRow = worksheet.getRow(1);
        headerRow.height = 30;
        headerRow.eachCell((cell) => {
            cell.font = { name: 'Segoe UI', size: 11, bold: true, color: { argb: 'FFFFFFFF' } };
            cell.fill = {
                type: 'pattern',
                pattern: 'solid',
                fgColor: { argb: 'FF44546A' }
            };
            cell.alignment = { vertical: 'middle', horizontal: 'center' };
        });

        const [departments, designations, branches, shifts, structures, roles, employmentTypes, workLocations, users] = await Promise.all([
            Organization.getAllDepartments(),
            Organization.getAllDesignations(),
            Organization.getAllBranches(),
            Organization.getAllShifts(),
            SalaryStructure.getAll(req.user.company),
            pool.execute('SELECT id, role FROM role_permissions').then(([rows]) => rows),
            Organization.getAllEmploymentTypes(),
            Organization.getAllWorkLocations(),
            pool.execute('SELECT id, employee_name as name FROM users WHERE role != "superadmin"').then(([rows]) => rows)
        ]);

        const addRows = (type, data, nameKey = 'name') => {
            if (!data || data.length === 0) return;
            
            // Add a sub-header row for each section
            const subHeader = worksheet.addRow({ type: type.toUpperCase(), id: '', name: '' });
            subHeader.height = 25;
            subHeader.getCell(1).font = { name: 'Segoe UI', size: 10, bold: true, color: { argb: 'FF1F4E78' } };
            subHeader.getCell(1).fill = {
                type: 'pattern',
                pattern: 'solid',
                fgColor: { argb: 'FFDEEAF6' }
            };
            worksheet.mergeCells(`A${subHeader.number}:C${subHeader.number}`);

            data.forEach(item => {
                const row = worksheet.addRow({ 
                    type, 
                    id: item.id || item.role || item.name || 'N/A', 
                    name: item[nameKey] || item.role || item.name || 'N/A'
                });
                row.height = 20;
                row.eachCell((cell) => {
                    cell.font = { name: 'Segoe UI', size: 10 };
                    cell.alignment = { vertical: 'middle' };
                    cell.border = {
                        around: { style: 'thin', color: { argb: 'FFD9D9D9' } }
                    };
                });
            });
            worksheet.addRow({}); // Empty row
        };

        addRows('Shift', shifts);
        addRows('Department', departments, 'department_name');
        addRows('Designation', designations);
        addRows('Branch', branches);
        addRows('Salary Structure', structures);
        addRows('Role ID', roles);
        addRows('Employment Type', employmentTypes);
        addRows('Work Location', workLocations);
        addRows('Reporting Manager', users);

        res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
        res.setHeader('Content-Disposition', 'attachment; filename="User_Assignment_Reference_IDs.xlsx"');

        await workbook.xlsx.write(res);
    } catch (error) {
        res.status(500).json({ message: 'Error generating reference IDs', error: error.message });
    }
};

const bulkUploadUsers = async (req, res) => {
    try {
        if (!req.file) return res.status(400).json({ message: 'No file uploaded' });
        const { salary_structure_id } = req.body;

        const workbook = new ExcelJS.Workbook();
        await workbook.xlsx.readFile(req.file.path);
        const worksheet = workbook.getWorksheet(1);

        const rows = [];
        const [rolesData, deptsData, desigsData, branchesData, shiftsData, empTypesData, workModesData] = await Promise.all([
            pool.execute('SELECT id, role FROM role_permissions').then(([rows]) => rows),
            pool.execute('SELECT id, name FROM departments').then(([rows]) => rows),
            pool.execute('SELECT id, name FROM designations').then(([rows]) => rows),
            pool.execute('SELECT id, name FROM branches').then(([rows]) => rows),
            pool.execute('SELECT id, name, start_time, end_time FROM shifts').then(([rows]) => rows),
            pool.execute('SELECT id, name FROM employment_types').then(([rows]) => rows),
            pool.execute('SELECT id, name FROM work_locations').then(([rows]) => rows)
        ]);

        const createLookup = (data, nameKey = 'name') => {
            const idMap = {};
            const nameToIdMap = {};
            data.forEach(item => {
                const id = item.id;
                const name = (item[nameKey] || item.role || '').toString().toLowerCase().trim();
                idMap[id] = item.role || item[nameKey] || name;
                if (name) nameToIdMap[name] = id;
            });
            return { idMap, nameToIdMap };
        };

        const roleLookup = createLookup(rolesData, 'role');
        const deptLookup = createLookup(deptsData, 'name');
        const desigLookup = createLookup(desigsData, 'name');
        const branchLookup = createLookup(branchesData, 'name');
        const shiftLookup = createLookup(shiftsData, 'name');
        const empTypeLookup = createLookup(empTypesData, 'name');
        const workModeLookup = createLookup(workModesData, 'name');
        // Helper to extract plain value from ExcelJS cell (handles hyperlinks, rich text, etc.)
        const getCellValue = (value) => {
            if (value === null || value === undefined) return null;
            if (typeof value === 'object') {
                // Hyperlink: { text: '...', hyperlink: '...' }
                if (value.text !== undefined) return value.text;
                // Rich text: { richText: [{ text: '...' }, ...] }
                if (value.richText) return value.richText.map(r => r.text).join('');
                // Date object
                if (value instanceof Date) {
                    return value.toISOString().split('T')[0]; // YYYY-MM-DD
                }
                // Formula result
                if (value.result !== undefined) return value.result;
                return String(value);
            }
            return value;
        };

        const headers = [];
        worksheet.getRow(1).eachCell({ includeEmpty: true }, (cell, colNumber) => {
            headers[colNumber] = getCellValue(cell.value);
        });

        worksheet.eachRow((row, rowNumber) => {
            if (rowNumber === 1) return;
            const rowData = {};
            row.eachCell({ includeEmpty: true }, (cell, colNumber) => {
                rowData[headers[colNumber]] = getCellValue(cell.value);
            });
            rows.push(rowData);
        });

        const mapping = {
            'Employee Name': 'employee_name',
            'Off Mail ID': 'off_mail_id',
            'Emp ID': 'emp_id',
            'Biometric ID': 'biometric_id',
            'Role ID': 'role',
            'Department ID': 'department',
            'Designation ID': 'designation',
            'Branch ID': 'branch',
            'Shift ID': 'shift',
            'Employment Type ID': 'employment_type',
            'Work Location ID': 'work_location',
            'DOJ (DD-MM-YYYY)': 'doj',
            'DOR (DD-MM-YYYY)': 'dor',
            'DOB (DD-MM-YYYY)': 'dob',
            'Gender': 'gender',
            'Per Mail ID': 'per_mail_id',
            'Off Contact No': 'off_contact_no',
            'Per Contact No': 'per_contact_no',
            'ESI No': 'esi',
            'PF No': 'pf',
            'Aadhar No': 'aadhar',
            'PAN No': 'pan',
            'Bank A/C No': 'bank_ac_no',
            'IFSC Code': 'ifsc',
            'UAN': 'uan',
            'Blood Group': 'blood_group',
            'Mother Tongue': 'mother_tongue',
            'Father/Spouse Name': 'father_spouse_name',
            'Father/Spouse Contact': 'father_spouse_contact',
            'Mother Name': 'mother_name',
            'Mother Contact': 'mother_contact',
            'Temp Address': 'temp_address',
            'Perm Address': 'perm_address',
            'Year Gross Salary': 'year_gross_salary',
            'Has Work Experience? (Yes/No)': 'is_experienced',
            'Allow Web Clock-In (Yes/No)': 'web_clock_in_allowed',
            'Team Lead (Yes/No)': 'team_lead',
            'Reporting Manager ID': 'reporting_manager'
        };

        const summary = { success: 0, failed: 0, errors: [] };

        for (const rowData of rows) {
            try {
                const userData = {};
                // dynamic mapping (if any headers match USER_COLUMNS)
                Object.keys(rowData).forEach(header => {
                    let value = rowData[header];
                    // Sanitize numeric/ID fields if they have 'N/A'
                    if (value === 'N/A' || value === '') value = null;
                    
                    const normalizedHeader = header.toLowerCase().replace(/\s+/g, '_');
                    if (USER_COLUMNS.includes(normalizedHeader) && userData[normalizedHeader] === undefined) {
                        userData[normalizedHeader] = value;
                    }
                });

                // Set static mapping after dynamic to override if necessary, also sanitizing
                Object.keys(mapping).forEach(header => {
                    let value = rowData[header];
                    if (value === 'N/A' || value === '') value = null;
                    
                    // Specific parsing for date fields to ensure YYYY-MM-DD for DB
                    if (header.includes('DD-MM-YYYY') && value) {
                        const dateStr = String(value).trim();
                        if (dateStr.includes('-')) {
                            const parts = dateStr.split('-');
                            if (parts.length === 3 && parts[0].length <= 2) {
                                // Convert DD-MM-YYYY to YYYY-MM-DD
                                value = `${parts[2]}-${parts[1]}-${parts[0]}`;
                            }
                        } else if (dateStr.includes('/')) {
                            const parts = dateStr.split('/');
                            if (parts.length === 3 && parts[0].length <= 2) {
                                // Convert DD/MM/YYYY to YYYY-MM-DD
                                value = `${parts[2]}-${parts[1]}-${parts[0]}`;
                            }
                        }
                    }

                    if (value !== undefined) {
                        userData[mapping[header]] = value;
                    }
                });

                // Auto-set company
                userData.company = req.user.company;
                userData.password = generateRandomPassword(12);
                if (salary_structure_id) {
                    userData.salary_structure_id = salary_structure_id;
                }
                if (userData.reporting_manager) {
                    userData.reporting_manager = String(userData.reporting_manager).split(',').map(s => s.trim()).filter(Boolean).join(',') || null;
                }
                if (!userData.employee_name || !userData.off_mail_id || !userData.department || !userData.designation || !userData.branch || !userData.shift || !userData.reporting_manager) {
                    throw new Error(`Missing mandatory fields for row: ${JSON.stringify(rowData)}`);
                }

                // 1. Resolve role (ID or Name)
                if (userData.role) {
                    const roleVal = userData.role.toString().toLowerCase().trim();
                    if (roleLookup.idMap[userData.role]) {
                        userData.role = roleLookup.idMap[userData.role];
                    } else if (roleLookup.nameToIdMap[roleVal]) {
                        userData.role = roleLookup.idMap[roleLookup.nameToIdMap[roleVal]];
                    }
                }

                // 2. Resolve organizational units (Ensure they are IDs)
                const resolveToId = (field, lookup) => {
                    if (!userData[field]) return;
                    const val = userData[field].toString().toLowerCase().trim();
                    if (lookup.idMap[userData[field]]) {
                        // Already a valid ID
                        return;
                    } else if (lookup.nameToIdMap[val]) {
                        // It was a Name, convert to ID
                        userData[field] = lookup.nameToIdMap[val];
                    }
                };

                resolveToId('department', deptLookup);
                resolveToId('designation', desigLookup);
                resolveToId('branch', branchLookup);
                resolveToId('shift', shiftLookup);
                resolveToId('employment_type', empTypeLookup);
                resolveToId('work_location', workModeLookup);

                // Convert Yes/No to DB format
                userData.is_experienced = userData.is_experienced === 'Yes' ? 1 : 0;
                userData.web_clock_in_allowed = userData.web_clock_in_allowed === 'Yes' ? 1 : 0;
                userData.team_lead = userData.team_lead === 'Yes' ? 'yes' : 'no';

                userData.name = userData.employee_name;
                userData.email = userData.off_mail_id;

                // Auto-generate random alphanumeric password and dispatch onboarding email
                const rawPassword = generateRandomPassword(10);
                userData.password = rawPassword;

                const userId = await User.create(userData);
                summary.success++;

                // Non-blocking dispatch of onboarding email with credentials
                try {
                    await sendOnboardingEmails({ userId, rawPassword });
                } catch (bulkEmailErr) {
                    console.error(`Bulk upload onboarding email error for user ${userId} (${userData.email}):`, bulkEmailErr.message);
                }
            } catch (err) {
                summary.failed++;
                summary.errors.push({ row: rowData, message: err.message });
            }
        }

        // Cleanup: remove standard file from disk
        if (req.file && fs.existsSync(req.file.path)) {
            fs.unlinkSync(req.file.path);
        }

        res.status(200).json({ 
            message: `Bulk upload completed. ${summary.success} successful, ${summary.failed} failed.`,
            summary 
        });

    } catch (error) {
        console.error('Bulk upload error:', error);
        if (req.file && fs.existsSync(req.file.path)) {
            fs.unlinkSync(req.file.path);
        }
        res.status(500).json({ message: 'Error processing bulk upload', error: error.message });
    }
};

const checkDuplicate = async (req, res) => {
    try {
        const { field, value, excludeId } = req.query;
        if (!field || !value || !value.toString().trim()) {
            return res.status(200).json({ exists: false });
        }

        const trimmedValue = value.toString().trim();
        let query = '';
        let params = [];

        if (field === 'emp_id') {
            query = 'SELECT id, employee_name FROM users WHERE emp_id = ?';
            params.push(trimmedValue);
        } else if (field === 'biometric_id') {
            query = 'SELECT id, employee_name FROM users WHERE biometric_id = ?';
            params.push(trimmedValue);
        } else if (field === 'off_mail_id' || field === 'email') {
            query = 'SELECT id, employee_name FROM users WHERE off_mail_id = ? OR email = ?';
            params.push(trimmedValue, trimmedValue);
        } else {
            return res.status(400).json({ message: 'Invalid field for duplicate check' });
        }

        if (excludeId) {
            query += ' AND id != ?';
            params.push(excludeId);
        }

        const [rows] = await pool.execute(query, params);
        if (rows.length > 0) {
            const label = field === 'emp_id' ? 'Employee ID' : field === 'biometric_id' ? 'Biometric ID' : 'Office Mail ID';
            const owner = rows[0].employee_name ? ` (assigned to ${rows[0].employee_name})` : '';
            return res.status(200).json({
                exists: true,
                message: `${label} "${trimmedValue}" is already assigned${owner}.`
            });
        }

        return res.status(200).json({ exists: false });
    } catch (error) {
        console.error('Error checking duplicate:', error);
        res.status(500).json({ message: 'Error checking duplicate', error: error.message });
    }
};

const resendOnboardingEmail = async (req, res) => {
    try {
        const { id } = req.params;
        const user = await User.findById(id);
        if (!user) {
            return res.status(404).json({ message: 'Employee not found' });
        }

        // Generate a new secure random password
        const rawPassword = generateRandomPassword(10);
        const salt = await bcrypt.genSalt(10);
        const hashedPassword = await bcrypt.hash(rawPassword, salt);
        await pool.execute('UPDATE users SET password = ? WHERE id = ?', [hashedPassword, id]);

        // Dispatch onboarding email with new credentials
        const emailDispatch = await sendOnboardingEmails({ userId: id, rawPassword });

        if (emailDispatch && !emailDispatch.success) {
            return res.status(502).json({
                message: `Failed to deliver onboarding email: ${emailDispatch.summary || 'SMTP failure'}`,
                emailDispatched: emailDispatch.results || []
            });
        }

        res.status(200).json({
            message: 'Onboarding email resent successfully with new generated password',
            emailDispatched: emailDispatch?.results || []
        });
    } catch (error) {
        console.error('Error resending onboarding email:', error);
        res.status(500).json({ message: 'Failed to resend onboarding email', error: error.message });
    }
};

const testSmtp = async (req, res) => {
    try {
        const testEmail = req.body?.testEmail || req.query?.testEmail;
        const diag = await verifySmtpConnection();

        if (!diag.success) {
            return res.status(502).json({
                message: 'SMTP connection or authentication failed',
                diagnostic: diag
            });
        }

        let sendResult = null;
        if (testEmail) {
            try {
                const info = await sendEmail({
                    to: testEmail,
                    subject: 'HRMS SMTP Diagnostic Test',
                    text: 'This is a test email sent from the HRMS system to verify SMTP configuration.',
                    html: `
                        <div style="font-family: Arial, sans-serif; max-width: 520px; margin: 20px auto; padding: 24px; border: 1px solid #e2e8f0; border-radius: 8px;">
                            <h2 style="color: #2563eb; margin-top: 0;">HRMS SMTP Test Succeeded</h2>
                            <p style="color: #475569; font-size: 14px; line-height: 1.6;">
                                Your email delivery configuration is working correctly. Onboarding emails can now be sent to newly registered employees.
                            </p>
                            <div style="background-color: #f8fafc; padding: 12px; border-radius: 6px; font-size: 13px; color: #64748b; margin-top: 16px;">
                                Timestamp: ${new Date().toISOString()}<br/>
                                Recipient: ${testEmail}
                            </div>
                        </div>
                    `
                });
                sendResult = {
                    deliveredTo: testEmail,
                    response: info.response || info.messageId
                };
            } catch (sendErr) {
                return res.status(502).json({
                    message: `SMTP connection established, but test email delivery to ${testEmail} failed: ${sendErr.message}`,
                    error: sendErr.message,
                    diagnostic: diag
                });
            }
        }

        return res.status(200).json({
            message: testEmail
                ? `SMTP connection verified and test email delivered to ${testEmail}`
                : 'SMTP connection established and authenticated successfully',
            diagnostic: diag,
            sendResult
        });
    } catch (error) {
        console.error('Error in testSmtp:', error);
        res.status(500).json({ message: 'Error running SMTP diagnostic', error: error.message });
    }
};

const ensureCelebrationTable = async () => {
    await pool.query(`
        CREATE TABLE IF NOT EXISTS celebration_blasts (
            id INT AUTO_INCREMENT PRIMARY KEY,
            recipient_id INT NOT NULL,
            sender_id INT NULL,
            sender_name VARCHAR(150) NOT NULL DEFAULT 'A colleague',
            delivered TINYINT(1) NOT NULL DEFAULT 0,
            created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
            INDEX idx_recipient_delivered (recipient_id, delivered)
        )
    `);
};

const celebrateMilestone = async (req, res) => {
    try {
        await ensureCelebrationTable();

        const { recipientIds = [], senderName } = req.body || {};
        const uniqueIds = [...new Set(
            (Array.isArray(recipientIds) ? recipientIds : [])
                .map((id) => Number(String(id).trim()))
                .filter((n) => Number.isFinite(n) && n > 0)
        )];

        if (!uniqueIds.length) {
            return res.status(400).json({ message: 'No recipient IDs provided' });
        }

        const resolvedSender =
            String(senderName || '').trim() ||
            req.user?.employee_name ||
            req.user?.name ||
            'A colleague';
        const senderId = Number(req.user?.id) || null;

        const io = req.app.get('socketio');
        let onlineRecipients = 0;

        for (const recipientId of uniqueIds) {
            const [insertRes] = await pool.query(
                `INSERT INTO celebration_blasts (recipient_id, sender_id, sender_name, delivered) VALUES (?, ?, ?, 0)`,
                [recipientId, senderId, resolvedSender]
            );
            const blastId = insertRes.insertId;

            if (io) {
                const roomName = `user_${recipientId}`;
                const roomSize = io.sockets.adapter.rooms.get(roomName)?.size || 0;
                if (roomSize > 0) onlineRecipients += 1;
                io.to(roomName).emit('celebration_blast', {
                    id: blastId,
                    senderId: String(senderId || ''),
                    senderName: resolvedSender,
                    timestamp: Date.now()
                });
            }
        }

        res.status(200).json({
            message: 'Celebration wishes sent',
            count: uniqueIds.length,
            onlineRecipients
        });
    } catch (error) {
        console.error('Error sending celebration wishes:', error);
        res.status(500).json({ message: 'Error sending celebration wishes', error: error.message });
    }
};

const getPendingCelebrations = async (req, res) => {
    try {
        await ensureCelebrationTable();

        const userId = Number(req.user?.id);
        if (!userId) {
            return res.status(200).json({ blasts: [] });
        }

        const [rows] = await pool.query(
            `SELECT id, sender_id, sender_name, created_at
             FROM celebration_blasts
             WHERE recipient_id = ? AND delivered = 0
               AND created_at >= (NOW() - INTERVAL 1 DAY)
             ORDER BY id ASC
             LIMIT 10`,
            [userId]
        );

        if (rows.length > 0) {
            const ids = rows.map((r) => r.id);
            await pool.query(
                `UPDATE celebration_blasts SET delivered = 1 WHERE id IN (?)`,
                [ids]
            );
        }

        res.status(200).json({ blasts: rows });
    } catch (error) {
        console.error('Error fetching pending celebrations:', error);
        res.status(500).json({ message: 'Error fetching pending celebrations', error: error.message });
    }
};

module.exports = {
    createUser,
    getUsers,
    getUserById,
    getProfile,
    updateUser,
    deleteUser,
    getMilestones,
    celebrateMilestone,
    getPendingCelebrations,
    getUserAttendance,
    downloadBulkTemplate,
    downloadReferenceIds,
    bulkUploadUsers,
    checkDuplicate,
    resendOnboardingEmail,
    testSmtp
};
