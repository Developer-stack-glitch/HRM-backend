const ExcelJS = require('exceljs');
const Leave = require('../models/leaveModel');
const Attendance = require('../models/attendanceModel');
const { pool } = require('../Config/dbConfig');
const { isUserAdmin } = require('../middleware/authMiddleware');

const createLeave = async (req, res) => {
    try {
        let { employee_id, start_date, end_date, is_half_day, leave_type } = req.body;

        if (!start_date || !end_date) {
            return res.status(400).json({ message: "Start date and end date are required." });
        }

        if (start_date > end_date) {
            return res.status(400).json({ message: "Start date cannot be after end date." });
        }

        // Security: Non-admin users can only apply for leaves on their own behalf
        if (!isUserAdmin(req.user)) {
            employee_id = req.user.id;
        } else if (!employee_id) {
            employee_id = req.user.id;
        }

        // Convert is_half_day to actual boolean if it's a string from FormData
        if (typeof is_half_day === 'string') {
            is_half_day = is_half_day === 'true';
        }

        if (is_half_day && start_date !== end_date) {
            return res.status(400).json({ message: "A half-day leave must be on a single date." });
        }

        // Check for overlapping active (Approved or Pending) leaves
        const [existingLeaves] = await pool.execute(`
            SELECT id, leave_type, start_date, end_date, status 
            FROM leaves 
            WHERE employee_id = ? AND status != 'Rejected' AND (start_date <= ? AND end_date >= ?)
        `, [employee_id, end_date, start_date]);

        if (existingLeaves.length > 0) {
            return res.status(400).json({
                message: `You already have an active leave request (${existingLeaves[0].leave_type} - ${existingLeaves[0].status}) for these dates.`
            });
        }

        // Validate Leave Quota / Balance for Casual Leave
        if (leave_type === 'Casual Leave') {
            const requestedDays = is_half_day ? 0.5 : (Math.round((new Date(end_date) - new Date(start_date)) / (1000 * 60 * 60 * 24)) + 1);
            const balance = await Leave.getLeaveBalance(employee_id);

            if (!isUserAdmin(req.user) && requestedDays > balance.remaining.annual_casual_leave) {
                return res.status(400).json({
                    message: `Insufficient Casual Leave balance. You have ${balance.remaining.annual_casual_leave} days remaining for this year. Please apply for Loss of Pay(LOP) if you need additional leave.`
                });
            }
        }

        // Block leave if attendance exists, but only for full-day leaves (not half-days or permissions)
        if (!is_half_day && leave_type !== 'Permission') {
            const hasAttendance = await Attendance.hasAttendanceInRange(employee_id, start_date, end_date);

            if (hasAttendance) {
                return res.status(400).json({
                    message: "Attendance records already exist for the requested dates. You cannot apply for a full-day leave on a day you have already punched in."
                });
            }
        }

        let data = { ...req.body, employee_id, applied_by: req.user.id, is_half_day };
        if (req.files && req.files.length > 0) {
            const urls = req.files.map(file => `/uploads/${file.filename}`);
            data.document_url = JSON.stringify(urls);
        }

        const leaveId = await Leave.create(data);

        // Send Notification
        const io = req.app.get('socketio');
        const { sendNotification } = require('../utils/notificationHelper');
        const { User } = require('../models/userModel');
        const userData = await User.findById(employee_id);
        const userName = userData?.employee_name || 'Employee';

        // 1. Send to Reporting Manager(s) if exists
        if (userData && userData.reporting_manager) {
            const managerIds = String(userData.reporting_manager).split(',').map(id => id.trim()).filter(Boolean);
            for (const mgrId of managerIds) {
                await sendNotification(io, {
                    user_id: mgrId,
                    type: 'request',
                    title: 'New Leave Request',
                    message: `${userName} has requested ${leave_type} from ${start_date} to ${end_date}`,
                    extra_data: { leave_id: leaveId, type: 'leave_request' }
                });
            }
        }

        // 2. Send to Admin/Superadmin
        await sendNotification(io, {
            role: 'admin',
            type: 'request',
            title: 'New Leave Request',
            message: `${userName} has requested ${leave_type} from ${start_date} to ${end_date}`,
            extra_data: { leave_id: leaveId, type: 'leave_request' }
        });

        res.status(201).json({ message: 'Leave request created successfully', leaveId });
    } catch (error) {
        console.error('Error creating leave:', error);
        res.status(500).json({ message: 'Error creating leave', error: error.message });
    }
};

