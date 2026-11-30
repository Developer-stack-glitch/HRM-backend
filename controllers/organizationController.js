const crypto = require('crypto');
const Organization = require('../models/organizationModel');
const { User } = require('../models/userModel');
const { setupTenantDatabase } = require('../utils/tenantDbSetup');
const { getTenantPool } = require('../Config/dbConfig');

// Company Controllers
const createCompany = async (req, res) => {
    try {
        const { name } = req.body;
        if (!name) {
            return res.status(400).json({ message: 'Company name is required' });
        }

        const data = { ...req.body };
        if (req.files && req.files.logo) {
            data.logo = req.files.logo[0].path.replace(/\\/g, '/');
        }

        // 1. Create company in main database
        const companyId = await Organization.createCompany(data);

        // 2. Automatically setup database and dedicated database user with cryptographically secure credentials
        const dbName = `hrm_${name.toLowerCase().replace(/[^a-z0-9]/g, '_')}_${companyId}`;
        const dbUser = `${name.toLowerCase().replace(/[^a-z0-9]/g, '_')}_${companyId}`.substring(0, 32);
        const dbPass = crypto.randomBytes(16).toString('hex');
        const initialAdminPassword = crypto.randomBytes(8).toString('base64').replace(/[^a-zA-Z0-9]/g, 'x') + '!9A';

        console.log(`Automatically setting up database ${dbName} for company ${name}`);
        await setupTenantDatabase(dbName, dbUser, dbPass, { name, email: req.body.email, adminPassword: initialAdminPassword });

        // 3. Update company record with dbName and dbUser
        await Organization.updateCompanyDbName(companyId, dbName);
        await Organization.updateCompanyDbUser(companyId, dbUser);

        res.status(201).json({
            message: 'Company created and database initialized successfully.',
            id: companyId,
            database: dbName,
            dbUser: dbUser,
            initialAdminPassword: initialAdminPassword
        });
    } catch (error) {
        console.error('Error in createCompany:', error);
        res.status(500).json({ message: 'Error creating company', error: error.message });
    }
};

const setupCompanyDatabase = async (req, res) => {
    try {
        const { company_id } = req.body;
        if (!company_id) {
            return res.status(400).json({ message: 'Company ID is required' });
        }

        const company = await Organization.getCompanyById(company_id);
        if (!company) {
            return res.status(404).json({ message: 'Company not found' });
        }

        if (company.db_name) {
            return res.status(400).json({ message: 'Database already setup for this company' });
        }

        // 1. Create separate database and user for the company with secure credentials
        const dbName = `hrm_${company.name.toLowerCase().replace(/[^a-z0-9]/g, '_')}_${company.id}`;
        const dbUser = `${company.name.toLowerCase().replace(/[^a-z0-9]/g, '_')}_${company.id}`.substring(0, 32);
        const dbPass = crypto.randomBytes(16).toString('hex');
        const initialAdminPassword = crypto.randomBytes(8).toString('base64').replace(/[^a-zA-Z0-9]/g, 'x') + '!9A';

        await setupTenantDatabase(dbName, dbUser, dbPass, { name: company.name, email: company.email, adminPassword: initialAdminPassword });

        // 2. Update company record with dbName and dbUser
        await Organization.updateCompanyDbName(company.id, dbName);
        await Organization.updateCompanyDbUser(company.id, dbUser);

        res.status(200).json({
            message: 'Database and user initialized successfully',
            database: dbName,
            dbUser: dbUser,
            initialAdminPassword: initialAdminPassword
        });
    } catch (error) {
        console.error('Error in setupCompanyDatabase:', error);
        res.status(500).json({ message: 'Error initializing database', error: error.message });
    }
};

