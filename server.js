/**
 * Smart Hostel Room Allocation System - Production API
 * Complete backend with all endpoints for room management, allocation, and analytics
 */

const express = require('express');
const cors = require('cors');
const fs = require('fs');
const path = require('path');
const { v4: uuidv4 } = require('uuid');

const app = express();
const PORT = process.env.PORT || 3001;
const DB_FILE = path.join(__dirname, 'db.json');

// ============================================
// Middleware
// ============================================
app.use(cors());
app.use(express.json());
app.use(express.urlencoded({ extended: true }));

// Request logging middleware
app.use((req, res, next) => {
    console.log(`[${new Date().toISOString()}] ${req.method} ${req.path}`);
    next();
});

// ============================================
// Database Helper Functions
// ============================================
const readDB = () => {
    try {
        if (!fs.existsSync(DB_FILE)) {
            throw new Error('Database file not found');
        }
        return JSON.parse(fs.readFileSync(DB_FILE, 'utf8'));
    } catch (error) {
        console.error('Error reading database:', error);
        return null;
    }
};

const writeDB = (data) => {
    try {
        fs.writeFileSync(DB_FILE, JSON.stringify(data, null, 2));
        return true;
    } catch (error) {
        console.error('Error writing to database:', error);
        return false;
    }
};

const addAuditLog = (action, description, user = 'System') => {
    const db = readDB();
    if (db) {
        db.auditLogs.unshift({
            id: uuidv4(),
            action,
            description,
            user,
            timestamp: new Date().toISOString()
        });
        // Keep only last 100 logs
        if (db.auditLogs.length > 100) {
            db.auditLogs = db.auditLogs.slice(0, 100);
        }
        writeDB(db);
    }
};

// ============================================
// API Routes
// ============================================

// Health check
app.get('/api/health', (req, res) => {
    res.json({
        status: 'ok',
        service: 'Hostel Management API',
        version: '1.0.0',
        timestamp: new Date().toISOString()
    });
});

// ============================================
// Dashboard & Analytics
// ============================================
app.get('/api/dashboard', (req, res) => {
    const db = readDB();
    if (!db) return res.status(500).json({ error: 'Database error' });

    const totalRooms = db.rooms.length;
    const availableRooms = db.rooms.filter(r => r.status === 'available').length;
    const occupiedRooms = db.rooms.filter(r => r.status === 'occupied').length;
    const maintenanceRooms = db.rooms.filter(r => r.status === 'maintenance').length;
    
    const totalStudents = db.students.length;
    const activeAllocations = db.allocations.filter(a => a.status === 'active').length;
    
    // Calculate occupancy rate
    const occupancyRate = totalRooms > 0 ? ((occupiedRooms / totalRooms) * 100).toFixed(1) : 0;
    
    // Room type distribution
    const roomTypeStats = {
        premium: db.rooms.filter(r => r.roomType === 'premium').length,
        standard: db.rooms.filter(r => r.roomType === 'standard').length,
        economy: db.rooms.filter(r => r.roomType === 'economy').length
    };

    // Recent activities
    const recentActivities = db.auditLogs.slice(0, 10);

    res.json({
        success: true,
        data: {
            overview: {
                totalRooms,
                availableRooms,
                occupiedRooms,
                maintenanceRooms,
                totalStudents,
                activeAllocations,
                occupancyRate
            },
            roomTypeStats,
            recentActivities
        }
    });
});

// ============================================
// Settings
// ============================================
app.get('/api/settings', (req, res) => {
    const db = readDB();
    res.json({ success: true, data: db.settings || {} });
});

app.put('/api/settings', (req, res) => {
    const db = readDB();
    db.settings = { ...db.settings, ...req.body };
    if (writeDB(db)) {
        addAuditLog('SETTINGS_UPDATED', 'System settings updated', 'Admin');
        res.json({ success: true, message: 'Settings updated' });
    } else {
        res.status(500).json({ error: 'Failed to update settings' });
    }
});