const getPendingManagers = async (req, res) => {
    try {
        const { startDate, endDate } = req.query || {};
        const managers = await Leave.getPendingManagers({ startDate, endDate });
        res.status(200).json({ managers });
    } catch (error) {
        console.error('Error fetching pending managers:', error);
        res.status(500).json({ message: 'Error fetching pending managers', error: error.message });
    }
};

const getLeaves = async (req, res) => {
    try {
        const filters = { ...req.query };
        if (req.user.role === 'employee') {
            filters.reporting_manager = req.user.id;
            filters.personal_user_id = req.user.id;
        }

        const leaves = await Leave.getAll(filters);
        res.status(200).json(leaves);
    } catch (error) {
        console.error('Error fetching leaves:', error);
        res.status(500).json({ message: 'Error fetching leaves', error: error.message });
    }
};

const updateLeave = async (req, res) => {
    try {
        const { id } = req.params;
        const { status, remarks } = req.body;

        const existing = await Leave.findById(id);
        if (!existing) {
            return res.status(404).json({ message: 'Leave request not found' });
        }

        const isAdmin = isUserAdmin(req.user);
        let isAuthorizedApprover = isAdmin;

        if (!isAdmin) {
            // Check if caller is one of the employee's assigned reporting managers
            const [empRows] = await pool.execute('SELECT reporting_manager FROM users WHERE id = ?', [existing.employee_id]);
            if (empRows.length > 0 && empRows[0].reporting_manager) {
                const mgrIds = String(empRows[0].reporting_manager).split(',').map(s => s.trim()).filter(Boolean);
                if (mgrIds.includes(String(req.user.id))) {
                    isAuthorizedApprover = true;
                }
            }
            if (existing.team_lead_id === req.user.id) {
                isAuthorizedApprover = true;
            }
        }

        // If status transition is requested (Approved/Rejected/Pending)
        if (status && status !== existing.status) {
            // Prevent self-approval
            if (existing.employee_id === req.user.id && !isAdmin) {
                return res.status(403).json({ message: 'Forbidden: Employees cannot approve or reject their own leave requests' });
            }
            if (!isAuthorizedApprover) {
                return res.status(403).json({ message: 'Forbidden: You do not have permission to approve or reject this leave request' });
            }
            req.body.approved_by = req.user.id;
        } else if (!isAuthorizedApprover) {
            // Non-approvers can only edit their own pending leave request details (e.g. reason)
            if (existing.employee_id !== req.user.id) {
                return res.status(403).json({ message: 'Forbidden: You can only edit your own leave requests' });
            }
            if (existing.status !== 'Pending') {
                return res.status(400).json({ message: 'Cannot edit leave request once it has been processed' });
            }
            // Strip any attempt to alter status or approved_by
            delete req.body.status;
            delete req.body.approved_by;
        }

        const success = await Leave.update(id, req.body);
        if (!success) {
            return res.status(404).json({ message: 'Leave request not found or no changes made' });
        }

        // Send notification to employee
        if (status && existing.employee_id) {
            const io = req.app.get('socketio');
            const { sendNotification } = require('../utils/notificationHelper');
            
            // Explicitly handle Rejected status
            let title = `Leave ${status}`;
            let message = `Your leave request has been ${status.toLowerCase()}${remarks ? ': ' + remarks : ''}`;
            
            if (status === 'Rejected') {
                title = 'Leave Request Rejected';
                message = `Your leave request was rejected${remarks ? '. Reason: ' + remarks : ''}`;
            }

            await sendNotification(io, {
                user_id: existing.employee_id,
                type: 'leave',
                title: title,
                message: message,
                extra_data: { leave_id: id, status, type: 'leave_status_update' }
            });
        }

        res.status(200).json({ message: 'Leave request updated successfully' });
    } catch (error) {
        console.error('Error updating leave:', error);
        res.status(500).json({ message: 'Error updating leave', error: error.message });
    }
};

