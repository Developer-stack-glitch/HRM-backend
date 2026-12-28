const Attendance = require('../models/attendanceModel');
const BiometricLog = require('../models/biometricLogModel');
const WeekOff = require('../models/weekoffModel');
const CompanyWeekOff = require('../models/companyWeekoffModel');
const Device = require('../models/deviceModel');
const { User } = require('../models/userModel');
const { pool } = require('../Config/dbConfig');
const { isUserAdmin } = require('../middleware/authMiddleware');
const axios = require('axios');
const puppeteer = require('puppeteer');
const xml2js = require('xml2js');
const ExcelJS = require('exceljs');
const ShiftRoster = require('../models/shiftRosterModel');
// Triggering restart
const Holiday = require('../models/holidayModel');
const CompanyPolicy = require('../models/companyPolicyModel');

const getISTDate = () => {
    return new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' });
};

const getISTTime = () => {
    return new Date().toLocaleTimeString('en-GB', {
        timeZone: 'Asia/Kolkata',
        hour12: false,
        hour: '2-digit',
        minute: '2-digit',
        second: '2-digit'
    });
};

const getISTHoursAndMinutes = () => {
    const istStr = new Date().toLocaleTimeString('en-GB', {
        timeZone: 'Asia/Kolkata',
        hour12: false,
        hour: '2-digit',
        minute: '2-digit'
    });
    const [h, m] = istStr.split(':').map(Number);
    return { h, m };
};

const getISTDateTime = () => {
    return `${getISTDate()} ${getISTTime()}`;
};

const calculateTimeDiff = (time1, time2, type = 'late_in') => {
    if (!time1 || !time2) return "00:00:00";

    const [h1, m1, s1] = time1.split(':').map(Number);
    let [h2, m2, s2] = time2.split(':').map(Number);

    // Apply 30 min grace for 09:00 shift in Late In
    if (type === 'late_in' && h2 === 9 && m2 === 0) {
        m2 = 30;
    }

    const t1Mins = h1 * 60 + m1;
    const t2Mins = h2 * 60 + m2;

    let diff = 0;
    if (type === 'late_in') {
        if (t1Mins <= t2Mins) return "00:00:00";
        diff = (t1Mins * 60 + (s1 || 0)) - (t2Mins * 60 + (s2 || 0));
    } else if (type === 'early_out') {
        if (t1Mins >= t2Mins) return "00:00:00";
        diff = (t2Mins * 60 + (s2 || 0)) - (t1Mins * 60 + (s1 || 0));
    } else if (type === 'late_out') {
        if (t1Mins <= t2Mins) return "00:00:00";
        diff = (t1Mins * 60 + (s1 || 0)) - (t2Mins * 60 + (s2 || 0));
    }

    if (diff <= 0) return "00:00:00";

    const h = Math.floor(diff / 3600);
    const m = Math.floor((diff % 3600) / 60);
    const s = diff % 60;
    return `${h.toString().padStart(2, '0')}:${m.toString().padStart(2, '0')}:${s.toString().padStart(2, '0')}`;
};

const calculateTotalHours = (inTime, outTime) => {
    if (!inTime || !outTime) return "00:00:00";

    const [hIn, mIn, sIn] = inTime.split(':').map(Number);
    const [hOut, mOut, sOut] = outTime.split(':').map(Number);

    let diff = (hOut * 3600 + mOut * 60 + (sOut || 0)) - (hIn * 3600 + mIn * 60 + (sIn || 0));
    if (diff < 0) diff += 24 * 3600; // Handle overnight shifts

    const h = Math.floor(diff / 3600);
    const m = Math.floor((diff % 3600) / 60);
    const s = diff % 60;
    return `${h.toString().padStart(2, '0')}:${m.toString().padStart(2, '0')}:${s.toString().padStart(2, '0')}`;
};

const getPenaltyDeduction = (actualTime, shiftTime, type = 'late_in') => {
    if (!actualTime || !shiftTime || actualTime === '--:--' || actualTime === '00:00') return 0;

    const actualMins = getMinutesFromTime(actualTime);
    const shiftMins = getMinutesFromTime(shiftTime);

    let diff = 0;
    if (type === 'late_in') {
        // If shift start is 09:00:00, use 09:30:00 as threshold (30 min grace)
        const thresholdMins = (shiftMins === 540) ? 570 : shiftMins;
        diff = actualMins - thresholdMins;
    } else if (type === 'early_out') {
        diff = shiftMins - actualMins;
    }

    if (diff <= 0) return 0;

    const penaltyHours = Math.ceil(diff / 60);
    return penaltyHours * 0.1; // 0.1 deduction per hour or part thereof
};

const formatMinutesToTime = (totalMinutes) => {
    const isNegative = totalMinutes < 0;
    const absMinutes = Math.abs(totalMinutes);
    const totalSeconds = Math.round(absMinutes * 60);
    const h = Math.floor(totalSeconds / 3600);
    const m = Math.floor((totalSeconds % 3600) / 60);
    const s = totalSeconds % 60;
    return `${isNegative ? '-' : ''}${h.toString().padStart(2, '0')}:${m.toString().padStart(2, '0')}:${s.toString().padStart(2, '0')}`;
};

const getMinutesFromTime = (timeStr) => {
    if (!timeStr || timeStr === '00:00' || timeStr === 'undefined') return 0;
    const parts = timeStr.split(':').map(Number);
    if (parts.length < 2) return 0;
    const h = parts[0];
    const m = parts[1];
    return h * 60 + m;
};

const getShiftTimes = async (shiftInput) => {
    let shiftStart = null;
    let shiftEnd = null;

    if (!shiftInput) return { start: null, end: null };

    // If it's a numeric ID
    if (!isNaN(shiftInput) && typeof shiftInput !== 'object') {
        const [dbShifts] = await pool.execute('SELECT * FROM shifts WHERE id = ?', [shiftInput || null]);
        if (dbShifts.length > 0) {
            return {
                start: dbShifts[0].start_time,
                end: dbShifts[0].end_time
            };
        }
    }

    const timeRegex = /\((\d{2}:\d{2}:\d{2})\s*-\s*(\d{2}:\d{2}:\d{2})\)/;
    const match = shiftInput.toString().match(timeRegex);

    if (match) {
        shiftStart = match[1];
        shiftEnd = match[2];
    } else {
        const shiftName = shiftInput.toString().split('(')[0].trim();
        const [dbShifts] = await pool.execute('SELECT * FROM shifts WHERE name = ?', [shiftName || null]);
        if (dbShifts.length > 0) {
            shiftStart = dbShifts[0].start_time;
            shiftEnd = dbShifts[0].end_time;
        }
    }
    return { start: shiftStart, end: shiftEnd };
};

const getHolidayDetail = (date, holidays, companyId) => {
    if (!holidays || !Array.isArray(holidays)) return null;
    const dateStr = formatDate(date);
    return holidays.find(h =>
        formatDate(h.date) === dateStr &&
        (!h.company_id || String(h.company_id) === String(companyId))
    ) || null;
};


const isWeekOff = async (userId, companyId, date, cachedRules = null) => {

    // 1. Check for User-specific Week Off
    let userRules = cachedRules?.userRulesMap ? (cachedRules.userRulesMap[userId] || []) : null;
    if (userRules === null && userId) {
        userRules = await WeekOff.getByUserId(userId);
    }
    const days = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
    const d = new Date(date);
    if (isNaN(d.getTime())) return false;
    const dayName = days[d.getDay()];
    if (!dayName) return false;
    const dayNameLower = dayName.toLowerCase();
    const formattedDate = formatDate(date);

    if (userRules && userRules.length > 0) {
        // If this date is an alternative date, it's NOT a week off (user must work)
        const isAlternativeDate = userRules.some(r => r.alternative_date && formatDate(r.alternative_date) === formattedDate);
        if (isAlternativeDate) return false;

        const isUserWO = userRules.some(r => formatDate(r.weekoffdate) === formattedDate);
        if (isUserWO) return true;
    }

    // 2. Check for Company-wide Week Off
    if (companyId) {
        let companyRules = cachedRules?.companyRulesMap ? (cachedRules.companyRulesMap[companyId] || []) : null;
        if (companyRules === null) {
            companyRules = await CompanyWeekOff.getByCompanyId(companyId);
        }
        if (companyRules && companyRules.length > 0) {
            return companyRules.some(r => r.day_name.toLowerCase() === dayNameLower);
        } else {
            return d.getDay() === 0;
        }
    }

    // 3. Global fallback to Sunday
    return d.getDay() === 0;
};

