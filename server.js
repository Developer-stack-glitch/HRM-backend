const express = require('express');
const cors = require('cors');
const cookieParser = require('cookie-parser');
const path = require('path');
const fs = require('fs');
const http = require('http');
const jwt = require('jsonwebtoken');
const { Server } = require('socket.io');
require('dotenv').config();

const { pool } = require('./Config/dbConfig');
const { notFound, errorHandler } = require('./middleware/errorMiddleware');
const securityHeaders = require('./middleware/securityHeadersMiddleware');
const { generalApiLimiter } = require('./middleware/rateLimitMiddleware');
const { protect, isUserAdmin } = require('./middleware/authMiddleware');

// Server initialization
const app = express();
const server = http.createServer(app);

// CORS Origins
const allowedOrigins = [
    process.env.FRONTEND_URL,
    'http://localhost:5173',
    'http://localhost:5174',
    'https://hrms.actecrm.com'
].filter(Boolean);

const corsOptions = {
    origin: (origin, callback) => {
        // Allow requests with no origin (e.g. mobile apps or curl) or if origin is in allowlist
        if (!origin || allowedOrigins.includes(origin)) {
            callback(null, true);
        } else {
            callback(new Error('CORS policy violation: Access denied from this origin'));
        }
    },
    credentials: true,
    methods: ["GET", "POST", "PATCH", "PUT", "DELETE"],
    allowedHeaders: ["Content-Type", "Authorization"]
};

const io = new Server(server, {
    cors: corsOptions
});

// Attach io to app for use in controllers
app.set('socketio', io);

// Socket.io JWT Authentication Middleware
io.use((socket, next) => {
    const token = socket.handshake.auth?.token || 
                  socket.handshake.headers?.authorization?.split(' ')[1] || 
                  socket.handshake.query?.token;

    if (!token) {
        return next(new Error('Authentication error: Token required for WebSocket connection'));
    }

    try {
        const decoded = jwt.verify(token, process.env.JWT_SECRET);
        socket.userId = decoded.id;
        next();
    } catch (err) {
        return next(new Error('Authentication error: Invalid or expired token'));
    }
});

// Socket.io Connection with Authenticated Room Isolation
io.on('connection', async (socket) => {
    // Join user's private room and register listeners immediately (before any await)
    socket.join(`user_${socket.userId}`);

    // Send targeted celebration pop blast ONLY to the birthday/occasion person(s)
    socket.on('celebrate_event', ({ recipientIds = [], senderName = 'A colleague' } = {}) => {
        try {
            const uniqueIds = [...new Set(
                (Array.isArray(recipientIds) ? recipientIds : [])
                    .map((id) => String(id).trim())
                    .filter(Boolean)
            )];
            console.log(`[Celebrate] ${senderName} (user ${socket.userId}) celebrating with users:`, uniqueIds);
            uniqueIds.forEach((recipientId) => {
                io.to(`user_${recipientId}`).emit('celebration_blast', {
                    senderId: String(socket.userId),
                    senderName: String(senderName || 'A colleague'),
                    timestamp: Date.now()
                });
            });
        } catch (e) {
            console.error('Socket celebrate_event error:', e.message);
        }
    });

    let userRole = 'employee';
    try {
        const [rows] = await pool.execute('SELECT role FROM users WHERE id = ?', [socket.userId]);
        if (rows.length > 0) {
            userRole = (rows[0].role || 'employee').toLowerCase().trim();
        }
    } catch (e) {
        console.error('Socket user role lookup error:', e.message);
    }

    const isAdmin = userRole === 'admin' || userRole === 'superadmin' || userRole === 'hr executive';
    socket.userRole = userRole;
    socket.isAdmin = isAdmin;

    // Auto-join verified role rooms
    socket.join(`role_${userRole}`);
    if (isAdmin) {
        socket.join('role_admin');
    }

    // Keep explicit join handlers for backwards compatibility (strictly validated)
    socket.on('join', (userId) => {
        if (String(socket.userId) === String(userId)) {
            socket.join(`user_${socket.userId}`);
        } else {
            console.warn(`[Security] Unauthorized room join attempt: user ${socket.userId} tried to join user_${userId}`);
        }
    });

    socket.on('join_role', (requestedRole) => {
        const reqRoleNorm = (requestedRole || '').toLowerCase().trim();

        if (reqRoleNorm === userRole || (isAdmin && reqRoleNorm === 'admin')) {
            socket.join(`role_${reqRoleNorm}`);
            if (isAdmin) {
                socket.join('role_admin');
            }
        } else {
            console.warn(`[Security] Unauthorized role join attempt: user ${socket.userId} (role: ${userRole}) tried to join role_${requestedRole}`);
        }
    });

    socket.on('disconnect', () => {});
});