const updateCompany = async (req, res) => {
    try {
        const { id } = req.params;
        const { name } = req.body;
        if (!name) {
            return res.status(400).json({ message: 'Company name is required' });
        }

        const data = { ...req.body };
        if (req.files && req.files.logo) {
            data.logo = req.files.logo[0].path.replace(/\\/g, '/');
        }

        await Organization.updateCompany(id, data);
        res.status(200).json({ message: 'Company updated successfully' });
    } catch (error) {
        console.error('Error in updateCompany:', error);
        res.status(500).json({ message: 'Error updating company', error: error.message });
    }
};

const getCompanies = async (req, res) => {
    try {
        const companies = await Organization.getAllCompanies();
        res.status(200).json(companies);
    } catch (error) {
        res.status(500).json({ message: 'Error fetching companies', error: error.message });
    }
};

const getCompanyById = async (req, res) => {
    try {
        const { id } = req.params;
        const company = await Organization.getCompanyById(id);
        if (!company) {
            return res.status(404).json({ message: 'Company not found' });
        }
        res.status(200).json(company);
    } catch (error) {
        res.status(500).json({ message: 'Error fetching company', error: error.message });
    }
};

const deleteCompany = async (req, res) => {
    try {
        const { id } = req.params;

        // Check if company is deletable
        const company = await Organization.getCompanyById(id);
        if (!company) {
            return res.status(404).json({ message: 'Company not found' });
        }

        if (company.is_deletable === 0) {
            return res.status(403).json({ message: 'This company is protected and cannot be deleted' });
        }

        await Organization.deleteCompany(id);
        res.status(200).json({ message: 'Company and its database deleted successfully' });
    } catch (error) {
        console.error('Error in deleteCompany:', error);
        res.status(500).json({ message: 'Error deleting company', error: error.message });
    }
};

// Branch Controllers
const createBranch = async (req, res) => {
    try {
        const { company_id } = req.body;
        let targetPool = null;
        let tenantPool = null;

        if (company_id) {
            const company = await Organization.getCompanyById(company_id);
            if (!company) {
                return res.status(404).json({ message: 'Company not found' });
            }
            if (!company.db_name) {
                return res.status(400).json({ message: 'Company database not initialized. Please setup the database first.' });
            }
            tenantPool = getTenantPool(company.db_name);
            targetPool = tenantPool;
        }

        const id = await Organization.createBranch(req.body, targetPool);

        if (tenantPool) {
            await tenantPool.end();
        }

        res.status(201).json({ message: 'Branch created successfully in company database', id });
    } catch (error) {
        console.error('Error in createBranch:', error);
        res.status(500).json({ message: 'Error creating branch', error: error.message });
    }
};

const deleteOrgEntity = async ({ id, label, getById, countUsers, deleteById, res }) => {
    const record = await getById(id);
    if (!record) {
        return res.status(404).json({ message: `${label} not found` });
    }

    const userCount = await countUsers(id, record.name);
    if (userCount > 0) {
        return res.status(400).json({
            message: `Cannot delete ${label.toLowerCase()} "${record.name}" because it is currently mapped to ${userCount} ${userCount === 1 ? 'user' : 'users'}. Please reassign the users or edit this ${label.toLowerCase()} instead.`,
            userCount
        });
    }

    await deleteById(id);
    return res.status(200).json({ message: `${label} deleted successfully` });
};

const getBranches = async (req, res) => {
    try {
        const branches = await Organization.getAllBranches();
        res.status(200).json(branches);
    } catch (error) {
        res.status(500).json({ message: 'Error fetching branches', error: error.message });
    }
};

const updateBranch = async (req, res) => {
    try {
        const { id } = req.params;
        const { name } = req.body;
        if (!name || !name.trim()) {
            return res.status(400).json({ message: 'Branch name is required' });
        }

        const updated = await Organization.updateBranch(id, req.body);
        if (!updated) {
            return res.status(404).json({ message: 'Branch not found' });
        }
        res.status(200).json({ message: 'Branch updated successfully across the database', branch: updated });
    } catch (error) {
        console.error('Error in updateBranch:', error);
        res.status(500).json({ message: 'Error updating branch', error: error.message });
    }
};