const enrichAttendanceRecord = async (record, shift, allLeaves = [], holidays = []) => {

    const { start: shiftStart, end: shiftEnd } = await getShiftTimes(shift || record.shift);

    let { punch_in, punch_out, total_hours, status, date, user_id, company } = record;
    let late_penalty = "00:00";
    let early_penalty = "00:00";
    let working_day_value = 1.0;
    let shift_hours = "0.0";

    const is_week_off = await isWeekOff(user_id, company, date);
    const holidayDetail = getHolidayDetail(date, holidays, company);
    const is_holiday = !!holidayDetail;

    let shiftDurationMins = 0;
    if (shiftStart && shiftEnd) {
        shiftDurationMins = getMinutesFromTime(shiftEnd) - getMinutesFromTime(shiftStart);
        shift_hours = (shiftDurationMins / 60).toFixed(1);
    }

    const dateStr = formatDate(date);

    // Check for approved leaves (excluding permissions)
    const leaveDetail = (allLeaves || []).find(l =>
        String(l.employee_id) === String(user_id) &&
        formatDate(l.start_date) <= dateStr &&
        formatDate(l.end_date) >= dateStr &&
        l.leave_type !== 'Permission'
    );

    // Calculate Permission Deduction
    const dayPermissions = (allLeaves || []).filter(p =>
        String(p.employee_id) === String(user_id) &&
        formatDate(p.start_date) === dateStr &&
        p.leave_type === 'Permission'
    );

    const shiftStartMins = getMinutesFromTime(shiftStart);
    const shiftEndMins = getMinutesFromTime(shiftEnd);

    let permissionDeduction = 0;
    if (dayPermissions.length > 0 && shiftDurationMins > 0) {
        let totalPermMins = 0;
        dayPermissions.forEach(p => {
            const pStart = getMinutesFromTime(p.start_time);
            const pEnd = getMinutesFromTime(p.end_time);
            totalPermMins += Math.max(0, pEnd - pStart);
        });
        permissionDeduction = Math.ceil(totalPermMins / 60) * 0.1;
    }

    const recordDateStr = formatDate(date);
    const todayStr = getISTDate();
    const { h: curH, m: curM } = getISTHoursAndMinutes();
    const currentTimeMins = curH * 60 + curM;

    let isDayComplete = false;
    if (recordDateStr < todayStr) {
        isDayComplete = true;
    } else if (recordDateStr === todayStr && shiftEnd) {
        const [sh, sm] = shiftEnd.split(':').map(Number);
        const shiftEndMins = sh * 60 + sm;
        if (currentTimeMins > shiftEndMins) {
            isDayComplete = true;
        }
    }

    // If record is manually edited, respect the status and working value
    // If record is manually edited, we still allow the penalty logic to run unless specifically overridden
    if (record.is_edited) {
        if (status === 'Absent') working_day_value = 0.0;
        else if (status === 'Present' || status === 'Incomplete') {
            working_day_value = 1.0;
        } else if (status === 'Week Off' || status === 'Holiday') {
            working_day_value = 1.0;
        }
        // Instead of returning here, we proceed to calculate penalties based on the punch times
    }

    if (status === 'Present' || status === 'Incomplete') {
        const isPunchInMissing = !punch_in || punch_in === '--:--' || punch_in === '00:00';
        const isPunchOutMissing = !punch_out || punch_out === '--:--' || punch_out === '00:00';

        if (isPunchInMissing && isDayComplete) {
            if (record.is_edited) {
                // Respect manually saved status and working_day_value
            } else {
                // Never came in at all
                if (leaveDetail) {
                    status = 'On Leave';
                    working_day_value = leaveDetail.is_half_day ? 0.5 : 0.0;
                } else if (is_holiday) {
                    status = 'Holiday';
                    working_day_value = 1.0;
                } else if (is_week_off) {
                    status = 'Week Off';
                    working_day_value = 1.0;
                } else {
                    status = 'Absent';
                    working_day_value = 0.0;
                }
                total_hours = "00:00";
            }
        } else if (!isPunchInMissing) {
            let totalPenalty = 0;

            const punchInMins = getMinutesFromTime(punch_in);
            const punchOutMins = getMinutesFromTime(punch_out);

            // Handle Half-Day Leave: evaluate penalties only against the working half of the shift
            // instead of charging full-shift late/early penalties on top of the 0.5 base value.
            let effectiveShiftStart = shiftStart;
            let effectiveShiftEnd = shiftEnd;
            let effectiveShiftStartMins = shiftStartMins;
            let effectiveShiftEndMins = shiftEndMins;
            const isHalfDayLeave = Boolean(leaveDetail && leaveDetail.is_half_day);

            if (isHalfDayLeave && shiftDurationMins > 0) {
                const shiftMidMins = shiftStartMins + Math.floor(shiftDurationMins / 2);
                const midH = String(Math.floor(shiftMidMins / 60)).padStart(2, '0');
                const midM = String(shiftMidMins % 60).padStart(2, '0');
                const shiftMidStr = `${midH}:${midM}:00`;
                const period = String(leaveDetail.half_day_period || '').toLowerCase();

                if (period.includes('morn') || period.includes('first') || period.includes('1st') || period === 'am') {
                    effectiveShiftStart = shiftMidStr;
                    effectiveShiftStartMins = shiftMidMins;
                } else if (period.includes('after') || period.includes('second') || period.includes('2nd') || period === 'pm') {
                    effectiveShiftEnd = shiftMidStr;
                    effectiveShiftEndMins = shiftMidMins;
                } else if (!isPunchOutMissing && punchOutMins <= shiftMidMins + 30) {
                    // Fallback when half_day_period is missing: worked morning half
                    effectiveShiftEnd = shiftMidStr;
                    effectiveShiftEndMins = shiftMidMins;
                } else if (punchInMins >= shiftMidMins - 30) {
                    // Fallback when half_day_period is missing: worked afternoon half
                    effectiveShiftStart = shiftMidStr;
                    effectiveShiftStartMins = shiftMidMins;
                }
            }

            const hasStartPermission = dayPermissions.some(p => {
                const pStart = getMinutesFromTime(p.start_time);
                const pEnd = getMinutesFromTime(p.end_time);
                // Permission covers the shift start and extends to or beyond the punch in time
                return pStart <= effectiveShiftStartMins && pEnd >= punchInMins;
            });

            const hasEndPermission = dayPermissions.some(p => {
                const pStart = getMinutesFromTime(p.start_time);
                const pEnd = getMinutesFromTime(p.end_time);
                // Permission covers the shift end and starts at or before the punch out time
                return pEnd >= effectiveShiftEndMins && pStart <= punchOutMins;
            });

            // Calculate Late In Penalty (only if no start permission covers it)
            const isLate = !/^00:00(:00)?$/.test(calculateTimeDiff(punch_in, effectiveShiftStart, 'late_in'));
            let waivedByPermission = false;
            if (!hasStartPermission || !isLate) {
                const lateDeduction = getPenaltyDeduction(punch_in, effectiveShiftStart, 'late_in');
                totalPenalty += lateDeduction;
                if (lateDeduction > 0) {
                    late_penalty = formatMinutesToTime(Math.round(lateDeduction * 600));
                }
            } else {
                waivedByPermission = true;
            }

            // Calculate Early Out Penalty (only if punched out and no end permission covers it)
            if (!isPunchOutMissing) {
                const isEarly = !/^00:00(:00)?$/.test(calculateTimeDiff(punch_out, effectiveShiftEnd, 'early_out'));
                if (!hasEndPermission || !isEarly) {
                    const earlyDeduction = getPenaltyDeduction(punch_out, effectiveShiftEnd, 'early_out');
                    totalPenalty += earlyDeduction;
                    if (earlyDeduction > 0) {
                        early_penalty = formatMinutesToTime(Math.round(earlyDeduction * 600));
                    }
                } else {
                    waivedByPermission = true;
                }
                status = 'Present';
            } else {
                // No punch out yet
                if (isDayComplete) {
                    if (record.is_edited) {
                        // Respect manually saved status and working_day_value
                    } else {
                        if (is_holiday) {
                            status = 'Holiday';
                            working_day_value = 1.0;
                        } else if (is_week_off) {
                            status = 'Week Off';
                            working_day_value = 1.0;
                        } else {
                            status = 'Incomplete';
                            working_day_value = isHalfDayLeave ? 0.5 : 1.0;
                            if (!punch_out && effectiveShiftEnd) {
                                total_hours = calculateTotalHours(punch_in, effectiveShiftEnd);
                            }
                        }
                    }
                } else {
                    status = 'Present';
                }
            }

            if (status === 'Present' || status === 'Incomplete') {
                // Only deduct permissionDeduction when a permission actually waived a late/early penalty
                // so missed hours are never double-counted against both totalPenalty and permissionDeduction.
                const appliedPermissionDeduction = waivedByPermission ? permissionDeduction : 0;
                const baseWorkingValue = isHalfDayLeave ? 0.5 : 1.0;
                working_day_value = Math.max(0, baseWorkingValue - totalPenalty - appliedPermissionDeduction);
                if (totalPenalty > 0 || appliedPermissionDeduction > 0) {
                    console.log(`[Deduction] User: ${user_id}, Date: ${recordDateStr}, Base: ${baseWorkingValue}, Penalty: ${totalPenalty}, PermDed: ${appliedPermissionDeduction}, Final WDV: ${working_day_value}`);
                }
            }
        }
    } else if (status === 'Permission' || (dayPermissions.length > 0 && (status === 'Absent' || !status))) {
        // Special case for Permission-only days or approved permission days where user didn't punch
        status = 'Permission';
        working_day_value = Math.max(0, 1.0 - permissionDeduction);
        total_hours = "00:00";
    } else if (status === 'On Leave' || (leaveDetail && (status === 'Absent' || !status))) {
        status = 'On Leave';
        working_day_value = (leaveDetail && leaveDetail.is_half_day) ? 0.5 : 0.0;
    } else if (status === 'Holiday' || status === 'Week Off') {
        working_day_value = 1.0;
    } else if (status === 'Absent' || !status) {
        if (record.is_edited && status === 'Absent') {
            status = 'Absent';
            working_day_value = 0.0;
        } else if (is_holiday) {
            status = 'Holiday';
            working_day_value = 1.0;
        } else if (is_week_off) {
            status = 'Week Off';
            working_day_value = 1.0;
        } else {
            working_day_value = 0.0;
            status = recordDateStr > todayStr ? null : 'Absent';
        }
    }

    return {
        ...record,
        status,
        total_hours,
        late_penalty,
        early_penalty,
        working_day_value: parseFloat(working_day_value.toFixed(2)),
        shift_hours,
        is_week_off,
        is_holiday,
        holiday_name: holidayDetail ? holidayDetail.name : null,
        leave_type: leaveDetail ? leaveDetail.leave_type : record.leave_type,
        is_half_day: leaveDetail ? leaveDetail.is_half_day : record.is_half_day,
        half_day_period: leaveDetail ? leaveDetail.half_day_period : record.half_day_period,
        reason: leaveDetail ? leaveDetail.reason : (dayPermissions.length > 0 ? dayPermissions[0].reason : record.reason),
        permission_deduction: permissionDeduction.toFixed(2),
        permissions: dayPermissions.map(p => ({
            id: p.id,
            start_time: p.start_time,
            end_time: p.end_time,
            reason: p.reason
        }))
    };
};

const getAttendanceDataInternal = async (startDate, endDate, userId = null, userRole = 'admin', targetUserIds = null) => {
    console.log(`[AttendanceInternal] Request for ${startDate} to ${endDate}. UserID: ${userId}, Role: ${userRole}, Targets: ${targetUserIds}`);
    // Ensure we have strings for dates
    startDate = startDate || getISTDate();
    endDate = endDate || getISTDate();

    let dbAttendance;

    if (startDate && endDate) {
        dbAttendance = await Attendance.getInRange(startDate, endDate);
    } else {
        dbAttendance = await Attendance.getAll();
    }

    // Filter DB attendance for employees or target users
    if (userRole === 'employee' && userId) {
        dbAttendance = dbAttendance.filter(a => String(a.user_id) === String(userId));
    } else if (targetUserIds && Array.isArray(targetUserIds) && targetUserIds.length > 0) {
        dbAttendance = dbAttendance.filter(a => targetUserIds.includes(String(a.user_id)));
    }

    // Fetch all approved leaves
    let leaveQuery = "SELECT * FROM leaves WHERE status = 'Approved'";
    const leaveParams = [];
    if (startDate && endDate) {
        leaveQuery += " AND (start_date <= ? AND end_date >= ?)";
        leaveParams.push(endDate, startDate);
    }
    if (userId && userRole === 'employee') {
        leaveQuery += " AND employee_id = ?";
        leaveParams.push(userId);
    } else if (targetUserIds && Array.isArray(targetUserIds) && targetUserIds.length > 0) {
        const placeholders = targetUserIds.map(() => '?').join(',');
        leaveQuery += ` AND employee_id IN (${placeholders})`;
        leaveParams.push(...targetUserIds);
    }
    const [allLeaves] = await pool.execute(leaveQuery, leaveParams);

    // Filter for permissions separately
    const permissions = allLeaves.filter(l => l.leave_type === 'Permission');

    // Fetch biometric logs for the same range
    const logs = await fetchBiometricLogsInternal(startDate, endDate);

    // Fetch all holidays
    const [allHolidays] = await pool.execute("SELECT * FROM holidays");

    // Fetch shift roster for overrides
    const roster = await ShiftRoster.getRoster(startDate, endDate);
    const rosterMap = {};
    roster.forEach(r => {
        const dateStr = formatDate(r.roster_date);
        rosterMap[`${r.user_id}_${dateStr}`] = r;
    });

    let finalAttendance = [];

    const { User } = require('../models/userModel');
    let users = await User.getAll();

    if (targetUserIds && Array.isArray(targetUserIds) && targetUserIds.length > 0) {
        users = users.filter(u => targetUserIds.includes(String(u.id)));
    }

    const userMap = {};
    const userByIdMap = {};
    users.forEach(u => {
        if (u.biometric_id) userMap[String(u.biometric_id).trim()] = u;
        if (u.emp_id) userMap[String(u.emp_id).trim()] = u;
        userByIdMap[String(u.id)] = u;
    });

    const combinedData = {};

    // 1. Initialize with DB records
    dbAttendance.forEach(a => {
        const dateStr = formatDate(a.date);
        const key = `${a.user_id}_${dateStr}`;
        const rosterEntry = rosterMap[key];
        const u = userByIdMap[String(a.user_id)];

        combinedData[key] = {
            ...a,
            date: dateStr,
            punches: [],
            biometric_punches: [],
            is_edited: (Number(a.is_edited) === 1 || a.is_edited === true) ? 1 : 0,
            actual_punch_in: a.actual_punch_in || null,
            actual_punch_out: a.actual_punch_out || null,
            branch_id: a.branch_id || a.branch,
            department_id: a.department_id || a.department,
            shift_id: rosterEntry ? rosterEntry.shift_id : (a.shift_id || a.shift),
            shift: rosterEntry ? rosterEntry.shift_name : (a.shift_name || a.shift),
            employee_name: u ? u.employee_name : a.employee_name,
            emp_id: u ? u.emp_id : a.emp_id,
            company: u ? u.company : a.company,
            employment_type: u ? u.employment_type : a.employment_type,
            work_mode: u ? u.work_location : a.work_mode,
            designation: u ? u.designation_name : a.designation,
            department: u ? u.department_name : a.department,
            branch: u ? u.branch_name : a.branch
        };
        if (rosterEntry) combinedData[key].is_rostered = true;
        if (a.punch_in && a.punch_in !== '00:00' && a.punch_in !== '--:--') {
            combinedData[key].punches.push(a.punch_in);
        }
        if (a.punch_out && a.punch_out !== '00:00' && a.punch_out !== '--:--') {
            combinedData[key].punches.push(a.punch_out);
        }
    });

    // 2. Add/Merge biometric logs
    if (logs.length > 0) {
        logs.forEach(log => {
            const user = userMap[String(log.emp_id).trim()];
            if (!user) return;

            if (userRole === 'employee' && userId && String(user.id) !== String(userId)) return;

            const dateStr = normalizeDate(log.date);
            const key = `${user.id}_${dateStr}`;

            if (!combinedData[key]) {
                combinedData[key] = {
                    id: `bio_${user.id}_${dateStr}`,
                    user_id: user.id,
                    employee_name: user.employee_name,
                    emp_id: user.emp_id,
                    designation: user.designation_name,
                    department: user.department_name,
                    branch: user.branch_name,
                    branch_id: user.branch,
                    department_id: user.department,
                    shift_id: user.shift,
                    company: user.company,
                    shift: user.shift_name || user.shift,
                    date: dateStr,
                    punches: [],
                    biometric_punches: [],
                    is_edited: 0,
                    actual_punch_in: null,
                    actual_punch_out: null,
                    status: 'Present',
                    employment_type: user.employment_type,
                    work_mode: user.work_location
                };

                const rosterEntry = rosterMap[key];
                if (rosterEntry) {
                    combinedData[key].shift_id = rosterEntry.shift_id;
                    combinedData[key].shift = rosterEntry.shift_name;
                    combinedData[key].is_rostered = true;
                }
            }
            if (!combinedData[key].biometric_punches) combinedData[key].biometric_punches = [];
            combinedData[key].biometric_punches.push(log.time);
            combinedData[key].punches.push(log.time);
            combinedData[key].is_biometric = true;
        });
    }

    // 3. Fill gaps for all users for all dates
    const startDateObj = new Date(startDate);
    const endDateObj = new Date(endDate);

    users.forEach(user => {
        if (userRole === 'employee' && userId && String(user.id) !== String(userId)) return;

        let d = new Date(startDateObj);
        while (d <= endDateObj) {
            const dateStr = formatDate(d);
            const key = `${user.id}_${dateStr}`;

            if (!combinedData[key]) {
                const todayStr = getISTDate();
                const isFuture = dateStr > todayStr;

                combinedData[key] = {
                    id: `gen_${user.id}_${dateStr}`,
                    user_id: user.id,
                    employee_name: user.employee_name,
                    emp_id: user.emp_id,
                    designation: user.designation_name,
                    department: user.department_name,
                    branch: user.branch_name,
                    branch_id: user.branch,
                    department_id: user.department,
                    shift_id: user.shift,
                    company: user.company,
                    shift: user.shift_name || user.shift,
                    date: dateStr,
                    punches: [],
                    biometric_punches: [],
                    is_edited: 0,
                    actual_punch_in: null,
                    actual_punch_out: null,
                    status: isFuture ? null : 'Absent',
                    employment_type: user.employment_type,
                    work_mode: user.work_location
                };

                const rosterEntry = rosterMap[key];
                if (rosterEntry) {
                    combinedData[key].shift_id = rosterEntry.shift_id;
                    combinedData[key].shift = rosterEntry.shift_name;
                    combinedData[key].is_rostered = true;
                }
            }
            d.setDate(d.getDate() + 1);
        }
    });

    const consolidated = await Promise.all(Object.values(combinedData).map(async group => {
        const uniqueBioPunches = [...new Set((group.biometric_punches || []).filter(p => p && p !== '00:00' && p !== '--:--'))].sort();
        const uniquePunches = [...new Set((group.punches || []).filter(p => p && p !== '00:00' && p !== '--:--'))].sort();

        let punch_in = null;
        let punch_out = null;
        let actual_punch_in = group.actual_punch_in || null;
        let actual_punch_out = group.actual_punch_out || null;

        // If biometric punches exist from device, they represent the original raw punch
        if (!actual_punch_in && uniqueBioPunches.length > 0) {
            actual_punch_in = uniqueBioPunches[0];
        }
        if (!actual_punch_out && uniqueBioPunches.length > 1) {
            actual_punch_out = uniqueBioPunches[uniqueBioPunches.length - 1];
        }

        const isEdited = Number(group.is_edited) === 1 || group.is_edited === true;

        if (isEdited) {
            // Keep the admin edited punch times
            punch_in = group.punch_in || (uniquePunches.length > 0 ? uniquePunches[0] : null);
            punch_out = group.punch_out || (uniquePunches.length > 1 ? uniquePunches[uniquePunches.length - 1] : null);
            if (!actual_punch_in) {
                actual_punch_in = uniqueBioPunches.length > 0 ? uniqueBioPunches[0] : punch_in;
            }
            if (!actual_punch_out) {
                actual_punch_out = uniqueBioPunches.length > 1 ? uniqueBioPunches[uniqueBioPunches.length - 1] : punch_out;
            }
        } else {
            punch_in = uniquePunches.length > 0 ? uniquePunches[0] : group.punch_in;
            punch_out = uniquePunches.length > 1 ? uniquePunches[uniquePunches.length - 1] : group.punch_out;
            if (!actual_punch_in) actual_punch_in = punch_in;
            if (!actual_punch_out) actual_punch_out = punch_out;
        }

        const { start: shiftStart, end: shiftEnd } = await getShiftTimes(group.shift);

        let late_punch_in = "00:00", late_punch_out = "00:00", early_punch_out = "00:00", total_hours = "00:00";

        if (shiftStart && shiftEnd) {
            if (punch_in) late_punch_in = calculateTimeDiff(punch_in, shiftStart, 'late_in');
            if (punch_out) {
                late_punch_out = calculateTimeDiff(punch_out, shiftEnd, 'late_out');
                early_punch_out = calculateTimeDiff(punch_out, shiftEnd, 'early_out');
            }
        }
        if (punch_in && punch_out) total_hours = calculateTotalHours(punch_in, punch_out);

        return enrichAttendanceRecord({
            ...group,
            punch_in,
            punch_out,
            actual_punch_in,
            actual_punch_out,
            is_edited: isEdited ? 1 : 0,
            late_punch_in,
            late_punch_out,
            early_punch_out,
            total_hours,
            status: group.status
        }, group.shift, allLeaves, allHolidays);
    }));

    finalAttendance = consolidated;

    const [allUsers] = await pool.execute("SELECT u.id, u.employee_name, u.emp_id, u.biometric_id, u.company, u.shift, d.name as designation_name, dep.name as department_name, b.name as branch_name FROM users u LEFT JOIN designations d ON u.designation = d.id LEFT JOIN departments dep ON u.department = dep.id LEFT JOIN branches b ON u.branch = b.id");
    const userMapGlobal = {};
    allUsers.forEach(u => { userMapGlobal[String(u.id)] = u; });

    // Note: enrichAttendanceRecord handles approved leaves via gap filler.
    return finalAttendance;
};