// Apply Security Headers (Helmet equivalent)
app.use(securityHeaders);

// CORS Middleware
app.use(cors(corsOptions));
app.use(express.json({ limit: '10mb' }));
app.use(express.urlencoded({ extended: true, limit: '10mb' }));
app.use(cookieParser());

/**
 * Secure file serving middleware
 * Public brand assets (logos, avatars) are served directly.
 * Confidential documents (Aadhaar, PAN, payslips, passbooks, resumes, receipts) require authentication.
 */
const serveSecureUpload = (req, res, next) => {
    const filename = path.basename(req.path);
    if (!filename || filename === '.' || filename.includes('..')) {
        return res.status(400).json({ message: 'Invalid file path' });
    }

    // Public brand assets: company logos, system logos, profile photos
    if (filename.startsWith('logo-') || filename === 'acte-logo.png' || filename.startsWith('photo-')) {
        const publicFilePath = path.join(__dirname, 'uploads', filename);
        if (fs.existsSync(publicFilePath)) {
            return res.sendFile(publicFilePath);
        }
        return res.status(404).json({ message: 'Asset not found' });
    }

    // Confidential employee documents: require authentication
    return protect(req, res, () => {
        const secureFilePath = path.join(__dirname, 'uploads', filename);
        if (!fs.existsSync(secureFilePath)) {
            return res.status(404).json({ message: 'Document not found' });
        }
        res.sendFile(secureFilePath);
    });
};

app.use('/api/uploads', serveSecureUpload);
app.use('/uploads', serveSecureUpload);

// Biometric ADMS (Cloud Push Protocol for eSSL / ZKTeco devices)
app.use('/iclock', require('./routes/iclockRoutes'));
app.use('/api/iclock', require('./routes/iclockRoutes'));

// Database connection test
pool.getConnection()
    .then(connection => {
        console.log('Database connected successfully');
        connection.release();
        // Ensure biometric_punches table exists for ADMS push
        const BiometricPunch = require('./models/biometricPunchModel');
        BiometricPunch.ensureTable().catch(err => {
            console.warn('[BiometricPunch] Ensure table notice:', err.message);
        });

        // Initialize background sync for all biometric devices (runs every 5 minutes)
        try {
            const { syncBiometricAttendanceInternal } = require('./controllers/attendanceController');
            // Initial sync on startup (after 10s delay to allow full initialization)
            setTimeout(() => {
                syncBiometricAttendanceInternal(undefined, undefined, io)
                    .then(res => console.log('[BiometricAutoSync] Initial sync completed:', res.message))
                    .catch(e => console.warn('[BiometricAutoSync] Startup sync warning:', e.message));
            }, 10000);

            // Recurring sync every 5 minutes
            setInterval(() => {
                syncBiometricAttendanceInternal(undefined, undefined, io)
                    .then(res => console.log('[BiometricAutoSync] Scheduled sync completed:', res.message))
                    .catch(e => console.warn('[BiometricAutoSync] Scheduled sync warning:', e.message));
            }, 5 * 60 * 1000);
        } catch (syncErr) {
            console.warn('[BiometricAutoSync] Init warning:', syncErr.message);
        }
    })
    .catch(err => {
        console.error('Database connection failed:', err.message);
    });

// Health check route
app.get('/', (req, res) => {
    res.send('HRM Backend API is running securely');
});

// API Routes with rate limiting
app.use('/api', generalApiLimiter, require('./routes/Routes'));

// Error Middleware
app.use(notFound);
app.use(errorHandler);

const PORT = process.env.PORT || 5003;
server.listen(PORT, () => {
    console.log(`Server is running on port ${PORT}`);
});