// ============================================
// Rooms CRUD
// ============================================
app.get('/api/rooms', (req, res) => {
    const db = readDB();
    if (!db) return res.status(500).json({ error: 'Database error' });

    let rooms = [...db.rooms];
    const { status, roomType, minCapacity, hasAC, hasAttachedWashroom, floor, search } = req.query;

    // Apply filters
    if (status) rooms = rooms.filter(r => r.status === status);
    if (roomType) rooms = rooms.filter(r => r.roomType === roomType);
    if (minCapacity) rooms = rooms.filter(r => r.capacity >= parseInt(minCapacity));
    if (hasAC !== undefined) rooms = rooms.filter(r => r.hasAC === (hasAC === 'true'));
    if (hasAttachedWashroom !== undefined) rooms = rooms.filter(r => r.hasAttachedWashroom === (hasAttachedWashroom === 'true'));
    if (floor) rooms = rooms.filter(r => r.floor === parseInt(floor));
    if (search) {
        const searchLower = search.toLowerCase();
        rooms = rooms.filter(r => 
            r.roomNo.toLowerCase().includes(searchLower) ||
            r.roomType.toLowerCase().includes(searchLower)
        );
    }

    res.json({ success: true, count: rooms.length, data: rooms });
});

app.get('/api/rooms/:id', (req, res) => {
    const db = readDB();
    const room = db.rooms.find(r => r.id === req.params.id);
    if (!room) return res.status(404).json({ error: 'Room not found' });
    
    // Get students in this room
    const students = db.students.filter(s => s.allocatedRoom === room.id);
    
    res.json({ success: true, data: { ...room, students } });
});

app.post('/api/rooms', (req, res) => {
    const db = readDB();
    const { roomNo, floor, capacity, hasAC, hasAttachedWashroom, hasBalcony, hasWifi, hasStudyDesk, hasCloset, monthlyRent, roomType } = req.body;

    // Validation
    if (!roomNo || !capacity) {
        return res.status(400).json({ error: 'Room number and capacity are required' });
    }

    if (db.rooms.some(r => r.roomNo === roomNo)) {
        return res.status(400).json({ error: `Room ${roomNo} already exists` });
    }

    const newRoom = {
        id: 'R' + String(db.rooms.length + 1).padStart(3, '0'),
        roomNo: roomNo.trim(),
        floor: parseInt(floor) || 1,
        capacity: parseInt(capacity),
        hasAC: Boolean(hasAC),
        hasAttachedWashroom: Boolean(hasAttachedWashroom),
        hasBalcony: Boolean(hasBalcony),
        hasWifi: Boolean(hasWifi),
        hasStudyDesk: Boolean(hasStudyDesk),
        hasCloset: Boolean(hasCloset),
        status: 'available',
        monthlyRent: parseFloat(monthlyRent) || 400,
        roomType: roomType || 'standard',
        createdAt: new Date().toISOString()
    };

    db.rooms.push(newRoom);
    
    if (writeDB(db)) {
        addAuditLog('ROOM_CREATED', `New room ${roomNo} added to the system`, 'Admin');
        res.status(201).json({ success: true, data: newRoom });
    } else {
        res.status(500).json({ error: 'Failed to create room' });
    }
});

app.put('/api/rooms/:id', (req, res) => {
    const db = readDB();
    const index = db.rooms.findIndex(r => r.id === req.params.id);
    
    if (index === -1) return res.status(404).json({ error: 'Room not found' });

    const oldRoom = db.rooms[index];
    db.rooms[index] = { ...oldRoom, ...req.body, updatedAt: new Date().toISOString() };

    if (writeDB(db)) {
        addAuditLog('ROOM_UPDATED', `Room ${oldRoom.roomNo} details updated`, 'Admin');
        res.json({ success: true, data: db.rooms[index] });
    } else {
        res.status(500).json({ error: 'Failed to update room' });
    }
});