// In-memory cache for biometric logs to avoid redundant WAN SOAP requests
const biometricCache = new Map();
const BIOMETRIC_CACHE_TTL = 3 * 60 * 1000; // 3 minutes

const clearBiometricCache = () => {
    biometricCache.clear();
};

const fetchBiometricLogsInternal = async (fromDate, toDate, forceRefresh = false) => {
    const fDateStr = fromDate || getISTDate();
    const tDateStr = toDate || getISTDate();
    const cacheKey = `${fDateStr}_${tDateStr}`;

    if (!forceRefresh && biometricCache.has(cacheKey)) {
        const cached = biometricCache.get(cacheKey);
        if (cached.data && (Date.now() - cached.timestamp < BIOMETRIC_CACHE_TTL)) {
            return cached.data;
        }
        if (cached.inFlightPromise) {
            return await cached.inFlightPromise;
        }
    }

    const fetchPromise = (async () => {
        try {
            const devices = await Device.getAll();
            if (devices.length === 0) {
                console.log('No devices found in database.');
                return [];
            }

            const fDate = `${fDateStr} 00:00`;
            const tDate = `${tDateStr} 23:59`;

            const allLogsMap = new Map();

            // 1. Load local biometric_punches table (populated directly by ADMS push + previously saved SOAP punches)
            try {
                const BiometricPunch = require('../models/biometricPunchModel');
                const localPunches = await BiometricPunch.getByDateRange(fDateStr, tDateStr);
                if (localPunches && localPunches.length > 0) {
                    for (const p of localPunches) {
                        const dateNorm = normalizeDate(p.date);
                        const empIdClean = String(p.emp_id).trim();
                        const key = `${empIdClean}_${dateNorm}_${p.time}`;
                        allLogsMap.set(key, {
                            emp_id: empIdClean,
                            date: dateNorm,
                            time: p.time,
                            timestamp: p.timestamp || `${dateNorm} ${p.time}`,
                            device_name: p.device_name || 'Biometric Device'
                        });
                    }
                }
            } catch (admsErr) {
                console.warn('[Biometric] Local biometric_punches query notice:', admsErr.message);
            }

            // 2. Query SOAP API for all registered physical devices in parallel
            const biometricApiUrl = process.env.BIOMETRIC_API_URL || 'http://210.18.138.85:80/iclock/webapiservice.asmx?op=GetTransactionsLog';
            const biometricUser = process.env.BIOMETRIC_API_USER || 'API';
            const biometricPassword = process.env.BIOMETRIC_API_PASSWORD || 'Essl@123';

            const activeDevices = devices.filter(d =>
                d.serial_number &&
                d.serial_number !== 'UNKNOWN' &&
                !d.serial_number.startsWith('TEST')
            );

            const logPromises = activeDevices.map(async (device) => {
                try {
                    const soapEnvelope = `<?xml version="1.0" encoding="utf-8"?>
<soap:Envelope xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance"
               xmlns:xsd="http://www.w3.org/2001/XMLSchema"
               xmlns:soap="http://schemas.xmlsoap.org/soap/envelope/">
    <soap:Body>
        <GetTransactionsLog xmlns="http://tempuri.org/">
            <FromDate>${fDate}</FromDate>
            <ToDate>${tDate}</ToDate>
            <SerialNumber>${device.serial_number}</SerialNumber>
            <UserName>${biometricUser}</UserName>
            <UserPassword>${biometricPassword}</UserPassword>
            <strDataList>123</strDataList>
        </GetTransactionsLog>
    </soap:Body>
</soap:Envelope>`;

                    const response = await axios.post(biometricApiUrl, soapEnvelope, {
                        headers: {
                            'Content-Type': 'text/xml; charset=utf-8',
                            'SOAPAction': 'http://tempuri.org/GetTransactionsLog'
                        },
                        timeout: 8000
                    });

                    const parser = new xml2js.Parser({ explicitArray: false, ignoreAttrs: true });
                    const result = await parser.parseStringPromise(response.data);

                    const body = result['soap:Envelope']?.['soap:Body'] || result['s:Envelope']?.['s:Body'] || result['Envelope']?.['Body'];
                    const apiResponse = body?.['GetTransactionsLogResponse'] || body?.['ns0:GetTransactionsLogResponse'];
                    let rawData = apiResponse?.['strDataList'];

                    if (!rawData || typeof rawData !== 'string') return [];

                    const lines = rawData.trim().split('\n');
                    const parsed = [];
                    lines.forEach(line => {
                        const parts = line.split('\t').map(p => p.trim()).filter(Boolean);
                        if (parts.length < 2) return;
                        const empId = parts[0];
                        const timestamp = parts[1];
                        if (!timestamp || timestamp === '123') return;
                        const [dateRaw, time] = timestamp.split(' ');
                        if (!dateRaw || !time) return;
                        const date = normalizeDate(dateRaw);
                        const empIdClean = String(empId).trim();
                        const key = `${empIdClean}_${date}_${time}`;

                        parsed.push({
                            emp_id: empIdClean,
                            date,
                            time,
                            timestamp: `${date} ${time}`,
                            device_name: device.name,
                            device_sn: device.serial_number
                        });

                        if (!allLogsMap.has(key)) {
                            allLogsMap.set(key, {
                                emp_id: empIdClean,
                                date,
                                time,
                                timestamp: `${date} ${time}`,
                                device_name: device.name
                            });
                        }
                    });
                    return parsed;
                } catch (err) {
                    console.error(`Error fetching logs for device ${device.name} (${device.serial_number}):`, err.message);
                    return [];
                }
            });

            const results = await Promise.all(logPromises);
            const flatNewLogs = results.flat();

            // 3. Persist new SOAP punches into biometric_punches table
            if (flatNewLogs.length > 0) {
                try {
                    const BiometricPunch = require('../models/biometricPunchModel');
                    const punchRows = flatNewLogs.map(l => ({
                        device_sn: l.device_sn,
                        device_name: l.device_name,
                        emp_id: l.emp_id,
                        punch_time: l.timestamp,
                        date: l.date,
                        time: l.time,
                        verify_type: 1,
                        punch_state: 0
                    }));
                    await BiometricPunch.createBulk(punchRows);
                } catch (saveErr) {
                    console.warn('[Biometric] Auto-save SOAP punches notice:', saveErr.message);
                }
            }

            const mergedList = Array.from(allLogsMap.values()).sort((a, b) => {
                const tsA = a.timestamp || `${a.date} ${a.time}`;
                const tsB = b.timestamp || `${b.date} ${b.time}`;
                return tsA.localeCompare(tsB);
            });

            biometricCache.set(cacheKey, {
                timestamp: Date.now(),
                data: mergedList,
                inFlightPromise: null
            });
            return mergedList;
        } catch (error) {
            console.error('Error fetching biometric logs:', error.message);
            const stale = biometricCache.get(cacheKey);
            if (stale && stale.data) {
                console.warn(`[Biometric] Serving ${stale.data.length} cached logs as fallback`);
                return stale.data;
            }
            return [];
        }
    })();

    biometricCache.set(cacheKey, {
        timestamp: biometricCache.get(cacheKey)?.timestamp || 0,
        data: biometricCache.get(cacheKey)?.data || null,
        inFlightPromise: fetchPromise
    });

    return await fetchPromise;
};

const formatDate = (date) => {
    if (!date) return '';
    try {
        const d = new Date(date);
        if (isNaN(d.getTime())) return date; // return as is if invalid

        const year = d.getFullYear();
        const month = String(d.getMonth() + 1).padStart(2, '0');
        const day = String(d.getDate()).padStart(2, '0');
        return `${year}-${month}-${day}`;
    } catch (e) {
        return date;
    }
};

const normalizeDate = (dateStr) => {
    if (!dateStr) return '';
    // Handle various formats like DD-MM-YYYY, DD/MM/YYYY etc.
    const parts = dateStr.split(/[-/]/);
    if (parts.length === 3) {
        // If it starts with a 4-digit year (YYYY-MM-DD or YYYY/MM/DD)
        if (parts[0].length === 4) {
            return `${parts[0]}-${parts[1].padStart(2, '0')}-${parts[2].padStart(2, '0')}`;
        }
        // If it ends with a 4-digit year (DD-MM-YYYY or DD/MM/YYYY)
        if (parts[2].length === 4) {
            return `${parts[2]}-${parts[1].padStart(2, '0')}-${parts[0].padStart(2, '0')}`;
        }
    }
    return dateStr;
};


exports.saveAttendance = async (req, res) => {
    try {
        const { user_id, date, punch_in, punch_out, status, actual_punch_in, actual_punch_out } = req.body;

        // Check if attendance already exists for this user and date
        const [existing] = await pool.execute(
            'SELECT id, punch_in, punch_out, actual_punch_in, actual_punch_out FROM attendance WHERE user_id = ? AND date = ?',
            [user_id || null, date || null]
        );

        let resolvedActualIn = actual_punch_in || null;
        let resolvedActualOut = actual_punch_out || null;
        if (existing.length > 0) {
            if (!resolvedActualIn) resolvedActualIn = existing[0].actual_punch_in || existing[0].punch_in || punch_in || null;
            if (!resolvedActualOut) resolvedActualOut = existing[0].actual_punch_out || existing[0].punch_out || punch_out || null;
        } else {
            if (!resolvedActualIn) resolvedActualIn = punch_in || null;
            if (!resolvedActualOut) resolvedActualOut = punch_out || null;
        }

        const [users] = await pool.execute('SELECT shift, biometric_id, emp_id FROM users WHERE id = ?', [user_id || null]);
        if (users.length === 0) return res.status(404).json({ message: 'User not found' });

        const userBioId = users[0].biometric_id || users[0].emp_id;

        const [roster] = await pool.execute(
            `SELECT s.name as shift_name FROM shift_roster sr 
             JOIN shifts s ON sr.shift_id = s.id 
             WHERE sr.user_id = ? AND sr.roster_date = ?`,
            [user_id || null, date]
        );
        const activeShift = roster.length > 0 ? roster[0].shift_name : users[0].shift;

        const { start: shiftStart, end: shiftEnd } = await getShiftTimes(activeShift);

        let late_punch_in = "00:00";
        let late_punch_out = "00:00";
        let early_punch_out = "00:00";
        let total_hours = "00:00";

        if (shiftStart && shiftEnd) {
            if (punch_in) late_punch_in = calculateTimeDiff(punch_in, shiftStart, 'late_in');
            if (punch_out) {
                late_punch_out = calculateTimeDiff(punch_out, shiftEnd, 'late_out');
                early_punch_out = calculateTimeDiff(punch_out, shiftEnd, 'early_out');
            }
        }

        if (punch_in && punch_out) total_hours = calculateTotalHours(punch_in, punch_out);

        const attendanceData = {
            user_id,
            date,
            punch_in: punch_in || null,
            punch_out: punch_out || null,
            actual_punch_in: resolvedActualIn,
            actual_punch_out: resolvedActualOut,
            late_punch_in,
            late_punch_out,
            early_punch_out,
            total_hours,
            status: status || 'Present',
            biometric_id: userBioId || null,
            is_edited: 1
        };

        let attendanceId;
        if (existing.length > 0) {
            attendanceId = existing[0].id;
            await Attendance.update(attendanceId, attendanceData);
            return res.status(200).json({ message: 'Attendance updated successfully', id: attendanceId });
        } else {
            attendanceId = await Attendance.create(attendanceData);
            return res.status(201).json({ message: 'Attendance saved successfully', id: attendanceId });
        }
    } catch (error) {
        console.error('Error saving attendance:', error);
        res.status(500).json({ message: 'Error saving attendance', error: error.message });
    }
};