const deleteBranch = async (req, res) => {
    try {
        await deleteOrgEntity({
            id: req.params.id,
            label: 'Branch',
            getById: Organization.getBranchById,
            countUsers: Organization.countUsersByBranch,
            deleteById: Organization.deleteBranch,
            res
        });
    } catch (error) {
        console.error('Error in deleteBranch:', error);
        res.status(500).json({ message: 'Error deleting branch', error: error.message });
    }
};

// Designation Controllers
const createDesignation = async (req, res) => {
    try {
        const { company_id } = req.body;
        let targetPool = null;
        let tenantPool = null;

        if (company_id) {
            const company = await Organization.getCompanyById(company_id);
            if (!company) {
                return res.status(404).json({ message: 'Company not found' });
            }
            if (!company.db_name) {
                return res.status(400).json({ message: 'Company database not initialized. Please setup the database first.' });
            }
            tenantPool = getTenantPool(company.db_name);
            targetPool = tenantPool;
        }

        const id = await Organization.createDesignation(req.body, targetPool);

        if (tenantPool) {
            await tenantPool.end();
        }

        res.status(201).json({ message: 'Designation created successfully', id });
    } catch (error) {
        console.error('Error in createDesignation:', error);
        res.status(500).json({ message: 'Error creating designation', error: error.message });
    }
};

const getDesignations = async (req, res) => {
    try {
        const designations = await Organization.getAllDesignations();
        res.status(200).json(designations);
    } catch (error) {
        res.status(500).json({ message: 'Error fetching designations', error: error.message });
    }
};

const updateDesignation = async (req, res) => {
    try {
        const { id } = req.params;
        const { name, department_id } = req.body;
        if (!name || !name.trim()) {
            return res.status(400).json({ message: 'Designation name is required' });
        }
        if (!department_id) {
            return res.status(400).json({ message: 'Department is required' });
        }

        const updated = await Organization.updateDesignation(id, req.body);
        if (!updated) {
            return res.status(404).json({ message: 'Designation not found' });
        }
        res.status(200).json({ message: 'Designation updated successfully across the database', designation: updated });
    } catch (error) {
        console.error('Error in updateDesignation:', error);
        res.status(500).json({ message: 'Error updating designation', error: error.message });
    }
};

const deleteDesignation = async (req, res) => {
    try {
        await deleteOrgEntity({
            id: req.params.id,
            label: 'Designation',
            getById: Organization.getDesignationById,
            countUsers: Organization.countUsersByDesignation,
            deleteById: Organization.deleteDesignation,
            res
        });
    } catch (error) {
        console.error('Error in deleteDesignation:', error);
        res.status(500).json({ message: 'Error deleting designation', error: error.message });
    }
};

// Shift Controllers
const createShift = async (req, res) => {
    try {
        const id = await Organization.createShift(req.body);
        res.status(201).json({ message: 'Shift created successfully', id });
    } catch (error) {
        res.status(500).json({ message: 'Error creating shift', error: error.message });
    }
};

const getShifts = async (req, res) => {
    try {
        const shifts = await Organization.getAllShifts();
        res.status(200).json(shifts);
    } catch (error) {
        res.status(500).json({ message: 'Error fetching shifts', error: error.message });
    }
};

const updateShift = async (req, res) => {
    try {
        const { id } = req.params;
        const { name, start_time, end_time } = req.body;
        if (!name || !name.trim() || !start_time || !end_time) {
            return res.status(400).json({ message: 'Shift name, start time, and end time are required' });
        }

        const updated = await Organization.updateShift(id, req.body);
        if (!updated) {
            return res.status(404).json({ message: 'Shift not found' });
        }
        res.status(200).json({ message: 'Shift updated successfully across the database', shift: updated });
    } catch (error) {
        console.error('Error in updateShift:', error);
        res.status(500).json({ message: 'Error updating shift', error: error.message });
    }
};

