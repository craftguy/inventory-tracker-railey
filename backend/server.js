require('dotenv').config();
const express = require('express');
const cors = require('cors');
const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');
const { Pool } = require('pg');
const path = require('path');

const app = express();
const PORT = process.env.PORT || 3000;
const JWT_SECRET = process.env.JWT_SECRET || 'your-secret-key-change-in-production';

// Middleware
app.use(cors());
app.use(express.json());
app.use(express.static(path.join(__dirname, '../frontend')));

// Database connection
const pool = new Pool({
  connectionString: process.env.DATABASE_URL,
  ssl: process.env.DATABASE_URL ? { rejectUnauthorized: false } : false
});

// Initialize database tables
async function initDatabase() {
  const client = await pool.connect();
  try {
    await client.query(`
      CREATE TABLE IF NOT EXISTS users (
        id SERIAL PRIMARY KEY,
        username VARCHAR(255) UNIQUE NOT NULL,
        password VARCHAR(255) NOT NULL,
        role VARCHAR(50) NOT NULL CHECK(role IN ('admin', 'manager', 'user')),
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
      );

      CREATE TABLE IF NOT EXISTS items (
        id SERIAL PRIMARY KEY,
        barcode VARCHAR(255) UNIQUE NOT NULL,
        name VARCHAR(255) NOT NULL,
        description TEXT,
        quantity INTEGER DEFAULT 0,
        location VARCHAR(255),
        min_quantity INTEGER DEFAULT 0,
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
        updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
      );

      CREATE TABLE IF NOT EXISTS activity_log (
        id SERIAL PRIMARY KEY,
        item_id INTEGER REFERENCES items(id),
        user_id INTEGER REFERENCES users(id),
        action VARCHAR(50) NOT NULL CHECK(action IN ('scan_in', 'scan_out', 'created', 'updated', 'deleted')),
        quantity_change INTEGER,
        notes TEXT,
        timestamp TIMESTAMP DEFAULT CURRENT_TIMESTAMP
      );
    `);

    // Create default admin user if none exists
    const adminResult = await client.query("SELECT id FROM users WHERE role = 'admin'");
    if (adminResult.rows.length === 0) {
      const hashedPassword = bcrypt.hashSync('admin123', 10);
      await client.query(
        'INSERT INTO users (username, password, role) VALUES ($1, $2, $3)',
        ['admin', hashedPassword, 'admin']
      );
      console.log('✓ Default admin user created (username: admin, password: admin123)');
    }

    console.log('✓ Database initialized successfully');
  } catch (err) {
    console.error('Database initialization error:', err);
    throw err;
  } finally {
    client.release();
  }
}

// Middleware to verify JWT token
const authenticateToken = (req, res, next) => {
  const authHeader = req.headers['authorization'];
  const token = authHeader && authHeader.split(' ')[1];

  if (!token) {
    return res.status(401).json({ error: 'Access denied. No token provided.' });
  }

  try {
    const verified = jwt.verify(token, JWT_SECRET);
    req.user = verified;
    next();
  } catch (err) {
    res.status(403).json({ error: 'Invalid token' });
  }
};

// Middleware to check role
const checkRole = (...allowedRoles) => {
  return (req, res, next) => {
    if (!allowedRoles.includes(req.user.role)) {
      return res.status(403).json({ error: 'Access denied. Insufficient permissions.' });
    }
    next();
  };
};