exports.getTodayStatus = async (req, res) => {
    try {
        const { userId } = req.params;
        const date = getISTDate();

        // Security check: non-admins can only view their own status or their direct reports
        const isAdmin = isUserAdmin(req.user);
        if (!isAdmin && String(req.user.id) !== String(userId)) {
            const [subCheck] = await pool.execute('SELECT id FROM users WHERE id = ? AND (reporting_manager = ? OR FIND_IN_SET(?, reporting_manager) > 0)', [userId, req.user.id, req.user.id]);
            if (subCheck.length === 0) {
                return res.status(403).json({ message: 'Forbidden: You can only view your own or direct report status' });
            }
        }

        // Fetch user shift info
        const [users] = await pool.execute('SELECT shift FROM users WHERE id = ?', [userId || null]);
        if (!users || users.length === 0) {
            return res.status(404).json({ message: 'User not found' });
        }
        const [roster] = await pool.execute(
            `SELECT s.name as shift_name FROM shift_roster sr 
             JOIN shifts s ON sr.shift_id = s.id 
             WHERE sr.user_id = ? AND sr.roster_date = ?`,
            [userId || null, date]
        );
        const activeShift = roster.length > 0 ? roster[0].shift_name : users[0].shift;

        if (users.length > 0 && activeShift) {
            const { start, end } = await getShiftTimes(activeShift);
            let duration = 0;
            if (start && end) {
                const startMins = getMinutesFromTime(start);
                const endMins = getMinutesFromTime(end);
                duration = (endMins - startMins) / 60;
                if (duration < 0) duration += 24; // Overnight shifts
            }
            shiftInfo = { start, end, duration: parseFloat(duration).toFixed(1) };
        }

        // 1. Get attendance record for today
        let [attendance] = await pool.execute(
            'SELECT * FROM attendance WHERE user_id = ? AND date = ?',
            [userId || null, date]
        );

        // Auto-punch logic: If no record in DB, check biometric logs
        if (attendance.length === 0) {
            const [users] = await pool.execute('SELECT biometric_id, emp_id, shift FROM users WHERE id = ?', [userId || null]);
            if (users.length > 0) {
                const user = users[0];
                const userBioId = user.biometric_id || user.emp_id;

                // Fetch biometric logs for today
                const logs = await fetchBiometricLogsInternal(date, date);
                const userLogs = logs.filter(l => String(l.emp_id).trim() === String(userBioId).trim());

                if (userLogs.length > 0) {
                    userLogs.sort((a, b) => a.time.localeCompare(b.time));
                    const punch_in = userLogs[0].time;
                    const punch_out = userLogs.length > 1 ? userLogs[userLogs.length - 1].time : null;

                    // Check Shift Roster for override
                    const [roster] = await pool.execute(
                        `SELECT s.name as shift_name FROM shift_roster sr 
                         JOIN shifts s ON sr.shift_id = s.id 
                         WHERE sr.user_id = ? AND sr.roster_date = ?`,
                        [userId || null, date]
                    );
                    const activeShift = roster.length > 0 ? roster[0].shift_name : user.shift;

                    const { start: shiftStart, end: shiftEnd } = await getShiftTimes(activeShift);
                    let late_punch_in = "00:00";
                    let late_punch_out = "00:00";
                    let early_punch_out = "00:00";
                    let total_hours = "00:00";

                    if (shiftStart) {
                        late_punch_in = calculateTimeDiff(punch_in, shiftStart, 'late_in');
                        if (punch_out && shiftEnd) {
                            late_punch_out = calculateTimeDiff(punch_out, shiftEnd, 'late_out');
                            early_punch_out = calculateTimeDiff(punch_out, shiftEnd, 'early_out');
                        }
                    }
                    if (punch_in && punch_out) total_hours = calculateTotalHours(punch_in, punch_out);

                    // Create record in DB
                    const status = 'Present';
                    await Attendance.create({
                        user_id: userId,
                        date,
                        punch_in,
                        punch_out,
                        late_punch_in,
                        late_punch_out,
                        early_punch_out,
                        total_hours,
                        status: status,
                        biometric_id: userBioId
                    });

                    // Re-fetch to get the new record with its ID
                    const [newAttn] = await pool.execute(
                        'SELECT * FROM attendance WHERE user_id = ? AND date = ?',
                        [userId || null, date]
                    );
                    attendance = newAttn;
                }
            }
        }

        if (attendance.length === 0) {
            return res.json({ status: 'not_clocked_in', shiftInfo });
        }

        let attn = attendance[0];

        // If clocked in but punch_out is missing, check if biometric punch out occurred today
        if (attn.punch_in && (!attn.punch_out || attn.punch_out === '--:--' || attn.punch_out === '00:00')) {
            const [uRows] = await pool.execute('SELECT biometric_id, emp_id FROM users WHERE id = ?', [userId || null]);
            if (uRows.length > 0) {
                const userBioId = uRows[0].biometric_id || uRows[0].emp_id;
                const logs = await fetchBiometricLogsInternal(date, date);
                const userLogs = logs.filter(l => String(l.emp_id).trim() === String(userBioId).trim() && l.time > attn.punch_in);
                if (userLogs.length > 0) {
                    userLogs.sort((a, b) => a.time.localeCompare(b.time));
                    const latestOut = userLogs[userLogs.length - 1].time;
                    const total_hours = calculateTotalHours(attn.punch_in, latestOut);
                    await pool.execute(
                        'UPDATE attendance SET punch_out = ?, actual_punch_out = ?, total_hours = ?, status = "Present" WHERE id = ?',
                        [latestOut, latestOut, total_hours, attn.id]
                    );
                    attn.punch_out = latestOut;
                    attn.actual_punch_out = latestOut;
                    attn.total_hours = total_hours;
                    attn.status = 'Present';
                }
            }
        }

        // 2. Get active break
        const [activeBreak] = await pool.execute(
            'SELECT * FROM attendance_breaks WHERE attendance_id = ? AND break_end IS NULL',
            [attn.id || null]
        );

        // 3. Get all breaks to calculate total breakdown
        const [allBreaks] = await pool.execute(
            'SELECT * FROM attendance_breaks WHERE attendance_id = ? ORDER BY break_start DESC',
            [attn.id || null]
        );

        // 4. Get active team count (clocked in but not clocked out)
        const [activeTeam] = await pool.execute(
            'SELECT COUNT(DISTINCT user_id) as count FROM attendance WHERE date = ? AND punch_out IS NULL',
            [date]
        );

        if (attn && attn.total_break_time && typeof attn.total_break_time === 'string' && attn.total_break_time.startsWith('-')) {
            attn.total_break_time = '00:00:00';
        }

        res.json({
            status: activeBreak.length > 0 ? 'on_break' : (attn.punch_out ? 'clocked_out' : 'clocked_in'),
            attendance: attn,
            breaks: allBreaks,
            activeBreak: activeBreak.length > 0 ? activeBreak[0] : null,
            shiftInfo,
            activeTeamCount: activeTeam[0].count
        });

    } catch (error) {
        console.error('Error getting today status:', error);
        res.status(500).json({ message: 'Error getting today status', error: error.message });
    }
};

exports.webClockIn = async (req, res) => {
    try {
        const isAdmin = isUserAdmin(req.user);
        const user_id = (!isAdmin || !req.body.user_id) ? req.user.id : req.body.user_id;
        const { latitude, longitude, location } = req.body;
        const date = getISTDate();
        const web_punch_in = getISTTime();

        const [users] = await pool.execute('SELECT shift, biometric_id, emp_id, web_clock_in_allowed FROM users WHERE id = ?', [user_id || null]);
        if (users.length === 0) return res.status(404).json({ message: 'User not found' });

        if (users[0].web_clock_in_allowed === 0) {
            return res.status(403).json({ message: 'Web clock-in is not enabled for your account.' });
        }

        const userBioId = users[0].biometric_id || users[0].emp_id;
        let machinePunches = [];
        try {
            const logs = await fetchBiometricLogsInternal(date, date);
            machinePunches = logs.filter(l => String(l.emp_id).trim() === String(userBioId).trim()).map(l => l.time);
        } catch (e) {
            console.error('Error fetching biometric logs during web clock-in:', e.message);
        }

        const [existing] = await pool.execute(
            'SELECT * FROM attendance WHERE user_id = ? AND date = ?',
            [user_id || null, date]
        );

        const allPunches = [web_punch_in, ...machinePunches];
        if (existing.length > 0) {
            if (existing[0].punch_in) allPunches.push(existing[0].punch_in);
            if (existing[0].punch_out) allPunches.push(existing[0].punch_out);
        }

        const uniquePunches = [...new Set(allPunches.filter(p => p && p !== '00:00' && p !== '--:--'))].sort();
        const finalPunchIn = uniquePunches[0];
        const punchInMins = getMinutesFromTime(finalPunchIn);
        const punchOutCandidates = uniquePunches.filter(p => {
            if (p === finalPunchIn) return false;
            return (getMinutesFromTime(p) - punchInMins >= 240);
        });
        const finalPunchOut = punchOutCandidates.length > 0 ? punchOutCandidates[punchOutCandidates.length - 1] : null;

        // Check Shift Roster for override
        const [roster] = await pool.execute(
            `SELECT s.name as shift_name FROM shift_roster sr 
             JOIN shifts s ON sr.shift_id = s.id 
             WHERE sr.user_id = ? AND sr.roster_date = ?`,
            [user_id || null, date]
        );
        const activeShift = roster.length > 0 ? roster[0].shift_name : users[0].shift;

        const { start: shiftStart, end: shiftEnd } = await getShiftTimes(activeShift);
        let late_punch_in = "00:00";
        let late_punch_out = "00:00";
        let early_punch_out = "00:00";
        let total_hours = "00:00";

        if (shiftStart) {
            if (finalPunchIn) late_punch_in = calculateTimeDiff(finalPunchIn, shiftStart, 'late_in');
            if (finalPunchOut && shiftEnd) {
                late_punch_out = calculateTimeDiff(finalPunchOut, shiftEnd, 'late_out');
                early_punch_out = calculateTimeDiff(finalPunchOut, shiftEnd, 'early_out');
            }
        }
        if (finalPunchIn && finalPunchOut) total_hours = calculateTotalHours(finalPunchIn, finalPunchOut);

        const status = 'Present';
        const io = req.app.get('socketio');
        const { sendNotification, emitRealtimeEvent } = require('../utils/notificationHelper');
        const userName = req.user.name || req.user.employee_name || 'Employee';

        // Record web punch into biometric_punches table
        try {
            const BiometricPunch = require('../models/biometricPunchModel');
            await BiometricPunch.createBulk([{
                device_sn: 'WEB_APP',
                device_name: 'HRMS Web App',
                emp_id: userBioId,
                punch_time: `${date} ${web_punch_in}`,
                date,
                time: web_punch_in,
                verify_type: 99,
                punch_state: 0
            }]);
        } catch (e) {
            console.warn('[WebClockIn] biometric_punches insert notice:', e.message);
        }

        if (existing.length > 0) {
            await pool.execute(
                'UPDATE attendance SET punch_in = ?, punch_out = ?, late_punch_in = ?, late_punch_out = ?, early_punch_out = ?, total_hours = ?, status = ?, latitude_in = ?, longitude_in = ?, punch_in_location = ?, is_web_punch = 1 WHERE id = ?',
                [finalPunchIn, finalPunchOut, late_punch_in, late_punch_out, early_punch_out, total_hours, status, latitude || null, longitude || null, location || null, existing[0].id]
            );

            // Send notification for Punch In if it just happened or was updated
            if (finalPunchIn) {
                await sendNotification(io, {
                    role: 'admin',
                    type: 'attendance',
                    title: 'Attendance Update',
                    message: `${userName} clocked in at ${finalPunchIn}`,
                    extra_data: { user_id, date, type: 'punch_in' }
                });
                emitRealtimeEvent(io, 'my_punch', { user_id, date, punch_in: finalPunchIn, punch_out: finalPunchOut, status }, { user_id });
            }

            return res.status(200).json({ message: 'Clock-in info updated/interlinked', id: existing[0].id });
        } else {
            const [result] = await pool.execute(
                'INSERT INTO attendance (user_id, date, punch_in, punch_out, late_punch_in, late_punch_out, early_punch_out, total_hours, status, is_web_punch, latitude_in, longitude_in, punch_in_location, biometric_id) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
                [user_id || null, date, finalPunchIn, finalPunchOut, late_punch_in, late_punch_out, early_punch_out, total_hours, status, 1, latitude || null, longitude || null, location || null, userBioId]
            );

            await sendNotification(io, {
                role: 'admin',
                type: 'attendance',
                title: 'New Punch In',
                message: `${userName} clocked in at ${finalPunchIn}`,
                extra_data: { user_id, date, type: 'punch_in' }
            });
            emitRealtimeEvent(io, 'my_punch', { user_id, date, punch_in: finalPunchIn, punch_out: finalPunchOut, status }, { user_id });

            return res.status(201).json({ message: 'Clocked in successfully', id: result.insertId });
        }

    } catch (error) {
        console.error('Error in web clock-in:', error);
        res.status(500).json({ message: 'Error in web clock-in', error: error.message });
    }
};