const deleteShift = async (req, res) => {
    try {
        await deleteOrgEntity({
            id: req.params.id,
            label: 'Shift',
            getById: Organization.getShiftById,
            countUsers: Organization.countUsersByShift,
            deleteById: Organization.deleteShift,
            res
        });
    } catch (error) {
        console.error('Error in deleteShift:', error);
        res.status(500).json({ message: 'Error deleting shift', error: error.message });
    }
};

// Department Controllers
const createDepartment = async (req, res) => {
    try {
        const { company_id } = req.body;
        let targetPool = null;
        let tenantPool = null;

        if (company_id) {
            const company = await Organization.getCompanyById(company_id);
            if (!company) {
                return res.status(404).json({ message: 'Company not found' });
            }
            if (!company.db_name) {
                return res.status(400).json({ message: 'Company database not initialized. Please setup the database first.' });
            }
            tenantPool = getTenantPool(company.db_name);
            targetPool = tenantPool;
        }

        const id = await Organization.createDepartment(req.body, targetPool);

        if (tenantPool) {
            await tenantPool.end();
        }

        res.status(201).json({ message: 'Department created successfully', id });
    } catch (error) {
        console.error('Error in createDepartment:', error);
        res.status(500).json({ message: 'Error creating department', error: error.message });
    }
};

const getDepartments = async (req, res) => {
    try {
        const departments = await Organization.getAllDepartments();
        res.status(200).json(departments);
    } catch (error) {
        res.status(500).json({ message: 'Error fetching departments', error: error.message });
    }
};

const updateDepartment = async (req, res) => {
    try {
        const { id } = req.params;
        const { name } = req.body;
        if (!name || !name.trim()) {
            return res.status(400).json({ message: 'Department name is required' });
        }

        const updated = await Organization.updateDepartment(id, req.body);
        if (!updated) {
            return res.status(404).json({ message: 'Department not found' });
        }
        res.status(200).json({ message: 'Department updated successfully across the database', department: updated });
    } catch (error) {
        console.error('Error in updateDepartment:', error);
        res.status(500).json({ message: 'Error updating department', error: error.message });
    }
};

const deleteDepartment = async (req, res) => {
    try {
        await deleteOrgEntity({
            id: req.params.id,
            label: 'Department',
            getById: Organization.getDepartmentById,
            countUsers: Organization.countUsersByDepartment,
            deleteById: Organization.deleteDepartment,
            res
        });
    } catch (error) {
        console.error('Error in deleteDepartment:', error);
        res.status(500).json({ message: 'Error deleting department', error: error.message });
    }
};

const getEmploymentTypes = async (req, res) => {
    try {
        const types = await Organization.getAllEmploymentTypes();
        res.status(200).json(types);
    } catch (error) {
        res.status(500).json({ message: 'Error fetching employment types', error: error.message });
    }
};

const getWorkLocations = async (req, res) => {
    try {
        const locations = await Organization.getAllWorkLocations();
        res.status(200).json(locations);
    } catch (error) {
        res.status(500).json({ message: 'Error fetching work locations', error: error.message });
    }
};

const getMetadata = async (req, res) => {
    try {
        const metadata = await Organization.getMetadata();
        const userFilters = await User.getFilterOptions();
        res.status(200).json({ ...metadata, ...userFilters });
    } catch (error) {
        res.status(500).json({ message: 'Error fetching metadata', error: error.message });
    }
};

module.exports = {
    createCompany,
    updateCompany,
    getCompanies,
    getCompanyById,
    deleteCompany,
    setupCompanyDatabase,
    createBranch,
    getBranches,
    updateBranch,
    deleteBranch,
    createDesignation,
    getDesignations,
    updateDesignation,
    deleteDesignation,
    createShift,
    getShifts,
    updateShift,
    deleteShift,
    createDepartment,
    getDepartments,
    updateDepartment,
    deleteDepartment,
    getMetadata,
    getEmploymentTypes,
    getWorkLocations
};