const generateLeaveReport = async (req, res) => {
    try {
        const { fromDate, toDate, departments, status, reportType } = req.query;

        let targetStatus = status;
        // Map report type to specific status filters if needed
        if (reportType === 'pending-requests') targetStatus = ['Pending'];
        else if (reportType === 'rejected-requests') targetStatus = ['Rejected'];
        else if (reportType === 'approved-summary') targetStatus = ['Approved'];

        const filters = {
            startDate: fromDate,
            endDate: toDate,
            departments: departments,
            status: targetStatus && targetStatus !== 'All' ? targetStatus : null,
            limit: 2000,
            reportType
        };

        const result = await Leave.getAll(filters);
        const data = result.leaves;

        if (!data || data.length === 0) {
            return res.status(404).json({ message: 'No leave records found for the selected criteria.' });
        }

        const reportTitles = {
            'leave-ledger': 'Leave Ledger',
            'balance-report': 'Balance Report',
            'pending-requests': 'Action Required',
            'rejected-requests': 'Rejections',
            'leave-trends': 'Leave Trends',
            'approved-summary': 'Approved Summary'
        };

        const workbook = new ExcelJS.Workbook();
        const worksheet = workbook.addWorksheet('Leave Report');

        // Title & Header Styling
        worksheet.mergeCells('A1:J1');
        const titleCell = worksheet.getCell('A1');
        const displayReportType = reportTitles[reportType] || (reportType ? reportType.replace('-', ' ').toUpperCase() : 'Leave Ledger');
        titleCell.value = `LEAVE REPORT - ${displayReportType.toUpperCase()}`;
        titleCell.font = { name: 'Arial Black', size: 16, color: { argb: 'FFFFFFFF' } };
        titleCell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF41398B' } };
        titleCell.alignment = { vertical: 'middle', horizontal: 'center' };
        worksheet.getRow(1).height = 40;

        // Info Row (Row 2)
        worksheet.mergeCells('A2:J2');
        const infoCell = worksheet.getCell('A2');
        infoCell.value = `Generated on: ${new Date().toLocaleString()} | Period: ${fromDate} to ${toDate}`;
        infoCell.font = { name: 'Arial', size: 10, italic: true, color: { argb: 'FF64748B' } };
        infoCell.alignment = { horizontal: 'center', vertical: 'middle' };
        worksheet.getRow(2).height = 25;

        // Headers
        const headers = ['Date', 'Employee ID', 'Name', 'Department', 'Leave Type', 'Start Date', 'End Date', 'Days', 'Reason', 'Status'];
        const headerRow = worksheet.addRow(headers);
        headerRow.eachCell((cell) => {
            cell.font = { bold: true, color: { argb: 'FFFFFFFF' } };
            cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF5C52C7' } };
            cell.alignment = { vertical: 'middle', horizontal: 'center' };
            cell.border = {
                top: { style: 'thin' },
                left: { style: 'thin' },
                bottom: { style: 'thin' },
                right: { style: 'thin' }
            };
        });
        worksheet.getRow(3).height = 25;

        // Data Rows
        data.forEach((item, index) => {
            const startStr = item.start_date instanceof Date ? item.start_date.toISOString() : String(item.start_date);
            const endStr = item.end_date instanceof Date ? item.end_date.toISOString() : String(item.end_date);

            const start = new Date(startStr);
            const end = new Date(endStr);
            const duration = Math.round((end - start) / (1000 * 60 * 60 * 24)) + 1;

            const rowData = [
                new Date(item.created_at || item.start_date).toLocaleDateString(),
                item.emp_id,
                item.employee_name,
                item.department_name || 'N/A',
                item.leave_type + (item.is_half_day ? ' (Half)' : ''),
                startStr.split('T')[0],
                endStr.split('T')[0],
                item.is_half_day ? 0.5 : duration,
                item.reason,
                item.status
            ];

            const row = worksheet.addRow(rowData);

            row.eachCell((cell, colNumber) => {
                cell.border = {
                    top: { style: 'thin', color: { argb: 'FFE2E8F0' } },
                    left: { style: 'thin', color: { argb: 'FFE2E8F0' } },
                    bottom: { style: 'thin', color: { argb: 'FFE2E8F0' } },
                    right: { style: 'thin', color: { argb: 'FFE2E8F0' } }
                };
                cell.alignment = { vertical: 'middle', horizontal: colNumber === 8 ? 'right' : 'center' };
                cell.font = { name: 'Arial', size: 10 };
            });

            // Alternating row colors
            if (index % 2 === 0) {
                row.eachCell((cell) => {
                    cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFF8FAFC' } };
                });
            }

            // Status color coding
            const statusCell = row.getCell(10);
            if (item.status === 'Approved') {
                statusCell.font = { color: { argb: 'FF059669' }, bold: true, size: 10 };
            } else if (item.status === 'Rejected') {
                statusCell.font = { color: { argb: 'FFDC2626' }, bold: true, size: 10 };
            } else {
                statusCell.font = { color: { argb: 'FFD97706' }, bold: true, size: 10 };
            }
        });

        // Column Widths
        worksheet.columns = [
            { width: 12 }, // Created Date
            { width: 15 }, // ID
            { width: 25 }, // Name
            { width: 20 }, // Dept
            { width: 15 }, // Type
            { width: 15 }, // Start
            { width: 15 }, // End
            { width: 8 },  // Days
            { width: 35 }, // Reason
            { width: 12 }  // Status
        ];

        res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
        res.setHeader('Content-Disposition', `attachment; filename="leave_report_${fromDate}_to_${toDate}.xlsx"`);

        await workbook.xlsx.write(res);
        res.end();

    } catch (error) {
        console.error('Error generating leave report:', error);
        res.status(500).json({ message: 'Error generating leave report', error: error.message });
    }
};