exports.webClockOut = async (req, res) => {
    try {
        const isAdmin = isUserAdmin(req.user);
        const user_id = (!isAdmin || !req.body.user_id) ? req.user.id : req.body.user_id;
        const { latitude, longitude, location } = req.body;
        const date = getISTDate();
        const web_punch_out = getISTTime();

        const [attendance] = await pool.execute(
            'SELECT * FROM attendance WHERE user_id = ? AND date = ?',
            [user_id || null, date]
        );

        if (attendance.length === 0) {
            return res.status(400).json({ message: 'No clock-in record found for today.' });
        }

        const attn = attendance[0];
        const [users] = await pool.execute('SELECT shift, biometric_id, emp_id FROM users WHERE id = ?', [user_id || null]);
        const userBioId = users[0].biometric_id || users[0].emp_id;

        let machinePunches = [];
        try {
            const logs = await fetchBiometricLogsInternal(date, date);
            machinePunches = logs.filter(l => String(l.emp_id).trim() === String(userBioId).trim()).map(l => l.time);
        } catch (e) {
            console.error('Error fetching biometric logs during web clock-out:', e.message);
        }

        const allPunches = [web_punch_out, ...machinePunches];
        if (attn.punch_in) allPunches.push(attn.punch_in);
        if (attn.punch_out) allPunches.push(attn.punch_out);

        // Record web punch out into biometric_punches table
        try {
            const BiometricPunch = require('../models/biometricPunchModel');
            await BiometricPunch.createBulk([{
                device_sn: 'WEB_APP',
                device_name: 'HRMS Web App',
                emp_id: userBioId,
                punch_time: `${date} ${web_punch_out}`,
                date,
                time: web_punch_out,
                verify_type: 99,
                punch_state: 1
            }]);
        } catch (e) {
            console.warn('[WebClockOut] biometric_punches insert notice:', e.message);
        }

        const uniquePunches = [...new Set(allPunches.filter(p => p && p !== '00:00' && p !== '--:--'))].sort();
        // Check Shift Roster for override
        const [roster] = await pool.execute(
            `SELECT s.name as shift_name FROM shift_roster sr 
             JOIN shifts s ON sr.shift_id = s.id 
             WHERE sr.user_id = ? AND sr.roster_date = ?`,
            [user_id || null, date]
        );
        const activeShift = roster.length > 0 ? roster[0].shift_name : users[0].shift;

        const punch_in = uniquePunches[0];
        const punch_out = uniquePunches.length > 1 ? uniquePunches[uniquePunches.length - 1] : web_punch_out;

        const total_hours = calculateTotalHours(punch_in, punch_out);
        const { start: shiftStart, end: shiftEnd } = await getShiftTimes(activeShift);

        let early_punch_out = "00:00";
        let late_punch_out = "00:00";
        let late_punch_in = "00:00";
        if (shiftStart) late_punch_in = calculateTimeDiff(punch_in, shiftStart, 'late_in');
        if (shiftEnd) {
            early_punch_out = calculateTimeDiff(punch_out, shiftEnd, 'early_out');
            late_punch_out = calculateTimeDiff(punch_out, shiftEnd, 'late_out');
        }

        const status = 'Present';

        await pool.execute(
            'UPDATE attendance SET punch_in = ?, punch_out = ?, late_punch_in = ?, early_punch_out = ?, late_punch_out = ?, total_hours = ?, status = ?, latitude_out = ?, longitude_out = ?, punch_out_location = ?, is_web_punch = 1 WHERE id = ?',
            [punch_in, punch_out, late_punch_in, early_punch_out, late_punch_out, total_hours, status, latitude || null, longitude || null, location || null, attn.id || null]
        );

        const io = req.app.get('socketio');
        const { emitRealtimeEvent } = require('../utils/notificationHelper');
        emitRealtimeEvent(io, 'attendance_updated', { user_id, date, punch_in, punch_out, status, action: 'clock_out' }, { user_id, role: 'admin' });

        res.json({ message: 'Clocked out successfully and interlinked', status });
    } catch (error) {
        console.error('Error in web clock-out:', error);
        res.status(500).json({ message: 'Error in web clock-out', error: error.message });
    }
};


exports.startBreak = async (req, res) => {
    try {
        const isAdmin = isUserAdmin(req.user);
        const user_id = (!isAdmin || !req.body.user_id) ? req.user.id : req.body.user_id;
        const { latitude, longitude, location } = req.body;
        const date = getISTDate();
        const break_start = getISTDateTime();

        const [attendance] = await pool.execute(
            'SELECT id FROM attendance WHERE user_id = ? AND date = ?',
            [user_id || null, date]
        );

        if (attendance.length === 0) {
            return res.status(400).json({ message: 'Must clock in before taking a break.' });
        }

        const attnId = attendance[0].id;

        const [active] = await pool.execute(
            'SELECT id FROM attendance_breaks WHERE attendance_id = ? AND break_end IS NULL',
            [attnId || null]
        );

        if (active.length > 0) {
            return res.status(400).json({ message: 'Already on a break.' });
        }

        await pool.execute(
            'INSERT INTO attendance_breaks (attendance_id, user_id, break_start, latitude, longitude, location) VALUES (?, ?, ?, ?, ?, ?)',
            [attnId || null, user_id || null, break_start, latitude || null, longitude || null, location || null]
        );

        const io = req.app.get('socketio');
        const { emitRealtimeEvent } = require('../utils/notificationHelper');
        emitRealtimeEvent(io, 'attendance_updated', { user_id, date, action: 'break_start' }, { user_id, role: 'admin' });

        res.status(201).json({ message: 'Break started' });
    } catch (error) {
        console.error('Error starting break:', error);
        res.status(500).json({ message: 'Error starting break', error: error.message });
    }
};

exports.endBreak = async (req, res) => {
    try {
        const isAdmin = isUserAdmin(req.user);
        const user_id = (!isAdmin || !req.body.user_id) ? req.user.id : req.body.user_id;
        const date = getISTDate();
        const break_end_str = getISTDateTime();

        const [attendance] = await pool.execute(
            'SELECT id FROM attendance WHERE user_id = ? AND date = ?',
            [user_id || null, date]
        );

        if (attendance.length === 0) {
            return res.status(400).json({ message: 'No attendance record found.' });
        }

        const attnId = attendance[0].id;

        const [active] = await pool.execute(
            'SELECT * FROM attendance_breaks WHERE attendance_id = ? AND break_end IS NULL',
            [attnId || null]
        );

        if (active.length === 0) {
            return res.status(400).json({ message: 'No active break found.' });
        }

        const breakRecord = active[0];

        // Safely parse datetime string into epoch milliseconds (IST / +05:30)
        const parseISTtoEpoch = (str) => {
            if (!str) return 0;
            if (str instanceof Date) return str.getTime();
            const s = String(str).trim();
            const iso = s.includes('T') ? s : s.replace(' ', 'T') + '+05:30';
            const parsed = new Date(iso);
            return isNaN(parsed.getTime()) ? new Date(s).getTime() : parsed.getTime();
        };

        const startMs = parseISTtoEpoch(breakRecord.break_start);
        const endMs = parseISTtoEpoch(break_end_str);
        const durationSecondsTotal = Math.max(0, Math.floor((endMs - startMs) / 1000));

        const h = Math.floor(durationSecondsTotal / 3600);
        const m = Math.floor((durationSecondsTotal % 3600) / 60);
        const s = durationSecondsTotal % 60;
        const durationStr = `${h.toString().padStart(2, '0')}:${m.toString().padStart(2, '0')}:${s.toString().padStart(2, '0')}`;

        await pool.execute(
            'UPDATE attendance_breaks SET break_end = ?, break_duration = ? WHERE id = ?',
            [break_end_str, durationStr, breakRecord.id || null]
        );

        const [allBreaks] = await pool.execute(
            'SELECT break_duration FROM attendance_breaks WHERE attendance_id = ? AND break_end IS NOT NULL',
            [attnId || null]
        );

        let totalSeconds = 0;
        allBreaks.forEach(b => {
            if (b.break_duration && !b.break_duration.startsWith('-')) {
                const parts = b.break_duration.split(':').map(Number);
                if (parts.length === 3) {
                    totalSeconds += Math.max(0, parts[0]) * 3600 + Math.max(0, parts[1]) * 60 + Math.max(0, parts[2]);
                } else if (parts.length === 2) {
                    totalSeconds += Math.max(0, parts[0]) * 3600 + Math.max(0, parts[1]) * 60;
                }
            }
        });

        const safeSecs = Math.max(0, totalSeconds);
        const th = Math.floor(safeSecs / 3600);
        const tm = Math.floor((safeSecs % 3600) / 60);
        const ts = safeSecs % 60;
        const totalBreakStr = `${th.toString().padStart(2, '0')}:${tm.toString().padStart(2, '0')}:${ts.toString().padStart(2, '0')}`;

        await pool.execute(
            'UPDATE attendance SET total_break_time = ? WHERE id = ?',
            [totalBreakStr, attnId || null]
        );

        const io = req.app.get('socketio');
        const { emitRealtimeEvent } = require('../utils/notificationHelper');
        emitRealtimeEvent(io, 'attendance_updated', { user_id, date, action: 'break_end', duration: durationStr }, { user_id, role: 'admin' });

        res.json({ message: 'Break ended', duration: durationStr });
    } catch (error) {
        console.error('Error ending break:', error);
        res.status(500).json({ message: 'Error ending break', error: error.message });
    }
};

const processBiometricLogs = async (logs) => {
    if (!logs || logs.length === 0) return [];

    // Fetch all users to match biometric_id
    const users = await User.getAll();
    const userMap = {};
    users.forEach(u => {
        const fetchId = u.biometric_id || u.emp_id;
        if (fetchId) userMap[String(fetchId).trim()] = u;
    });

    // Group by user/id and date
    const grouped = {};
    logs.forEach(log => {
        const user = userMap[String(log.emp_id).trim()];
        const key = user ? `${user.id}_${log.date}` : `unknown_${log.emp_id}_${log.date}`;

        if (!grouped[key]) {
            grouped[key] = {
                user_id: user ? user.id : null,
                employee_name: user ? user.employee_name : `Unknown (${log.emp_id})`,
                emp_id: user ? user.emp_id : log.emp_id,
                biometric_id: user ? user.biometric_id : log.emp_id,
                shift: user ? user.shift : 'N/A',
                date: log.date,
                company_id: user ? user.company : null,
                punches: [],
                device_names: new Set()
            };
        }
        grouped[key].punches.push(log.time);
        if (log.device_name) grouped[key].device_names.add(log.device_name);
    });

    const processed = await Promise.all(Object.values(grouped).map(async group => {
        group.punches.sort();
        const punch_in = group.punches[0];
        const punch_out = group.punches.length > 1 ? group.punches[group.punches.length - 1] : null;

        // Check for rostered shift
        const roster = await ShiftRoster.getRoster(group.date, group.date);
        const rosterEntry = roster.find(r => String(r.user_id) === String(group.user_id));
        const activeShift = rosterEntry ? rosterEntry.shift_name : group.shift;

        const { start: shiftStart, end: shiftEnd } = await getShiftTimes(activeShift);
        const days = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
        const d = new Date(group.date);
        const dayName = days[d.getDay()];
        const dayNameLower = dayName.toLowerCase();

        let weekoff_date = null;
        let isWO = false;
        let skipCompanyRules = false;

        if (group.user_id) {
            const rules = await WeekOff.getByUserId(group.user_id);
            if (rules && rules.length > 0) {
                const isAlternative = rules.some(r => r.alternative_date && formatDate(r.alternative_date) === formatDate(group.date));
                if (isAlternative) {
                    skipCompanyRules = true;
                } else {
                    const matchingRule = rules.find(r => formatDate(r.weekoffdate) === formatDate(group.date));
                    if (matchingRule) {
                        isWO = true;
                        weekoff_date = matchingRule.weekoffdate;
                    }
                }
            }
        }

        if (!isWO && !skipCompanyRules && group.company_id) {
            const companyRules = await CompanyWeekOff.getByCompanyId(group.company_id);
            if (companyRules && companyRules.length > 0) {
                const matchingCompanyRule = companyRules.find(r => r.day_name.toLowerCase() === dayNameLower);
                if (matchingCompanyRule) {
                    isWO = true;
                    weekoff_date = matchingCompanyRule.day_name;
                }
            } else if (new Date(group.date).getDay() === 0) {
                isWO = true;
                weekoff_date = 'Sunday';
            }
        } else if (!isWO && !skipCompanyRules && !group.user_id) {
            if (new Date(group.date).getDay() === 0) {
                isWO = true;
                weekoff_date = 'Sunday';
            }
        }

        let total_hours = "00:00";
        let deduction = "0.0";
        let status = "Present";

        const recordDateStr = group.date;
        const todayStr = getISTDate();
        const { h: curH, m: curM } = getISTHoursAndMinutes();
        const currentTimeMins = curH * 60 + curM;

        let isDayComplete = false;
        if (recordDateStr < todayStr) {
            isDayComplete = true;
        } else if (recordDateStr === todayStr && shiftEnd) {
            const [sh, sm] = shiftEnd.split(':').map(Number);
            const shiftEndMins = sh * 60 + sm;
            if (currentTimeMins > shiftEndMins) {
                isDayComplete = true;
            }
        }

        if (punch_in) {
            let totalDeduction = 0;

            const lateDeduction = getPenaltyDeduction(punch_in, shiftStart, 'late_in');
            totalDeduction += lateDeduction;

            if (punch_out) {
                total_hours = calculateTotalHours(punch_in, punch_out);
                const earlyDeduction = getPenaltyDeduction(punch_out, shiftEnd, 'early_out');
                totalDeduction += earlyDeduction;
            } else if (isDayComplete) {
                // Punched in but no punch out — mark as Incomplete, not Absent
                status = isWO ? "Week Off" : "Incomplete";
                total_hours = "00:00";
                totalDeduction = 0.0;
            }

            deduction = totalDeduction.toFixed(1);
        } else {
            if (isWO) {
                status = "Week Off";
                total_hours = "00:00";
                deduction = "0.0";
            } else if (isDayComplete) {
                status = "Absent";
                total_hours = "00:00";
                deduction = "1.0";
            }
        }

        return {
            user_id: group.user_id,
            employee_name: group.employee_name,
            device_name: Array.from(group.device_names).join(', ') || null,
            emp_id: group.emp_id,
            biometric_id: group.biometric_id,
            shift: group.shift,
            date: group.date,
            punch_in,
            punch_out,
            total_hours,
            deduction,
            status,
            weekoff_date
        };
    }));

    return processed;
};