app.delete('/api/rooms/:id', (req, res) => {
    const db = readDB();
    const room = db.rooms.find(r => r.id === req.params.id);
    
    if (!room) return res.status(404).json({ error: 'Room not found' });
    if (room.status === 'occupied') {
        return res.status(400).json({ error: 'Cannot delete occupied room' });
    }

    db.rooms = db.rooms.filter(r => r.id !== req.params.id);
    
    if (writeDB(db)) {
        addAuditLog('ROOM_DELETED', `Room ${room.roomNo} removed from the system`, 'Admin');
        res.json({ success: true, message: 'Room deleted' });
    } else {
        res.status(500).json({ error: 'Failed to delete room' });
    }
});

// Update room status
app.patch('/api/rooms/:id/status', (req, res) => {
    const db = readDB();
    const room = db.rooms.find(r => r.id === req.params.id);
    
    if (!room) return res.status(404).json({ error: 'Room not found' });

    const { status } = req.body;
    if (!['available', 'occupied', 'maintenance'].includes(status)) {
        return res.status(400).json({ error: 'Invalid status' });
    }

    room.status = status;
    room.updatedAt = new Date().toISOString();

    if (writeDB(db)) {
        addAuditLog('ROOM_STATUS_CHANGED', `Room ${room.roomNo} status changed to ${status}`, 'Admin');
        res.json({ success: true, data: room });
    } else {
        res.status(500).json({ error: 'Failed to update status' });
    }
});

// ============================================
// Students CRUD
// ============================================
app.get('/api/students', (req, res) => {
    const db = readDB();
    let students = [...db.students];
    const { department, year, status, search } = req.query;

    if (department) students = students.filter(s => s.department === department);
    if (year) students = students.filter(s => s.year === year);
    if (status) students = students.filter(s => s.status === status);
    if (search) {
        const searchLower = search.toLowerCase();
        students = students.filter(s => 
            s.firstName.toLowerCase().includes(searchLower) ||
            s.lastName.toLowerCase().includes(searchLower) ||
            s.studentId.toLowerCase().includes(searchLower) ||
            s.email.toLowerCase().includes(searchLower)
        );
    }

    res.json({ success: true, count: students.length, data: students });
});

app.get('/api/students/:id', (req, res) => {
    const db = readDB();
    const student = db.students.find(s => s.id === req.params.id);
    if (!student) return res.status(404).json({ error: 'Student not found' });
    res.json({ success: true, data: student });
});

app.post('/api/students', (req, res) => {
    const db = readDB();
    const { firstName, lastName, email, phone, department, year, studentId, preferences } = req.body;

    if (!firstName || !lastName || !email) {
        return res.status(400).json({ error: 'First name, last name, and email are required' });
    }

    if (db.students.some(s => s.email === email || s.studentId === studentId)) {
        return res.status(400).json({ error: 'Student with this email or ID already exists' });
    }

    const newStudent = {
        id: 'S' + String(db.students.length + 1).padStart(3, '0'),
        studentId: studentId || 'STU' + Date.now().toString().slice(-7),
        firstName: firstName.trim(),
        lastName: lastName.trim(),
        email: email.trim(),
        phone: phone || '',
        department: department || 'Undeclared',
        year: year || '1st Year',
        preferences: preferences || { needsAC: false, needsWashroom: false, needsBalcony: false },
        allocatedRoom: null,
        allocationDate: null,
        status: 'pending',
        createdAt: new Date().toISOString()
    };

    db.students.push(newStudent);
    
    if (writeDB(db)) {
        addAuditLog('STUDENT_REGISTERED', `New student ${newStudent.firstName} ${newStudent.lastName} registered`, 'System');
        res.status(201).json({ success: true, data: newStudent });
    } else {
        res.status(500).json({ error: 'Failed to register student' });
    }
});