const deleteLeave = async (req, res) => {
    try {
        const { id } = req.params;
        const existing = await Leave.findById(id);
        if (!existing) {
            return res.status(404).json({ message: 'Leave request not found' });
        }

        const isAdmin = isUserAdmin(req.user);
        if (!isAdmin) {
            if (existing.employee_id !== req.user.id) {
                return res.status(403).json({ message: 'Forbidden: You can only delete your own leave requests' });
            }
            if (existing.status !== 'Pending') {
                return res.status(400).json({ message: 'Cannot delete leave request once it has been processed' });
            }
        }

        const success = await Leave.delete(id);
        if (!success) {
            return res.status(404).json({ message: 'Leave request not found' });
        }
        res.status(200).json({ message: 'Leave request deleted successfully' });
    } catch (error) {
        console.error('Error deleting leave:', error);
        res.status(500).json({ message: 'Error deleting leave', error: error.message });
    }
};

const getLeaveBalance = async (req, res) => {
    try {
        const requestedEmpId = req.params.employeeId || req.query.employeeId;
        let targetEmpId = req.user.id;
        if (requestedEmpId && isUserAdmin(req.user)) {
            targetEmpId = requestedEmpId;
        }
        const balance = await Leave.getLeaveBalance(targetEmpId);
        res.status(200).json(balance);
    } catch (error) {
        console.error('Error fetching leave balance:', error);
        res.status(500).json({ message: 'Error fetching leave balance', error: error.message });
    }
};

module.exports = {
    createLeave,
    getLeaves,
    getPendingManagers,
    updateLeave,
    deleteLeave,
    generateLeaveReport,
    getLeaveBalance
};