exports.getAttendance = async (req, res) => {
    try {
        const { startDate, endDate, userIds, page, limit, search, status, isEdited } = req.query;
        const userId = req.user.id;
        const isAdmin = isUserAdmin(req.user);

        let targetUserIds = null;
        if (!isAdmin) {
            // Non-admin can only see their own attendance or that of their direct reports
            const [reportees] = await pool.execute('SELECT id FROM users WHERE reporting_manager = ? OR FIND_IN_SET(?, reporting_manager) > 0', [userId, userId]);
            const teamIds = [String(userId), ...reportees.map(r => String(r.id))];
            if (userIds) {
                const requested = userIds.split(',').map(id => id.trim()).filter(Boolean);
                targetUserIds = requested.filter(id => teamIds.includes(id));
            } else {
                targetUserIds = teamIds;
            }
        } else if (userIds) {
            targetUserIds = userIds.split(',').map(id => id.trim()).filter(Boolean);
        }

        const effectiveRole = isAdmin ? 'admin' : 'employee';
        const attendanceData = await getAttendanceDataInternal(startDate, endDate, userId, effectiveRole, targetUserIds);

        // If pagination parameters (page or limit) are requested
        if (page !== undefined || limit !== undefined) {
            let filtered = attendanceData;

            // 1. Status / Edited filter
            if (isEdited === '1' || isEdited === 'true' || status === 'Edited') {
                filtered = filtered.filter(record => Number(record.is_edited) === 1 || record.is_edited === true);
            } else if (status && status !== 'All') {
                filtered = filtered.filter(record => record.status === status);
            }

            // 2. Search query filter
            if (search && search.trim()) {
                const q = search.toLowerCase().trim();
                filtered = filtered.filter(record => {
                    const empName = (record.employee_name || '').toLowerCase();
                    const empId = (record.emp_id || '').toLowerCase();
                    const dept = (record.department || '').toLowerCase();
                    const shift = (record.shift || '').toLowerCase();
                    const st = (record.status || '').toLowerCase();
                    const punchIn = (record.punch_in || '').toLowerCase();
                    const punchOut = (record.punch_out || '').toLowerCase();
                    return empName.includes(q) || empId.includes(q) || dept.includes(q) || shift.includes(q) || st.includes(q) || punchIn.includes(q) || punchOut.includes(q);
                });
            }

            const total = filtered.length;
            const editedCount = attendanceData.filter(record => Number(record.is_edited) === 1 || record.is_edited === true).length;
            const pageNum = Math.max(1, parseInt(page) || 1);
            const limitNum = Math.max(1, parseInt(limit) || 20);
            const startIndex = (pageNum - 1) * limitNum;
            const paginatedData = filtered.slice(startIndex, startIndex + limitNum);

            return res.status(200).json({
                data: paginatedData,
                pagination: {
                    total,
                    page: pageNum,
                    limit: limitNum,
                    totalPages: Math.ceil(total / limitNum) || 1
                },
                editedCount
            });
        }

        res.status(200).json(attendanceData);
    } catch (error) {
        console.error('Error in getAttendance:', error);
        res.status(500).json({ message: 'Error fetching attendance', error: error.message });
    }
};

exports.previewBiometricLogs = async (req, res) => {
    try {
        const { fromDate, toDate } = req.query;
        const logs = await fetchBiometricLogsInternal(fromDate, toDate);

        if (logs.length === 0) return res.json([]);

        const finalLogs = await processBiometricLogs(logs);

        // Store summarized logs for history
        if (finalLogs.length > 0) {
            await BiometricLog.createBulk(finalLogs);
        }

        res.json(finalLogs);
    } catch (error) {
        console.error('Biometric fetch error:', error);
        res.status(500).json({ message: 'Failed to fetch biometric logs', error: error.message });
    }
};

exports.updateAttendance = async (req, res) => {
    try {
        const { id } = req.params;
        const { user_id, date, punch_in, punch_out, status, actual_punch_in, actual_punch_out } = req.body;

        const [existing] = await pool.execute(
            'SELECT id, punch_in, punch_out, actual_punch_in, actual_punch_out FROM attendance WHERE id = ?',
            [id]
        );
        let resolvedActualIn = actual_punch_in || null;
        let resolvedActualOut = actual_punch_out || null;
        if (existing.length > 0) {
            if (!resolvedActualIn) resolvedActualIn = existing[0].actual_punch_in || existing[0].punch_in || punch_in || null;
            if (!resolvedActualOut) resolvedActualOut = existing[0].actual_punch_out || existing[0].punch_out || punch_out || null;
        } else {
            if (!resolvedActualIn) resolvedActualIn = punch_in || null;
            if (!resolvedActualOut) resolvedActualOut = punch_out || null;
        }

        const [users] = await pool.execute('SELECT shift, biometric_id, emp_id FROM users WHERE id = ?', [user_id || null]);
        if (users.length === 0) return res.status(404).json({ message: 'User not found' });

        // Check Shift Roster for override
        const [roster] = await pool.execute(
            `SELECT s.name as shift_name FROM shift_roster sr 
             JOIN shifts s ON sr.shift_id = s.id 
             WHERE sr.user_id = ? AND sr.roster_date = ?`,
            [user_id || null, date]
        );
        const activeShift = roster.length > 0 ? roster[0].shift_name : users[0].shift;

        const { start: shiftStart, end: shiftEnd } = await getShiftTimes(activeShift);

        let late_punch_in = "00:00";
        let late_punch_out = "00:00";
        let early_punch_out = "00:00";
        let total_hours = "00:00";

        if (shiftStart && shiftEnd) {
            if (punch_in) late_punch_in = calculateTimeDiff(punch_in, shiftStart, 'late_in');
            if (punch_out) {
                late_punch_out = calculateTimeDiff(punch_out, shiftEnd, 'late_out');
                early_punch_out = calculateTimeDiff(punch_out, shiftEnd, 'early_out');
            }
        }

        if (punch_in && punch_out) total_hours = calculateTotalHours(punch_in, punch_out);

        const userBioId = users[0].biometric_id || users[0].emp_id || null;

        const updated = await Attendance.update(id, {
            date,
            punch_in: punch_in || null,
            punch_out: punch_out || null,
            actual_punch_in: resolvedActualIn,
            actual_punch_out: resolvedActualOut,
            late_punch_in,
            late_punch_out,
            early_punch_out,
            total_hours,
            status: status || 'Present',
            biometric_id: userBioId,
            is_edited: 1
        });

        if (!updated) return res.status(404).json({ message: 'Attendance record not found' });

        res.status(200).json({ message: 'Attendance updated successfully' });
    } catch (error) {
        console.error('Error updating attendance:', error);
        res.status(500).json({ message: 'Error updating attendance', error: error.message });
    }
};

exports.deleteAttendance = async (req, res) => {
    try {
        const { id } = req.params;
        const deleted = await Attendance.delete(id);
        if (!deleted) return res.status(404).json({ message: 'Attendance record not found' });
        res.status(200).json({ message: 'Attendance deleted successfully' });
    } catch (error) {
        console.error('Error deleting attendance:', error);
        res.status(500).json({ message: 'Error deleting attendance', error: error.message });
    }
};

const syncBiometricAttendanceInternal = async (fromDate, toDate, io = null) => {
    const fDate = fromDate || getISTDate();
    const tDate = toDate || getISTDate();
    clearBiometricCache();
    const logs = await fetchBiometricLogsInternal(fDate, tDate, true);

    if (!logs || logs.length === 0) {
        return { message: 'No logs found to sync', count: 0, savedCount: 0, skippedCount: 0 };
    }

    // Fetch roster for the range
    const roster = await ShiftRoster.getRoster(fDate, tDate);
    const rosterMap = {};
    roster.forEach(r => {
        const dateStr = formatDate(r.roster_date);
        rosterMap[`${r.user_id}_${dateStr}`] = r;
    });

    // Store summarized logs for history
    const summarizedLogs = await processBiometricLogs(logs);
    if (summarizedLogs.length > 0) {
        await BiometricLog.createBulk(summarizedLogs);
    }

    const users = await User.getAll();
    const userMap = {};
    const userByIdMap = {};
    users.forEach(u => {
        userByIdMap[u.id] = u;
        if (u.biometric_id) userMap[String(u.biometric_id).trim()] = u;
        if (u.emp_id) userMap[String(u.emp_id).trim()] = u;
    });

    // Group matched logs
    const matchedGroups = {};
    logs.forEach(log => {
        const user = userMap[String(log.emp_id).trim()];
        if (!user) return;

        const dateStr = normalizeDate(log.date);
        const key = `${user.id}_${dateStr}`;

        if (!matchedGroups[key]) {
            matchedGroups[key] = {
                user_id: user.id,
                date: dateStr,
                punches: [],
                shift: user.shift
            };
        }
        matchedGroups[key].punches.push(log.time);
    });

    let savedCount = 0;
    let skippedCount = 0;

    for (const key of Object.keys(matchedGroups)) {
        const group = matchedGroups[key];
        const { user_id, date, punches, shift } = group;

        // Check if already exists in DB
        const [existing] = await pool.execute(
            'SELECT * FROM attendance WHERE user_id = ? AND date = ?',
            [user_id, date]
        );

        if (existing.length > 0) {
            const attn = existing[0];

            // If record was manually modified by an Admin, preserve the manual edit and do not overwrite
            if (Number(attn.is_edited) === 1 || attn.is_edited === true) {
                skippedCount++;
                continue;
            }

            const allPunches = [...punches];
            if (Number(attn.is_web_punch) === 1 || attn.is_web_punch === true) {
                if (attn.punch_in && attn.punch_in !== '00:00') allPunches.push(attn.punch_in);
                if (attn.punch_out && attn.punch_out !== '00:00') allPunches.push(attn.punch_out);
            }

            const uniquePunches = [...new Set(allPunches.filter(p => p && p !== '--:--'))].sort();
            const newPunchIn = uniquePunches.length > 0 ? uniquePunches[0] : attn.punch_in;
            const newPunchOut = uniquePunches.length > 1 ? uniquePunches[uniquePunches.length - 1] : null;

            if (newPunchIn !== attn.punch_in || newPunchOut !== attn.punch_out) {
                const rosterEntry = rosterMap[`${user_id}_${date}`];
                const activeShift = rosterEntry ? rosterEntry.shift_name : shift;
                const { start: shiftStart, end: shiftEnd } = await getShiftTimes(activeShift);
                let late_punch_in = "00:00";
                let late_punch_out = "00:00";
                let early_punch_out = "00:00";
                let total_hours = "00:00";

                if (shiftStart && shiftEnd) {
                    if (newPunchIn) late_punch_in = calculateTimeDiff(newPunchIn, shiftStart, 'late_in');
                    if (newPunchOut) {
                        late_punch_out = calculateTimeDiff(newPunchOut, shiftEnd, 'late_out');
                        early_punch_out = calculateTimeDiff(newPunchOut, shiftEnd, 'early_out');
                    }
                }
                if (newPunchIn && newPunchOut) total_hours = calculateTotalHours(newPunchIn, newPunchOut);

                const syncStatus = (newPunchIn && !newPunchOut) ? 'Incomplete' : 'Present';

                await Attendance.update(attn.id, {
                    ...attn,
                    punch_in: newPunchIn,
                    punch_out: newPunchOut,
                    late_punch_in,
                    late_punch_out,
                    early_punch_out,
                    total_hours,
                    status: syncStatus
                });

                savedCount++;
            } else {
                skippedCount++;
            }
            continue;
        }

        punches.sort();
        const punch_in = punches[0];
        const punch_out = punches.length > 1 ? punches[punches.length - 1] : null;

        const rosterEntry = rosterMap[`${user_id}_${date}`];
        const activeShift = rosterEntry ? rosterEntry.shift_name : shift;
        const { start: shiftStart, end: shiftEnd } = await getShiftTimes(activeShift);

        let late_punch_in = "00:00";
        let late_punch_out = "00:00";
        let early_punch_out = "00:00";
        let total_hours = "00:00";

        if (shiftStart && shiftEnd) {
            if (punch_in) late_punch_in = calculateTimeDiff(punch_in, shiftStart, 'late_in');
            if (punch_out) {
                late_punch_out = calculateTimeDiff(punch_out, shiftEnd, 'late_out');
                early_punch_out = calculateTimeDiff(punch_out, shiftEnd, 'early_out');
            }
        }
        if (punch_in && punch_out) total_hours = calculateTotalHours(punch_in, punch_out);

        const userBioId = userByIdMap[user_id] ? (userByIdMap[user_id].biometric_id || userByIdMap[user_id].emp_id) : null;

        // If only punch_in exists (no punch_out), store as Incomplete
        const syncStatus = (punch_in && !punch_out) ? 'Incomplete' : 'Present';

        await Attendance.create({
            user_id,
            date,
            punch_in,
            punch_out,
            late_punch_in,
            late_punch_out,
            early_punch_out,
            total_hours,
            status: syncStatus,
            biometric_id: userBioId
        });
        savedCount++;
    }

    if (savedCount > 0 && io) {
        const { emitRealtimeEvent } = require('../utils/notificationHelper');
        emitRealtimeEvent(io, 'attendance_updated', {
            action: 'biometric_sync',
            fromDate: fDate,
            toDate: tDate,
            savedCount
        }, { role: 'admin' });
    }

    return {
        message: `Sync completed: Saved ${savedCount} records, skipped ${skippedCount} existing.`,
        savedCount,
        skippedCount
    };
};

