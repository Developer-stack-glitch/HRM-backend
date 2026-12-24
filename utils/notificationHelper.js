const Notification = require('../models/notificationModel');

const ADMIN_ROLES = ['admin', 'superadmin', 'hr executive'];

/**
 * Emit a lightweight real-time event (no DB record, no sound/toast)
 * @param {Object} io - Socket.io instance
 * @param {String} event - Event name
 * @param {Object} payload - Event payload
 * @param {Object} targets - { user_id, role }
 */
const emitRealtimeEvent = (io, event, payload, targets = {}) => {
    if (!io || !event) return;
    const { user_id, role } = targets;
    let emitter = null;

    if (user_id) {
        emitter = (emitter || io).to(`user_${user_id}`);
    }
    if (role) {
        const roleNorm = String(role).toLowerCase().trim();
        if (roleNorm === 'admin') {
            emitter = ADMIN_ROLES.reduce((acc, r) => acc.to(`role_${r}`), emitter || io);
        } else {
            emitter = (emitter || io).to(`role_${roleNorm}`);
        }
    }

    if (emitter) {
        emitter.emit(event, payload);
    }
};

/**
 * Send a notification to a specific user or role
 * @param {Object} io - Socket.io instance
 * @param {Object} data - Notification data
 */
const sendNotification = async (io, data) => {
    try {
        const { user_id, role, type, title, message, extra_data } = data;
        const roleNorm = role ? String(role).toLowerCase().trim() : null;

        // Save to database
        const notificationId = await Notification.create({
            user_id,
            role: roleNorm,
            type,
            title,
            message,
            extra_data
        });

        const notification = {
            id: notificationId,
            user_id: user_id || null,
            role: roleNorm,
            type,
            title,
            message,
            data: extra_data || null,
            is_read: false,
            created_at: new Date()
        };

        // Helper to stringify all data values for FCM
        const safeData = { type: type || 'general' };
        if (extra_data && typeof extra_data === 'object') {
            for (const [k, v] of Object.entries(extra_data)) {
                if (v !== null && v !== undefined) {
                    safeData[k] = typeof v === 'object' ? JSON.stringify(v) : String(v);
                }
            }
        }

        // Emit via Socket.io (chained rooms prevent duplicate delivery to users in multiple rooms)
        if (io) {
            emitRealtimeEvent(io, 'notification', notification, { user_id, role: roleNorm });
        }

        // Push Notification via FCM (specific user)
        if (user_id) {
            try {
                const admin = require('../Config/firebaseConfig');
                const { pool } = require('../Config/dbConfig');
                const [rows] = await pool.execute('SELECT fcm_token FROM users WHERE id = ?', [user_id]);

                if (rows.length > 0 && rows[0].fcm_token) {
                    const messagePayload = {
                        notification: {
                            title: title || 'New Notification',
                            body: message || ''
                        },
                        webpush: {
                            notification: {
                                icon: '/hrplus_favicon.png'
                            }
                        },
                        data: safeData,
                        token: rows[0].fcm_token
                    };
                    await admin.messaging().send(messagePayload);
                }
            } catch (fcmError) {
                console.error('Error sending FCM push notification:', fcmError);
            }
        }

        // Push Notification via FCM (role broadcast)
        if (roleNorm) {
            try {
                const admin = require('../Config/firebaseConfig');
                const { pool } = require('../Config/dbConfig');
                let query = 'SELECT fcm_token FROM users WHERE LOWER(TRIM(role)) = ? AND fcm_token IS NOT NULL';
                let params = [roleNorm];
                if (roleNorm === 'admin') {
                    query = "SELECT fcm_token FROM users WHERE LOWER(TRIM(role)) IN ('admin', 'superadmin', 'hr executive') AND fcm_token IS NOT NULL";
                    params = [];
                }
                const [rows] = await pool.execute(query, params);

                const tokens = [...new Set(rows.map(r => r.fcm_token).filter(Boolean))];
                if (tokens.length > 0) {
                    const messagePayload = {
                        notification: {
                            title: title || 'New Notification',
                            body: message || ''
                        },
                        webpush: {
                            notification: {
                                icon: '/hrplus_favicon.png'
                            }
                        },
                        data: safeData,
                        tokens: tokens
                    };
                    await admin.messaging().sendEachForMulticast(messagePayload);
                }
            } catch (fcmError) {
                console.error('Error sending FCM multicast notification:', fcmError);
            }
        }

        return notificationId;
    } catch (error) {
        console.error('Error sending notification:', error);
    }
};

module.exports = { sendNotification, emitRealtimeEvent, ADMIN_ROLES };