// ============================================
// Allocation System (Core Feature)
// ============================================
app.post('/api/allocate', (req, res) => {
    const db = readDB();
    const { studentId, students = 1, needsAC, needsWashroom, needsBalcony } = req.body;

    // Find student if provided
    let student = null;
    if (studentId) {
        student = db.students.find(s => s.id === studentId);
        if (!student) return res.status(404).json({ error: 'Student not found' });
    }

    // Get all available rooms
    let availableRooms = db.rooms.filter(r => r.status === 'available');

    // Apply filters based on requirements
    if (needsAC !== undefined) {
        availableRooms = availableRooms.filter(r => r.hasAC === needsAC);
    }
    if (needsWashroom !== undefined) {
        availableRooms = availableRooms.filter(r => r.hasAttachedWashroom === needsWashroom);
    }
    if (needsBalcony !== undefined) {
        availableRooms = availableRooms.filter(r => r.hasBalcony === needsBalcony);
    }

    // Filter by capacity (need at least the requested number of beds)
    availableRooms = availableRooms.filter(r => r.capacity >= students);

    // KEY ALGORITHM: Sort by capacity (smallest first) to find the most efficient allocation
    availableRooms.sort((a, b) => {
        // First sort by capacity
        if (a.capacity !== b.capacity) return a.capacity - b.capacity;
        // Then by price (cheapest first)
        return a.monthlyRent - b.monthlyRent;
    });

    if (availableRooms.length === 0) {
        return res.json({
            success: false,
            message: 'No suitable room available',
            data: null
        });
    }

    // Allocate the smallest suitable room
    const allocatedRoom = availableRooms[0];

    // Create allocation record
    const allocation = {
        id: 'A' + String(db.allocations.length + 1).padStart(3, '0'),
        studentId: studentId || null,
        roomId: allocatedRoom.id,
        roomNo: allocatedRoom.roomNo,
        students: students,
        requirements: {
            needsAC: needsAC || false,
            needsWashroom: needsWashroom || false,
            needsBalcony: needsBalcony || false
        },
        allocatedAt: new Date().toISOString(),
        status: 'active',
        notes: ''
    };

    // Update room status
    allocatedRoom.status = 'occupied';
    allocatedRoom.updatedAt = new Date().toISOString();

    // Update student if provided
    if (student) {
        student.allocatedRoom = allocatedRoom.id;
        student.allocationDate = new Date().toISOString();
        student.status = 'active';
    }

    // Save allocation
    db.allocations.push(allocation);

    if (writeDB(db)) {
        addAuditLog('ROOM_ALLOCATED', 
            `Room ${allocatedRoom.roomNo} allocated to ${students} student(s)`,
            student ? `${student.firstName} ${student.lastName}` : 'Admin'
        );
        
        res.json({
            success: true,
            message: 'Room allocated successfully',
            data: {
                allocation,
                room: allocatedRoom,
                student
            }
        });
    } else {
        res.status(500).json({ error: 'Allocation failed' });
    }
});

app.post('/api/deallocate', (req, res) => {
    const db = readDB();
    const { allocationId, roomId, studentId, reason } = req.body;

    // Find and update allocation
    const allocation = db.allocations.find(a => a.id === allocationId);
    if (allocation) {
        allocation.status = 'ended';
        allocation.endedAt = new Date().toISOString();
        allocation.reason = reason || 'Voluntary checkout';
    }

    // Update room status
    if (roomId) {
        const room = db.rooms.find(r => r.id === roomId);
        if (room) {
            room.status = 'available';
            room.updatedAt = new Date().toISOString();
        }
    }

    // Update student
    if (studentId) {
        const student = db.students.find(s => s.id === studentId);
        if (student) {
            student.allocatedRoom = null;
            student.allocationDate = null;
            student.status = 'inactive';
        }
    }

    if (writeDB(db)) {
        addAuditLog('ROOM_DEALLOCATED', `Allocation ended for room ${roomId || allocation?.roomNo}`, 'Admin');
        res.json({ success: true, message: 'Deallocation successful' });
    } else {
        res.status(500).json({ error: 'Deallocation failed' });
    }
});

