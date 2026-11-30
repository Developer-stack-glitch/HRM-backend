const { test, describe, beforeEach, afterEach } = require('node:test');
const assert = require('node:assert/strict');
const { pool } = require('../Config/dbConfig');
const Organization = require('../models/organizationModel');
const orgController = require('../controllers/organizationController');
const RolePermission = require('../models/rolePermissionModel');
const rolePermissionController = require('../controllers/rolePermissionController');

const createMockRes = () => {
    const res = {
        statusCode: 200,
        body: null,
        status(code) {
            this.statusCode = code;
            return this;
        },
        json(payload) {
            this.body = payload;
            return this;
        }
    };
    return res;
};

describe('Organization Edit & User-Mapped Delete Guard', () => {
    let origGetConnection;
    let origExecute;
    let origGetBranchById;
    let origCountUsersByBranch;
    let origDeleteBranch;
    let origGetDeptById;
    let origCountUsersByDept;
    let origDeleteDept;
    let origGetDesigById;
    let origCountUsersByDesig;
    let origDeleteDesig;
    let origGetShiftById;
    let origCountUsersByShift;
    let origDeleteShift;
    let origGetAllPerms;
    let origRenameRole;

    beforeEach(() => {
        origGetConnection = pool.getConnection;
        origExecute = pool.execute;
        origGetBranchById = Organization.getBranchById;
        origCountUsersByBranch = Organization.countUsersByBranch;
        origDeleteBranch = Organization.deleteBranch;
        origGetDeptById = Organization.getDepartmentById;
        origCountUsersByDept = Organization.countUsersByDepartment;
        origDeleteDept = Organization.deleteDepartment;
        origGetDesigById = Organization.getDesignationById;
        origCountUsersByDesig = Organization.countUsersByDesignation;
        origDeleteDesig = Organization.deleteDesignation;
        origGetShiftById = Organization.getShiftById;
        origCountUsersByShift = Organization.countUsersByShift;
        origDeleteShift = Organization.deleteShift;
        origGetAllPerms = RolePermission.getAllPermissions;
        origRenameRole = RolePermission.renameRole;
    });

    afterEach(() => {
        pool.getConnection = origGetConnection;
        pool.execute = origExecute;
        Organization.getBranchById = origGetBranchById;
        Organization.countUsersByBranch = origCountUsersByBranch;
        Organization.deleteBranch = origDeleteBranch;
        Organization.getDepartmentById = origGetDeptById;
        Organization.countUsersByDepartment = origCountUsersByDept;
        Organization.deleteDepartment = origDeleteDept;
        Organization.getDesignationById = origGetDesigById;
        Organization.countUsersByDesignation = origCountUsersByDesig;
        Organization.deleteDesignation = origDeleteDesig;
        Organization.getShiftById = origGetShiftById;
        Organization.countUsersByShift = origCountUsersByShift;
        Organization.deleteShift = origDeleteShift;
        RolePermission.getAllPermissions = origGetAllPerms;
        RolePermission.renameRole = origRenameRole;
    });

    test('Blocks deleting branch, department, designation, and shift when mapped to users', async () => {
        const cases = [
            {
                fn: orgController.deleteBranch,
                setup: () => {
                    Organization.getBranchById = async () => ({ id: 1, name: 'OMR' });
                    Organization.countUsersByBranch = async () => 3;
                    Organization.deleteBranch = async () => { throw new Error('Should not delete'); };
                }
            },
            {
                fn: orgController.deleteDepartment,
                setup: () => {
                    Organization.getDepartmentById = async () => ({ id: 2, name: 'HR' });
                    Organization.countUsersByDepartment = async () => 1;
                    Organization.deleteDepartment = async () => { throw new Error('Should not delete'); };
                }
            },
            {
                fn: orgController.deleteDesignation,
                setup: () => {
                    Organization.getDesignationById = async () => ({ id: 5, name: 'Developer' });
                    Organization.countUsersByDesignation = async () => 4;
                    Organization.deleteDesignation = async () => { throw new Error('Should not delete'); };
                }
            },
            {
                fn: orgController.deleteShift,
                setup: () => {
                    Organization.getShiftById = async () => ({ id: 3, name: 'Morning' });
                    Organization.countUsersByShift = async () => 2;
                    Organization.deleteShift = async () => { throw new Error('Should not delete'); };
                }
            }
        ];

        for (const c of cases) {
            c.setup();
            const res = createMockRes();
            await c.fn({ params: { id: '1' } }, res);
            assert.equal(res.statusCode, 400);
            assert.match(res.body.message, /cannot delete/i);
            assert.ok(res.body.userCount > 0);
        }
    });

    test('Allows deleting branch, department, designation, and shift when mapped to 0 users', async () => {
        let deleted = [];
        Organization.getBranchById = async () => ({ id: 1, name: 'Temp Branch' });
        Organization.countUsersByBranch = async () => 0;
        Organization.deleteBranch = async (id) => { deleted.push(`branch:${id}`); return 1; };

        Organization.getDepartmentById = async () => ({ id: 2, name: 'Temp Dept' });
        Organization.countUsersByDepartment = async () => 0;
        Organization.deleteDepartment = async (id) => { deleted.push(`dept:${id}`); return 1; };

        Organization.getDesignationById = async () => ({ id: 3, name: 'Temp Desig' });
        Organization.countUsersByDesignation = async () => 0;
        Organization.deleteDesignation = async (id) => { deleted.push(`desig:${id}`); return 1; };

        Organization.getShiftById = async () => ({ id: 4, name: 'Temp Shift' });
        Organization.countUsersByShift = async () => 0;
        Organization.deleteShift = async (id) => { deleted.push(`shift:${id}`); return 1; };

        for (const [fn, id] of [
            [orgController.deleteBranch, '1'],
            [orgController.deleteDepartment, '2'],
            [orgController.deleteDesignation, '3'],
            [orgController.deleteShift, '4']
        ]) {
            const res = createMockRes();
            await fn({ params: { id } }, res);
            assert.equal(res.statusCode, 200);
        }

        assert.deepEqual(deleted, ['branch:1', 'dept:2', 'desig:3', 'shift:4']);
    });

    test('updateBranch propagates renamed branch across branches, users, jobs, and assets in transaction', async () => {
        const queries = [];
        let committed = false;
        pool.getConnection = async () => ({
            beginTransaction: async () => {},
            execute: async (sql, params) => {
                queries.push({ sql, params });
                if (sql.startsWith('SELECT * FROM branches')) {
                    return [[{ id: 6, name: 'OMR', branch_code: 'BR-6', address: 'Old', phone: '123' }]];
                }
                return [{ affectedRows: 1 }];
            },
            commit: async () => { committed = true; },
            rollback: async () => {},
            release: () => {}
        });

        await Organization.updateBranch(6, { name: 'OMR Tech Park', branch_code: 'BR-6', address: 'New', phone: '999' });

        assert.equal(committed, true);
        assert.ok(queries.some(q => q.sql.includes('UPDATE branches SET name = ?') && q.params[0] === 'OMR Tech Park'));
        assert.ok(queries.some(q => q.sql.includes('UPDATE users SET branch = ?') && q.params[0] === 'OMR Tech Park' && q.params[1] === 'OMR'));
        assert.ok(queries.some(q => q.sql.includes('UPDATE jobs SET branch = ?') && q.params[0] === 'OMR Tech Park' && q.params[1] === 'OMR'));
        assert.ok(queries.some(q => q.sql.includes('UPDATE assets SET branch = ?') && q.params[0] === 'OMR Tech Park' && q.params[1] === 'OMR'));
    });

    test('updateDepartment propagates renamed department across departments, users, jobs, and payroll_items', async () => {
        const queries = [];
        pool.getConnection = async () => ({
            beginTransaction: async () => {},
            execute: async (sql, params) => {
                queries.push({ sql, params });
                if (sql.startsWith('SELECT * FROM departments')) {
                    return [[{ id: 2, name: 'HR', description: '' }]];
                }
                return [{ affectedRows: 1 }];
            },
            commit: async () => {},
            rollback: async () => {},
            release: () => {}
        });

        await Organization.updateDepartment(2, { name: 'People & Culture', description: 'Updated' });

        assert.ok(queries.some(q => q.sql.includes('UPDATE departments SET name = ?') && q.params[0] === 'People & Culture'));
        assert.ok(queries.some(q => q.sql.includes('UPDATE users SET department = ?') && q.params[0] === 'People & Culture'));
        assert.ok(queries.some(q => q.sql.includes('UPDATE jobs SET department = ?') && q.params[0] === 'People & Culture'));
        assert.ok(queries.some(q => q.sql.includes('UPDATE payroll_items SET department = ?') && q.params[0] === 'People & Culture'));
    });

    test('updateDesignation propagates name and department_id changes across designations, users, and payroll_items', async () => {
        const queries = [];
        pool.getConnection = async () => ({
            beginTransaction: async () => {},
            execute: async (sql, params) => {
                queries.push({ sql, params });
                if (sql.startsWith('SELECT * FROM designations')) {
                    return [[{ id: 10, department_id: 2, name: 'FRONTEND DEVELOPER', description: '' }]];
                }
                return [{ affectedRows: 1 }];
            },
            commit: async () => {},
            rollback: async () => {},
            release: () => {}
        });

        await Organization.updateDesignation(10, { department_id: 6, name: 'UI Engineer', description: 'React' });

        assert.ok(queries.some(q => q.sql.includes('UPDATE designations SET department_id = ?') && q.params[1] === 'UI Engineer'));
        assert.ok(queries.some(q => q.sql.includes('UPDATE users SET designation = ?') && q.params[0] === 'UI Engineer' && q.params[1] === 'FRONTEND DEVELOPER'));
        assert.ok(queries.some(q => q.sql.includes('UPDATE payroll_items SET designation = ?') && q.params[0] === 'UI Engineer'));
        assert.ok(queries.some(q => q.sql.includes('UPDATE users SET department = ?') && q.params[0] === '6' && q.params[1] === '10'));
    });

    test('updateShift propagates renamed shift across shifts, users, and biometric_logs', async () => {
        const queries = [];
        pool.getConnection = async () => ({
            beginTransaction: async () => {},
            execute: async (sql, params) => {
                queries.push({ sql, params });
                if (sql.startsWith('SELECT * FROM shifts')) {
                    return [[{ id: 1, name: 'FIRST SHIFT', start_time: '08:30:00', end_time: '17:30:00' }]];
                }
                return [{ affectedRows: 1 }];
            },
            commit: async () => {},
            rollback: async () => {},
            release: () => {}
        });

        await Organization.updateShift(1, { name: 'EARLY SHIFT', start_time: '08:00:00', end_time: '17:00:00' });

        assert.ok(queries.some(q => q.sql.includes('UPDATE shifts SET name = ?') && q.params[0] === 'EARLY SHIFT'));
        assert.ok(queries.some(q => q.sql.includes('UPDATE users SET shift = ?') && q.params[0] === 'EARLY SHIFT'));
        assert.ok(queries.some(q => q.sql.includes('UPDATE biometric_logs SET shift = ?') && q.params[0] === 'EARLY SHIFT'));
        assert.ok(queries.some(q => q.sql.includes('UPDATE biometric_logs SET shift = ? WHERE shift = ?') && q.params[0] === 'EARLY SHIFT (08:00:00 - 17:00:00)'));
    });

    test('renameRole protects system roles and propagates custom role renames', async () => {
        const resSystem = createMockRes();
        await assert.rejects(
            () => rolePermissionController.renameRole({ params: { role: 'admin' }, body: { role: 'super' } }, resSystem),
            /cannot be renamed/i
        );
        assert.equal(resSystem.statusCode, 400);

        let renamedArgs = null;
        RolePermission.getAllPermissions = async () => [{ id: 5, role: 'hr executive', permissions: [] }];
        RolePermission.renameRole = async (oldR, newR) => { renamedArgs = [oldR, newR]; };

        const resCustom = createMockRes();
        await rolePermissionController.renameRole({ params: { role: 'hr executive' }, body: { role: 'HR Lead' } }, resCustom);
        assert.equal(resCustom.statusCode, 200);
        assert.deepEqual(renamedArgs, ['hr executive', 'hr lead']);
    });
});