// ===== AUTH ROUTES =====
app.post('/api/auth/login', async (req, res) => {
  try {
    const { username, password } = req.body;
    const result = await pool.query('SELECT * FROM users WHERE username = $1', [username]);
    const user = result.rows[0];

    if (!user || !bcrypt.compareSync(password, user.password)) {
      return res.status(401).json({ error: 'Invalid credentials' });
    }

    const token = jwt.sign(
      { id: user.id, username: user.username, role: user.role },
      JWT_SECRET,
      { expiresIn: '24h' }
    );

    res.json({
      token,
      user: { id: user.id, username: user.username, role: user.role }
    });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// ===== USER ROUTES =====
app.get('/api/users', authenticateToken, checkRole('admin'), async (req, res) => {
  try {
    const result = await pool.query('SELECT id, username, role, created_at FROM users ORDER BY username');
    res.json(result.rows);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.post('/api/users', authenticateToken, checkRole('admin'), async (req, res) => {
  try {
    const { username, password, role } = req.body;
    
    if (!['admin', 'manager', 'user'].includes(role)) {
      return res.status(400).json({ error: 'Invalid role' });
    }

    const hashedPassword = bcrypt.hashSync(password, 10);
    const result = await pool.query(
      'INSERT INTO users (username, password, role) VALUES ($1, $2, $3) RETURNING id, username, role',
      [username, hashedPassword, role]
    );
    
    res.json(result.rows[0]);
  } catch (err) {
    if (err.constraint === 'users_username_key') {
      res.status(400).json({ error: 'Username already exists' });
    } else {
      res.status(500).json({ error: err.message });
    }
  }
});

app.delete('/api/users/:id', authenticateToken, checkRole('admin'), async (req, res) => {
  try {
    await pool.query('DELETE FROM users WHERE id = $1', [req.params.id]);
    res.json({ message: 'User deleted successfully' });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// ===== ITEM ROUTES =====
app.get('/api/items', authenticateToken, async (req, res) => {
  try {
    const result = await pool.query('SELECT * FROM items ORDER BY name');
    res.json(result.rows);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.get('/api/items/:barcode', authenticateToken, async (req, res) => {
  try {
    const result = await pool.query('SELECT * FROM items WHERE barcode = $1', [req.params.barcode]);
    if (result.rows.length === 0) {
      return res.status(404).json({ error: 'Item not found' });
    }
    res.json(result.rows[0]);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.post('/api/items', authenticateToken, checkRole('admin', 'manager'), async (req, res) => {
  const client = await pool.connect();
  try {
    const { barcode, name, description, quantity, location, min_quantity } = req.body;
    
    await client.query('BEGIN');
    
    const itemResult = await client.query(
      `INSERT INTO items (barcode, name, description, quantity, location, min_quantity)
       VALUES ($1, $2, $3, $4, $5, $6) RETURNING *`,
      [barcode, name, description || null, quantity || 0, location || null, min_quantity || 0]
    );

    // Log creation
    await client.query(
      'INSERT INTO activity_log (item_id, user_id, action, quantity_change) VALUES ($1, $2, $3, $4)',
      [itemResult.rows[0].id, req.user.id, 'created', quantity || 0]
    );

    await client.query('COMMIT');
    res.json(itemResult.rows[0]);
  } catch (err) {
    await client.query('ROLLBACK');
    if (err.constraint === 'items_barcode_key') {
      res.status(400).json({ error: 'Barcode already exists' });
    } else {
      res.status(500).json({ error: err.message });
    }
  } finally {
    client.release();
  }
});

app.put('/api/items/:id', authenticateToken, checkRole('admin', 'manager'), async (req, res) => {
  const client = await pool.connect();
  try {
    const { name, description, quantity, location, min_quantity } = req.body;
    
    await client.query('BEGIN');
    
    await client.query(
      `UPDATE items 
       SET name = $1, description = $2, quantity = $3, location = $4, min_quantity = $5, updated_at = CURRENT_TIMESTAMP
       WHERE id = $6`,
      [name, description, quantity, location, min_quantity, req.params.id]
    );

    // Log update
    await client.query(
      'INSERT INTO activity_log (item_id, user_id, action) VALUES ($1, $2, $3)',
      [req.params.id, req.user.id, 'updated']
    );

    await client.query('COMMIT');
    res.json({ message: 'Item updated successfully' });
  } catch (err) {
    await client.query('ROLLBACK');
    res.status(500).json({ error: err.message });
  } finally {
    client.release();
  }
});

app.delete('/api/items/:id', authenticateToken, checkRole('admin'), async (req, res) => {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    
    // Log deletion
    await client.query(
      'INSERT INTO activity_log (item_id, user_id, action) VALUES ($1, $2, $3)',
      [req.params.id, req.user.id, 'deleted']
    );

    await client.query('DELETE FROM items WHERE id = $1', [req.params.id]);
    
    await client.query('COMMIT');
    res.json({ message: 'Item deleted successfully' });
  } catch (err) {
    await client.query('ROLLBACK');
    res.status(500).json({ error: err.message });
  } finally {
    client.release();
  }
});

// ===== SCAN ROUTES =====
app.post('/api/scan/in', authenticateToken, async (req, res) => {
  const client = await pool.connect();
  try {
    const { barcode, quantity, notes } = req.body;
    
    await client.query('BEGIN');
    
    const itemResult = await client.query('SELECT * FROM items WHERE barcode = $1', [barcode]);
    if (itemResult.rows.length === 0) {
      await client.query('ROLLBACK');
      return res.status(404).json({ error: 'Item not found' });
    }

    const item = itemResult.rows[0];
    const scanQty = quantity || 1;
    const newQuantity = item.quantity + scanQty;

    await client.query(
      'UPDATE items SET quantity = $1, updated_at = CURRENT_TIMESTAMP WHERE id = $2',
      [newQuantity, item.id]
    );

    // Log scan in
    await client.query(
      'INSERT INTO activity_log (item_id, user_id, action, quantity_change, notes) VALUES ($1, $2, $3, $4, $5)',
      [item.id, req.user.id, 'scan_in', scanQty, notes || null]
    );

    await client.query('COMMIT');
    
    res.json({ 
      message: 'Scanned in successfully',
      item: { ...item, quantity: newQuantity }
    });
  } catch (err) {
    await client.query('ROLLBACK');
    res.status(500).json({ error: err.message });
  } finally {
    client.release();
  }
});

app.post('/api/scan/out', authenticateToken, async (req, res) => {
  const client = await pool.connect();
  try {
    const { barcode, quantity, notes } = req.body;
    
    await client.query('BEGIN');
    
    const itemResult = await client.query('SELECT * FROM items WHERE barcode = $1', [barcode]);
    if (itemResult.rows.length === 0) {
      await client.query('ROLLBACK');
      return res.status(404).json({ error: 'Item not found' });
    }

    const item = itemResult.rows[0];
    const scanQty = quantity || 1;

    if (item.quantity < scanQty) {
      await client.query('ROLLBACK');
      return res.status(400).json({ error: 'Insufficient quantity in inventory' });
    }

    const newQuantity = item.quantity - scanQty;

    await client.query(
      'UPDATE items SET quantity = $1, updated_at = CURRENT_TIMESTAMP WHERE id = $2',
      [newQuantity, item.id]
    );

    // Log scan out
    await client.query(
      'INSERT INTO activity_log (item_id, user_id, action, quantity_change, notes) VALUES ($1, $2, $3, $4, $5)',
      [item.id, req.user.id, 'scan_out', -scanQty, notes || null]
    );

    await client.query('COMMIT');
    
    res.json({ 
      message: 'Scanned out successfully',
      item: { ...item, quantity: newQuantity },
      lowStock: newQuantity <= item.min_quantity
    });
  } catch (err) {
    await client.query('ROLLBACK');
    res.status(500).json({ error: err.message });
  } finally {
    client.release();
  }
});

// ===== ACTIVITY LOG ROUTES =====
app.get('/api/activity', authenticateToken, checkRole('admin', 'manager'), async (req, res) => {
  try {
    const result = await pool.query(`
      SELECT 
        al.*,
        i.name as item_name,
        i.barcode,
        u.username
      FROM activity_log al
      LEFT JOIN items i ON al.item_id = i.id
      LEFT JOIN users u ON al.user_id = u.id
      ORDER BY al.timestamp DESC
      LIMIT 100
    `);
    res.json(result.rows);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// ===== DASHBOARD STATS =====
app.get('/api/stats', authenticateToken, async (req, res) => {
  try {
    const totalResult = await pool.query('SELECT COUNT(*) as count FROM items');
    const lowStockResult = await pool.query('SELECT COUNT(*) as count FROM items WHERE quantity <= min_quantity');
    const quantityResult = await pool.query('SELECT COALESCE(SUM(quantity), 0) as total FROM items');
    
    res.json({
      totalItems: parseInt(totalResult.rows[0].count),
      lowStockItems: parseInt(lowStockResult.rows[0].count),
      totalQuantity: parseInt(quantityResult.rows[0].total)
    });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.get('/api/low-stock', authenticateToken, async (req, res) => {
  try {
    const result = await pool.query('SELECT * FROM items WHERE quantity <= min_quantity ORDER BY quantity');
    res.json(result.rows);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// Health check
app.get('/health', (req, res) => {
  res.json({ status: 'ok', timestamp: new Date().toISOString() });
});

// Serve frontend
app.get('*', (req, res) => {
  res.sendFile(path.join(__dirname, '../frontend/index.html'));
});

// Start server
async function startServer() {
  try {
    await initDatabase();
    app.listen(PORT, () => {
      console.log(`
╔═══════════════════════════════════════╗
║  INVENTORY TRACKER SERVER RUNNING    ║
╠═══════════════════════════════════════╣
║  Port: ${PORT}                       ║
║  Environment: ${process.env.NODE_ENV || 'development'}      ║
║  Database: ${process.env.DATABASE_URL ? 'PostgreSQL' : 'Not configured'}   ║
╚═══════════════════════════════════════╝
      `);
    });
  } catch (err) {
    console.error('Failed to start server:', err);
    process.exit(1);
  }
}

startServer();