app.get('/api/allocations', (req, res) => {
    const db = readDB();
    let allocations = [...db.allocations];
    const { status, roomId, studentId } = req.query;

    if (status) allocations = allocations.filter(a => a.status === status);
    if (roomId) allocations = allocations.filter(a => a.roomId === roomId);
    if (studentId) allocations = allocations.filter(a => a.studentId === studentId);

    // Sort by date (newest first)
    allocations.sort((a, b) => new Date(b.allocatedAt) - new Date(a.allocatedAt));

    res.json({ success: true, count: allocations.length, data: allocations });
});

// ============================================
// Search & Recommendations
// ============================================
app.post('/api/search-rooms', (req, res) => {
    const db = readDB();
    const { minCapacity, needsAC, needsWashroom, needsBalcony, maxRent, roomType } = req.body;

    let rooms = db.rooms.filter(r => r.status === 'available');

    if (minCapacity) rooms = rooms.filter(r => r.capacity >= minCapacity);
    if (needsAC !== undefined) rooms = rooms.filter(r => r.hasAC === needsAC);
    if (needsWashroom !== undefined) rooms = rooms.filter(r => r.hasAttachedWashroom === needsWashroom);
    if (needsBalcony !== undefined) rooms = rooms.filter(r => r.hasBalcony === needsBalcony);
    if (maxRent) rooms = rooms.filter(r => r.monthlyRent <= maxRent);
    if (roomType) rooms = rooms.filter(r => r.roomType === roomType);

    // Sort by capacity (smallest first) - optimal allocation
    rooms.sort((a, b) => a.capacity - b.capacity);

    res.json({ 
        success: true, 
        count: rooms.length, 
        data: rooms,
        recommendation: rooms.length > 0 ? rooms[0] : null
    });
});

// ============================================
// Audit Logs
// ============================================
app.get('/api/audit-logs', (req, res) => {
    const db = readDB();
    const { action, limit = 50 } = req.query;
    
    let logs = [...db.auditLogs];
    if (action) logs = logs.filter(l => l.action === action);
    
    res.json({ 
        success: true, 
        count: logs.length, 
        data: logs.slice(0, parseInt(limit)) 
    });
});

// ============================================
// Export Data
// ============================================
app.get('/api/export/:type', (req, res) => {
    const db = readDB();
    const { type } = req.params;

    let data;
    let filename;

    switch (type) {
        case 'rooms':
            data = db.rooms;
            filename = 'rooms_export.json';
            break;
        case 'students':
            data = db.students;
            filename = 'students_export.json';
            break;
        case 'allocations':
            data = db.allocations;
            filename = 'allocations_export.json';
            break;
        default:
            return res.status(400).json({ error: 'Invalid export type' });
    }

    res.setHeader('Content-Type', 'application/json');
    res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
    res.json(data);
});

// ============================================
// Start Server
// ============================================
app.listen(PORT, () => {
    console.log('');
    console.log('╔════════════════════════════════════════════════════════════╗');
    console.log('║                                                            ║');
    console.log('║   🏠  SMART HOSTEL ROOM ALLOCATION SYSTEM                 ║');
    console.log('║                                                            ║');
    console.log('║   🚀  Server running successfully!                         ║');
    console.log('║                                                            ║');
    console.log('║   📡  API Base URL: http://localhost:' + PORT + '/api           ║');
    console.log('║   💚  Health Check: http://localhost:' + PORT + '/api/health   ║');
    console.log('║                                                            ║');
    console.log('║   Endpoints:                                               ║');
    console.log('║   • GET    /api/health         - Health check             ║');
    console.log('║   • GET    /api/dashboard      - Analytics dashboard      ║');
    console.log('║   • GET    /api/rooms          - List all rooms           ║');
    console.log('║   • POST   /api/rooms          - Add new room             ║');
    console.log('║   • POST   /api/allocate       - Allocate room            ║');
    console.log('║   • POST   /api/search-rooms   - Search & filter          ║');
    console.log('║                                                            ║');
    console.log('╚════════════════════════════════════════════════════════════╝');
    console.log('');
});