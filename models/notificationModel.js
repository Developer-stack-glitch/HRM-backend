const { pool } = require('../Config/dbConfig');

const Notification = {
    create: async (data) => {
        const { user_id, role, type, title, message, extra_data } = data;
        const [result] = await pool.execute(
            'INSERT INTO notifications (user_id, role, type, title, message, data) VALUES (?, ?, ?, ?, ?, ?)',
            [user_id || null, role || null, type, title, message, extra_data ? JSON.stringify(extra_data) : null]
        );
        return result.insertId;
    },

    getUserNotifications: async (userId, role) => {
        const roleNorm = String(role || 'employee').toLowerCase().trim();
        const [rows] = await pool.execute(
            `SELECT * FROM notifications 
             WHERE user_id = ? OR LOWER(TRIM(role)) = ? OR (LOWER(TRIM(role)) = 'admin' AND ? IN ('admin', 'superadmin', 'hr executive'))
             ORDER BY created_at DESC LIMIT 50`,
            [userId, roleNorm, roleNorm]
        );
        return rows;
    },

    markAsRead: async (id, userId = null, role = null) => {
        if (userId !== null && role !== null) {
            const roleNorm = String(role || 'employee').toLowerCase().trim();
            const [result] = await pool.execute(
                `UPDATE notifications SET is_read = TRUE 
                 WHERE id = ? AND (user_id = ? OR LOWER(TRIM(role)) = ? OR (LOWER(TRIM(role)) = 'admin' AND ? IN ('admin', 'superadmin', 'hr executive')))`,
                [id, userId, roleNorm, roleNorm]
            );
            return result.affectedRows;
        }
        const [result] = await pool.execute(
            'UPDATE notifications SET is_read = TRUE WHERE id = ?',
            [id]
        );
        return result.affectedRows;
    },

    markAllAsRead: async (userId, role) => {
        const roleNorm = String(role || 'employee').toLowerCase().trim();
        const [result] = await pool.execute(
            `UPDATE notifications SET is_read = TRUE 
             WHERE user_id = ? OR LOWER(TRIM(role)) = ? OR (LOWER(TRIM(role)) = 'admin' AND ? IN ('admin', 'superadmin', 'hr executive'))`,
            [userId, roleNorm, roleNorm]
        );
        return result.affectedRows;
    },

    delete: async (id) => {
        const [result] = await pool.execute('DELETE FROM notifications WHERE id = ?', [id]);
        return result.affectedRows;
    }
};

module.exports = Notification;