exports.syncBiometricLogs = async (req, res) => {
    try {
        const { fromDate, toDate } = req.body;
        const io = req.app.get('socketio');
        const result = await syncBiometricAttendanceInternal(fromDate, toDate, io);
        res.json(result);
    } catch (error) {
        console.error('Sync error:', error);
        res.status(500).json({ message: 'Sync failed', error: error.message });
    }
};
exports.generateAttendanceReport = async (req, res) => {
    try {
        const { startDate, endDate, reportType, branches, shifts, empTypes, workModes, format } = req.query;
        const userRole = req.user.role;
        const userId = req.user.id;

        const companyId = req.user.company_id || req.user.company;
        let permissionLimit = 0.2; // default 2 hours
        let clLimit = 1; // default 1 day cl
        if (companyId) {
            try {
                const policy = await CompanyPolicy.getByCompanyId(companyId);
                if (policy) {
                    if (policy.permission_limit) permissionLimit = parseFloat(policy.permission_limit);
                    if (policy.cl_limit) clLimit = parseFloat(policy.cl_limit);
                }
            } catch (err) {
                console.error("Error fetching company policy:", err);
            }
        }

        let attendanceData = await getAttendanceDataInternal(startDate, endDate, userId, userRole);

        // Apply filters
        if (branches && branches !== '[]') {
            const branchIds = JSON.parse(branches);
            attendanceData = attendanceData.filter(a =>
                branchIds.includes(`branch-${a.branch_id}`) ||
                branchIds.includes(String(a.department_id))
            );
        }
        if (shifts && shifts !== '[]') {
            const shiftIds = JSON.parse(shifts);
            attendanceData = attendanceData.filter(a =>
                shiftIds.includes(String(a.shift_id))
            );
        }
        if (empTypes && empTypes !== '[]') {
            const typeIds = JSON.parse(empTypes);
            attendanceData = attendanceData.filter(a =>
                typeIds.some(t => t.toLowerCase() === (a.employment_type || '').toLowerCase())
            );
        }
        if (workModes && workModes !== '[]') {
            const modeIds = JSON.parse(workModes);
            attendanceData = attendanceData.filter(a =>
                modeIds.some(m => m.toLowerCase() === (a.work_mode || '').toLowerCase())
            );
        }
        // ... more filter logic can be added here if needed, but getAttendanceDataInternal handles most ...

        // Filter based on report type
        let filteredData = attendanceData;
        let title = "Attendance Report";

        if (reportType === 'absent-report') {
            filteredData = attendanceData.filter(a => a.status === 'Absent');
            title = "Absent Report";
        } else if (reportType === 'present-report') {
            filteredData = attendanceData.filter(a => a.status === 'Present');
            title = "Present Report";
        } else if (reportType === 'late-report') {
            filteredData = attendanceData.filter(a => a.late_punch_in && a.late_punch_in !== '00:00' && a.late_punch_in !== '00:00:00');
            title = "Late Coming Report";
        } else if (reportType === 'early-leaving') {
            filteredData = attendanceData.filter(a => a.early_punch_out && a.early_punch_out !== '00:00' && a.early_punch_out !== '00:00:00');
            title = "Early Leaving Report";
        } else if (reportType === 'half-day') {
            filteredData = attendanceData.filter(a => a.working_day_value === 0.5);
            title = "Half Day Report";
        } else if (reportType === 'overtime') {
            filteredData = attendanceData.filter(a => a.late_punch_out && a.late_punch_out !== '00:00' && a.late_punch_out !== '00:00:00');
            title = "Overtime Report";
        } else if (reportType === 'leave-report') {
            filteredData = attendanceData.filter(a => a.status === 'On Leave' || a.status === 'Permission');
            title = "Leave & Permission Report";
        } else if (reportType === 'muster-roll') {
            title = "Muster Roll Report";
        }

        if (!filteredData || filteredData.length === 0) {
            return res.status(404).json({ message: 'No attendance records found for the selected criteria.' });
        }

        if (format === 'pdf') {
            // PDF Logic using Puppeteer
            const browser = await puppeteer.launch({ headless: 'new', args: ['--no-sandbox'] });
            const page = await browser.newPage();

            let htmlContent = `
            <html>
            <head>
                <style>
                    body { font-family: 'Segoe UI', Tahoma, Geneva, Verdana, sans-serif; padding: 10px; color: #333; }
                    .header { text-align: center; margin-bottom: 20px; border-bottom: 2px solid #41398B; padding-bottom: 10px; }
                    .header h1 { color: #41398B; margin: 0; font-size: 22px; }
                    .header p { color: #666; margin: 5px 0 0; font-size: 13px; }
                    .report-info { display: flex; justify-content: space-between; margin-bottom: 15px; font-size: 11px; font-weight: 600; color: #4B5563; }
                    table { width: 100%; border-collapse: collapse; margin-top: 10px; font-size: 10px; }
                    th { background-color: #41398B !important; color: white !important; padding: 8px 4px; text-align: left; font-weight: 600; text-transform: uppercase; border: 1px solid #ddd; }
                    td { padding: 6px 4px; border: 1px solid #eee; text-align: left; }
                    tr:nth-child(even) { background-color: #F9FAFB; }
                    .status-present { color: #059669; font-weight: bold; }
                    .status-absent { color: #DC2626; font-weight: bold; }
                    .status-leave { color: #D97706; font-weight: bold; }
                    .status-other { color: #2563EB; }
                    .footer { margin-top: 20px; text-align: right; font-size: 9px; color: #9CA3AF; }
                </style>
            </head>
            <body>
                <div class="header">
                    <h1>${title}</h1>
                    <p>Report generated on: ${getISTDate()} ${getISTTime()}</p>
                </div>
                <div class="report-info">
                    <span>Date Range: ${startDate} to ${endDate}</span>
                    <span>Total Records: ${reportType === 'muster-roll' ? Object.keys(filteredData).length : filteredData.length}</span>
                </div>
                <table>
            `;

            if (reportType === 'muster-roll') {
                const dates = [];
                const dateHeaders = [];
                let curr = new Date(startDate);
                const end = new Date(endDate);
                while (curr <= end) {
                    dates.push(formatDate(curr));
                    dateHeaders.push(String(curr.getDate()).padStart(2, '0'));
                    curr.setDate(curr.getDate() + 1);
                }

                htmlContent += `<thead><tr><th>Employee</th><th>ID</th><th>Branch</th><th>Dept</th>`;
                dateHeaders.forEach(d => {
                    htmlContent += `<th style="text-align: center; font-size: 8px;">${d}</th>`;
                });
                htmlContent += `<th style="font-size: 8px;">Days</th><th style="font-size: 8px;">P</th><th style="font-size: 8px;">A</th><th style="font-size: 8px;">HD</th><th style="font-size: 8px;">WO</th><th style="font-size: 8px;">H</th><th style="font-size: 8px;">L</th><th style="font-size: 8px;">Work</th><th style="font-size: 8px;">OT</th><th style="font-size: 8px;">Ded</th></tr></thead><tbody>`;

                const empGroups = {};
                attendanceData.forEach(a => {
                    if (!empGroups[a.user_id]) {
                        empGroups[a.user_id] = { id: a.user_id, emp_id: a.emp_id, name: a.employee_name, dept: a.department, branch: a.branch, desig: a.designation, records: {} };
                    }
                    empGroups[a.user_id].records[formatDate(a.date)] = a;
                });

                Object.values(empGroups).forEach(emp => {
                    let pCount = 0, aCount = 0, lCount = 0, hCount = 0, woCount = 0, hdCount = 0;
                    let totalWorkSec = 0, totalOTSec = 0;
                    let totalDeduction = 0;
                    let totalPermDeduction = 0;

                    htmlContent += `<tr><td style="font-weight: 600;">${emp.name}</td><td>${emp.emp_id}</td><td>${emp.branch || '-'}</td><td>${emp.dept || '-'}</td>`;

                    dates.forEach(d => {
                        const record = emp.records[d];
                        const status = record?.status || 'N/A';
                        let code = '-';
                        let statusClass = 'status-other';

                        if (status === 'Present') {
                            code = record?.working_day_value !== undefined ? String(record.working_day_value) : '1.0';
                            statusClass = 'status-present';
                            if (code === '0.5') {
                                hdCount++;
                                totalDeduction += 0.5;
                            } else {
                                pCount++;
                                if (record?.working_day_value !== undefined && record.working_day_value < 1.0) {
                                    const penalty = 1.0 - record.working_day_value;
                                    totalDeduction += penalty;
                                    totalPermDeduction += penalty;
                                }
                            }
                        }
                        else if (status === 'Absent') { code = 'A'; statusClass = 'status-absent'; aCount++; totalDeduction += 1.0; }
                        else if (status === 'On Leave' || status === 'Permission') { code = 'CL'; statusClass = 'status-leave'; lCount++; }
                        else if (status === 'Week Off') { code = 'W'; statusClass = 'status-other'; woCount++; }
                        else if (status === 'Holiday') { code = 'H'; statusClass = 'status-other'; hCount++; }
                        else if (status === 'Half Day' || (record && record.working_day_value === 0.5)) {
                            code = '0.5'; statusClass = 'status-other'; hdCount++; totalDeduction += 0.5;
                        }

                        if (record) {
                            if (record.total_hours && record.total_hours !== '00:00:00') {
                                const [h, m, s] = record.total_hours.split(':').map(Number);
                                totalWorkSec += (h * 3600) + (m * 60) + (s || 0);
                            }
                            if (record.late_punch_out && record.late_punch_out !== '00:00:00') {
                                const [h, m, s] = record.late_punch_out.split(':').map(Number);
                                totalOTSec += (h * 3600) + (m * 60) + (s || 0);
                            }
                        }

                        htmlContent += `<td class="${statusClass}" style="text-align: center; font-size: 7px; padding: 4px 2px; line-height: 1.1;">${code}</td>`;
                    });

                    const fmt = (s) => `${String(Math.floor(s / 3600)).padStart(2, '0')}:${String(Math.floor((s % 3600) / 60)).padStart(2, '0')}`;

                    const waivedPermission = Math.min(totalPermDeduction, permissionLimit);
                    const excessLeaves = Math.max(0, lCount - clLimit);
                    totalDeduction = Math.max(0, totalDeduction - waivedPermission) + excessLeaves;

                    htmlContent += `
                        <td style="text-align: center; font-size: 8px;">${dates.length}</td>
                        <td style="text-align: center; font-size: 8px; font-weight: bold;">${pCount}</td>
                        <td style="text-align: center; font-size: 8px; font-weight: bold; color: #DC2626;">${aCount}</td>
                        <td style="text-align: center; font-size: 8px;">${hdCount}</td>
                        <td style="text-align: center; font-size: 8px;">${woCount}</td>
                        <td style="text-align: center; font-size: 8px;">${hCount}</td>
                        <td style="text-align: center; font-size: 8px;">${lCount}</td>
                        <td style="text-align: center; font-size: 8px; color: #059669;">${fmt(totalWorkSec)}</td>
                        <td style="text-align: center; font-size: 8px; color: #2563EB;">${fmt(totalOTSec)}</td>
                        <td style="text-align: center; font-size: 8px; color: #DC2626; font-weight: bold;">${totalDeduction > 0 ? totalDeduction.toFixed(2) : 0}</td>
                        </tr>
                    `;
                });
            } else {
                let headers = ['Date', 'Emp ID', 'Name', 'In Time', 'Out Time', 'Status'];
                if (reportType === 'late-report') headers = ['Date', 'Emp ID', 'Name', 'Late (Mins)', 'Dept', 'In Time'];

                htmlContent += `<thead><tr>`;
                headers.forEach(h => htmlContent += `<th>${h}</th>`);
                htmlContent += `</tr></thead><tbody>`;

                filteredData.sort((a, b) => new Date(b.date) - new Date(a.date));
                filteredData.forEach(a => {
                    let statusClass = 'status-other';
                    if (a.status === 'Present') statusClass = 'status-present';
                    else if (a.status === 'Absent') statusClass = 'status-absent';
                    else if (a.status === 'On Leave') statusClass = 'status-leave';

                    if (reportType === 'late-report') {
                        let lateMins = 0;
                        if (a.late_punch_in && a.late_punch_in !== '00:00') {
                            const [h, m] = String(a.late_punch_in).split(':').map(Number);
                            lateMins = (h * 60) + m;
                        }
                        htmlContent += `
                            <tr>
                                <td>${a.date}</td>
                                <td>${a.emp_id}</td>
                                <td style="font-weight: 500;">${a.employee_name}</td>
                                <td style="font-weight: bold; color: #DC2626;">${lateMins}</td>
                                <td>${a.department}</td>
                                <td>${a.punch_in || '--:--'}</td>
                            </tr>
                        `;
                    } else {
                        htmlContent += `
                            <tr>
                                <td>${a.date}</td>
                                <td>${a.emp_id}</td>
                                <td style="font-weight: 500;">${a.employee_name}</td>
                                <td>${a.punch_in || '--:--'}</td>
                                <td>${a.punch_out || '--:--'}</td>
                                <td class="${statusClass}">${a.status}</td>
                            </tr>
                        `;
                    }
                });
            }

            htmlContent += `</tbody></table><div class="footer">Confidential HR Document - HRM Portal v2.0</div></body></html>`;

            await page.setContent(htmlContent, { waitUntil: 'networkidle0' });
            const pdfBuffer = await page.pdf({
                format: 'A4',
                landscape: reportType === 'muster-roll',
                printBackground: true,
                margin: { top: '10mm', right: '5mm', bottom: '10mm', left: '5mm' }
            });

            await browser.close();

            res.setHeader('Content-Type', 'application/pdf');
            res.setHeader('Content-Disposition', `attachment; filename="${reportType}_${startDate}.pdf"`);
            return res.send(pdfBuffer);
        }

        const workbook = new ExcelJS.Workbook();
        const worksheet = workbook.addWorksheet(title);

        // Formatting Helpers
        const formatExcelDate = (dateStr) => {
            if (!dateStr) return '';
            const d = new Date(dateStr);
            const months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
            return `${String(d.getDate()).padStart(2, '0')}-${months[d.getMonth()]}-${d.getFullYear()}`;
        };

        const formatExcelTime = (timeStr) => {
            if (!timeStr || timeStr === '00:00:00' || timeStr === '--:--') return '';
            const [h, m] = timeStr.split(':').map(Number);
            const ampm = h >= 12 ? 'PM' : 'AM';
            const hh = h % 12 || 12;
            return `${String(hh).padStart(2, '0')}:${String(m).padStart(2, '0')} ${ampm}`;
        };

        const getDayName = (dateStr) => {
            return new Intl.DateTimeFormat('en-US', { weekday: 'long' }).format(new Date(dateStr));
        };

        const getStatusCode = (status) => {
            if (status === 'Present') return 'P';
            if (status === 'Absent') return 'A';
            if (status === 'On Leave') return 'L';
            if (status === 'Week Off') return 'WO';
            if (status === 'Holiday') return 'H';
            return status;
        };

        // Metadata Header
        worksheet.addRow(['Report Generated:', title]);
        worksheet.addRow(['Date Range:', `${formatExcelDate(startDate)} to ${formatExcelDate(endDate)}`]);
        worksheet.addRow(['Generated By:', req.user.employee_name || req.user.name || 'admin']);
        worksheet.addRow(['Generated At:', new Intl.DateTimeFormat('en-GB', {
            day: '2-digit', month: 'short', year: 'numeric',
            hour: '2-digit', minute: '2-digit', hour12: true
        }).format(new Date()).replace(',', '')]);
        worksheet.addRow([]); // Blank row

        // Styling Constants
        const headerBgColor = '4CAF50'; // Green theme from screenshot
        const headerTextColor = 'FFFFFF';
        const borderColor = 'D1D5DB';

        if (reportType === 'muster-roll') {
            const dates = [];
            const dateHeaders = [];
            let curr = new Date(startDate);
            const end = new Date(endDate);
            while (curr <= end) {
                dates.push(formatDate(curr));
                dateHeaders.push(String(curr.getDate()).padStart(2, '0') + '-' + curr.toLocaleString('en-US', { month: 'short' }));
                curr.setDate(curr.getDate() + 1);
            }

            const headerRowContent = [
                'Employee Name', 'Employee ID', 'Branch', 'Department', 'Designation',
                ...dateHeaders,
                'Total Days', 'Present', 'Absent', 'Half Day', 'Week Off', 'Non-Payable Week Off', 'Holiday', 'Leaves', 'Work Hrs', 'OT Hrs', 'Deduction'
            ];
            const headerRow = worksheet.addRow(headerRowContent);

            headerRow.eachCell((cell) => {
                cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: headerBgColor } };
                cell.font = { bold: true, color: { argb: headerTextColor }, size: 10 };
                cell.alignment = { vertical: 'middle', horizontal: 'center' };
                cell.border = { top: { style: 'thin' }, left: { style: 'thin' }, bottom: { style: 'thin' }, right: { style: 'thin' } };
            });

            const empGroups = {};
            attendanceData.forEach(a => {
                if (!empGroups[a.user_id]) {
                    empGroups[a.user_id] = {
                        id: a.user_id,
                        emp_id: a.emp_id,
                        name: a.employee_name,
                        dept: a.department,
                        branch: a.branch || '-',
                        designation: a.designation || '-',
                        records: {}
                    };
                }
                empGroups[a.user_id].records[formatDate(a.date)] = a;
            });

            Object.values(empGroups).forEach(emp => {
                let present = 0, absent = 0, leaves = 0, halfDays = 0, weekOffs = 0, holidays = 0;
                let totalWorkSeconds = 0;
                let totalOTSeconds = 0;
                let totalDeduction = 0;
                let totalPermDeduction = 0;

                const rowData = [emp.name, emp.emp_id, emp.branch, emp.dept, emp.designation];

                dates.forEach(d => {
                    const record = emp.records[d];
                    const status = record?.status || 'N/A';
                    let code = '-';

                    if (status === 'Present') {
                        code = record?.working_day_value !== undefined ? String(record.working_day_value) : '1.0';
                        if (code === '0.5') {
                            halfDays++;
                            totalDeduction += 0.5;
                        } else {
                            present++;
                            if (record?.working_day_value !== undefined && record.working_day_value < 1.0) {
                                const penalty = 1.0 - record.working_day_value;
                                totalDeduction += penalty;
                                totalPermDeduction += penalty;
                            }
                        }
                    } else if (status === 'Absent') {
                        code = 'A';
                        absent++;
                        totalDeduction += 1.0;
                    } else if (status === 'On Leave' || status === 'Permission') {
                        code = 'CL';
                        leaves++;
                    } else if (status === 'Week Off') {
                        code = 'W';
                        weekOffs++;
                    } else if (status === 'Holiday') {
                        code = 'H';
                        holidays++;
                    } else if (status === 'Half Day' || (record && record.working_day_value === 0.5)) {
                        code = '0.5';
                        halfDays++;
                        totalDeduction += 0.5;
                    }

                    // Accumulate totals
                    if (record) {
                        if (record.total_hours && record.total_hours !== '00:00:00') {
                            const [h, m, s] = record.total_hours.split(':').map(Number);
                            totalWorkSeconds += (h * 3600) + (m * 60) + (s || 0);
                        }
                        if (record.late_punch_out && record.late_punch_out !== '00:00:00') {
                            const [h, m, s] = record.late_punch_out.split(':').map(Number);
                            totalOTSeconds += (h * 3600) + (m * 60) + (s || 0);
                        }
                    }

                    rowData.push(code);
                });

                const formatDuration = (totalSeconds) => {
                    const h = Math.floor(totalSeconds / 3600);
                    const m = Math.floor((totalSeconds % 3600) / 60);
                    return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
                };

                const waivedPermission = Math.min(totalPermDeduction, permissionLimit);
                const excessLeaves = Math.max(0, leaves - clLimit);
                totalDeduction = Math.max(0, totalDeduction - waivedPermission) + excessLeaves;

                rowData.push(
                    dates.length, // Total Days
                    present,
                    absent,
                    halfDays,
                    weekOffs,
                    0, // Non-Payable Week Off (placeholder as not explicitly tracked yet)
                    holidays,
                    leaves,
                    formatDuration(totalWorkSeconds),
                    formatDuration(totalOTSeconds),
                    totalDeduction > 0 ? parseFloat(totalDeduction.toFixed(2)) : 0
                );

                const row = worksheet.addRow(rowData);
                row.eachCell((cell, colNumber) => {
                    cell.alignment = { vertical: 'middle', horizontal: colNumber <= 5 ? 'left' : 'center' };
                    cell.font = { size: 9 };
                    cell.border = {
                        top: { style: 'thin', color: { argb: borderColor } },
                        left: { style: 'thin', color: { argb: borderColor } },
                        bottom: { style: 'thin', color: { argb: borderColor } },
                        right: { style: 'thin', color: { argb: borderColor } }
                    };

                    // Conditional colors based on status code
                    const val = String(cell.value || '');
                    if (colNumber > 5 && colNumber <= 5 + dates.length) {
                        const numVal = parseFloat(val);
                        if (!isNaN(numVal)) {
                            cell.font = { color: { argb: 'FFFFFF' }, size: 9, bold: true };
                            if (numVal === 0.5) {
                                cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'F59E0B' } }; // Orange
                            } else if (numVal < 1) {
                                cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: '1976D2' } }; // Blue for deductions
                            } else {
                                cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: '2E7D32' } }; // Dark Green
                            }
                        } else if (val === 'A') {
                            cell.font = { color: { argb: 'DC2626' }, size: 9, bold: true };
                            cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFFFFF' } }; // White
                        } else if (val === 'W' || val === 'H') {
                            cell.font = { color: { argb: '000000' }, size: 9, bold: true };
                            cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFFF00' } }; // Yellow
                        } else if (val === 'CL') {
                            cell.font = { color: { argb: 'DC2626' }, size: 9, bold: true };
                            cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFC0CB' } }; // Pink
                        }
                    }
                });
            });

        } else {
            // Tabular View logic
            let headers;
            if (reportType === 'late-report') {
                headers = ['Employee Name', 'Employee ID', 'Date', 'Late Duration (Mins)', 'Department', 'In Time', 'Out Time'];
            } else {
                headers = ['Employee Name', 'Employee ID', 'Date', 'Day', 'Status', 'Shift', 'Department', 'Branch', 'In Time', 'Out Time'];
            }
            const headerRow = worksheet.addRow(headers);

            headerRow.eachCell((cell) => {
                cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: headerBgColor } };
                cell.font = { bold: true, color: { argb: headerTextColor }, size: 11 };
                cell.alignment = { vertical: 'middle', horizontal: 'left' };
                cell.border = { top: { style: 'thin' }, left: { style: 'thin' }, bottom: { style: 'thin' }, right: { style: 'thin' } };
            });

            filteredData.sort((a, b) => {
                if (a.employee_name !== b.employee_name) return a.employee_name.localeCompare(b.employee_name);
                return new Date(a.date) - new Date(b.date);
            });

            filteredData.forEach((a) => {
                let rowData;
                if (reportType === 'late-report') {
                    // Calculate late duration in minutes
                    let lateMins = 0;
                    if (a.late_punch_in && a.late_punch_in !== '00:00') {
                        const [h, m, s] = String(a.late_punch_in).split(':').map(Number);
                        lateMins = (h * 60) + m;
                    }
                    rowData = [
                        a.employee_name,
                        a.emp_id,
                        formatExcelDate(a.date),
                        lateMins,
                        a.department,
                        formatExcelTime(a.punch_in),
                        formatExcelTime(a.punch_out)
                    ];
                } else {
                    rowData = [
                        a.employee_name,
                        a.emp_id,
                        formatExcelDate(a.date),
                        getDayName(a.date),
                        getStatusCode(a.status),
                        a.shift || '-',
                        a.department,
                        a.branch || '-',
                        formatExcelTime(a.punch_in),
                        formatExcelTime(a.punch_out)
                    ];
                }

                const row = worksheet.addRow(rowData);
                row.eachCell((cell) => {
                    cell.alignment = { vertical: 'middle', horizontal: 'left' };
                    cell.font = { size: 10 };
                });
            });

            // Set column widths for better readability
            if (reportType === 'late-report') {
                worksheet.columns = [
                    { width: 25 }, // Name
                    { width: 15 }, // ID
                    { width: 15 }, // Date
                    { width: 15 }, // Late Duration
                    { width: 25 }, // Dept
                    { width: 12 }, // In Time
                    { width: 12 }  // Out Time
                ];
            } else {
                worksheet.columns = [
                    { width: 25 }, // Name
                    { width: 15 }, // ID
                    { width: 15 }, // Date
                    { width: 12 }, // Day
                    { width: 8 },  // Status
                    { width: 15 }, // Shift
                    { width: 25 }, // Dept
                    { width: 20 }, // Branch
                    { width: 12 }, // In Time
                    { width: 12 }  // Out Time
                ];
            }
        }

        res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
        res.setHeader('Content-Disposition', `attachment; filename="${reportType}_${startDate}_to_${endDate}.xlsx"`);

        await workbook.xlsx.write(res);
        res.end();

    } catch (error) {
        console.error('Error generating report:', error);
        res.status(500).json({ message: 'Error generating report', error: error.message });
    }
};

module.exports = {
    ...exports,
    getAttendanceDataInternal,
    enrichAttendanceRecord,
    isWeekOff,
    formatDate,
    getShiftTimes,
    fetchBiometricLogsInternal,
    syncBiometricAttendanceInternal,
    getISTDate
};
