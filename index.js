require('dotenv').config();
const express = require('express');
const cors = require('cors');
const { Pool } = require('pg');
const bcrypt = require('bcrypt');
const jwt = require('jsonwebtoken');

const app = express();
app.use(cors());
app.use(express.json());

const pool = new Pool({ connectionString: process.env.DATABASE_URL });
const JWT_SECRET = process.env.JWT_SECRET;
const ACCESS_TTL = +process.env.ACCESS_TOKEN_TTL || 900;
const REFRESH_TTL = +process.env.REFRESH_TOKEN_TTL || 2592000;
const BCRYPT_ROUNDS = +process.env.BCRYPT_ROUNDS || 12;

/* -------------------- Helpers -------------------- */
function signAccess(user) {
  return jwt.sign({ sub: user.id, role: user.role, name: user.full_name }, JWT_SECRET, { expiresIn: ACCESS_TTL });
}
function signRefresh(user) {
  return jwt.sign({ sub: user.id, typ: 'refresh' }, JWT_SECRET, { expiresIn: REFRESH_TTL });
}
function auth(req, res, next) {
  const hdr = req.headers.authorization || '';
  const token = hdr.startsWith('Bearer ') ? hdr.slice(7) : null;
  if (!token) return res.status(401).json({ error: 'Missing token' });
  try {
    const payload = jwt.verify(token, JWT_SECRET);
    req.user = payload; // {sub, role, name}
    next();
  } catch {
    return res.status(401).json({ error: 'Invalid token' });
  }
}
function requireRole(...roles) {
  return (req, res, next) => {
    if (!req.user || !roles.includes(req.user.role)) return res.status(403).json({ error: 'Forbidden' });
    next();
  };
}

/* -------------------- Auth -------------------- */
app.post('/auth/register', async (req, res) => {
  try {
    const { full_name, email, phone, password, role } = req.body;
    if (!full_name || !(email || phone) || !password) return res.status(400).json({ error: 'Mungojnë fushat' });

    const hash = await bcrypt.hash(password, BCRYPT_ROUNDS);
    const r = await pool.query(
      `INSERT INTO users(full_name,email,phone,password_hash,role)
       VALUES ($1,$2,$3,$4,$5)
       RETURNING id, full_name, email, phone, role, created_at`,
      [full_name, email || null, phone || null, hash, role === 'admin' ? 'admin' : 'employee']
    );
    res.status(201).json(r.rows[0]);
  } catch (e) {
    if (e.code === '23505') return res.status(409).json({ error: 'Email/phone i regjistruar' });
    console.error(e);
    res.status(500).json({ error: 'Server error' });
  }
});

app.post('/auth/login', async (req, res) => {
  try {
    const { email_or_phone, password } = req.body;
    if (!email_or_phone || !password) return res.status(400).json({ error: 'Mungojnë kredencialet' });

    const r = await pool.query(`SELECT * FROM users WHERE email=$1 OR phone=$1 LIMIT 1`, [email_or_phone]);
    const user = r.rows[0];
    if (!user || !user.is_active) return res.status(401).json({ error: 'Kredenciale të pasakta' });

    const ok = await bcrypt.compare(password, user.password_hash);
    if (!ok) return res.status(401).json({ error: 'Kredenciale të pasakta' });

    const accessToken = signAccess(user);
    const refreshToken = signRefresh(user);
    res.json({
      accessToken,
      refreshToken,
      user: { id: user.id, full_name: user.full_name, role: user.role }
    });
  } catch (e) {
    console.error(e);
    res.status(500).json({ error: 'Server error' });
  }
});

app.post('/auth/refresh', (req, res) => {
  const { refreshToken } = req.body || {};
  if (!refreshToken) return res.status(400).json({ error: 'Missing refresh token' });
  try {
    const payload = jwt.verify(refreshToken, JWT_SECRET);
    if (payload.typ !== 'refresh') throw new Error('bad typ');
    res.json({ accessToken: jwt.sign({ sub: payload.sub }, JWT_SECRET, { expiresIn: ACCESS_TTL }) });
  } catch {
    res.status(401).json({ error: 'Invalid refresh token' });
  }
});

/* -------------------- Destinations -------------------- */
app.get('/destinations', auth, async (_req, res) => {
  const r = await pool.query(`SELECT id,name FROM destinations ORDER BY name`);
  res.json(r.rows);
});

app.post('/destinations', auth, requireRole('admin'), async (req, res) => {
  try {
    const { name } = req.body;
    if (!name?.trim()) return res.status(400).json({ error: 'Emri i destinacionit kërkohet' });
    const r = await pool.query(`INSERT INTO destinations(name) VALUES ($1) ON CONFLICT (name) DO NOTHING RETURNING id,name`, [name.trim()]);
    if (!r.rowCount) return res.status(200).json({ info: 'Ekziston' });
    res.status(201).json(r.rows[0]);
  } catch (e) {
    console.error(e);
    res.status(500).json({ error: 'Server error' });
  }
});

/* -------------------- Invoices -------------------- */
app.post('/invoices', auth, async (req, res) => {
  try {
    const u = req.user;
    const {
      customer_name,
      receiver_phone,
      sender_phone,
      item_details,
      destination_id,
      destination_text,
      weight_kg,
      is_paid
    } = req.body;

    if (!customer_name || !receiver_phone || !sender_phone || !item_details || weight_kg == null)
      return res.status(400).json({ error: 'Mungojnë fushat e detyrueshme' });

    const r = await pool.query(
      `INSERT INTO invoices
      (user_id, customer_name, receiver_phone, sender_phone, item_details,
       destination_id, destination_text, weight_kg, is_paid)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)
       RETURNING id, amount_lek, created_at`,
      [u.sub, customer_name, receiver_phone, sender_phone, item_details,
        destination_id || null, destination_text || null, weight_kg, !!is_paid]
    );

    res.status(201).json(r.rows[0]);
  } catch (e) {
    console.error(e);
    res.status(500).json({ error: 'Server error' });
  }
});

app.get('/invoices', auth, async (req, res) => {
  try {
    const { paid = 'all', search = '', dest, page = 1, limit = 20, mine } = req.query;
    const params = [];
    const where = [];

    if (paid === 'true') where.push(`is_paid = true`);
    else if (paid === 'false') where.push(`is_paid = false`);

    if (dest) { params.push(+dest); where.push(`destination_id = $${params.length}`); }

    if (search) {
      params.push(`%${search}%`);
      where.push(`(customer_name ILIKE $${params.length} OR receiver_phone ILIKE $${params.length} OR sender_phone ILIKE $${params.length} OR item_details ILIKE $${params.length})`);
    }

    if (mine === 'true' && req.user.role === 'employee') {
      params.push(req.user.sub);
      where.push(`user_id = $${params.length}`);
    }

    const whereSql = where.length ? `WHERE ${where.join(' AND ')}` : '';
    const pageNum = Math.max(1, parseInt(page));
    const lim = Math.min(100, Math.max(1, parseInt(limit)));
    const off = (pageNum - 1) * lim;

    params.push(lim); params.push(off);
    const r = await pool.query(
      `SELECT i.*, d.name AS destination_name
       FROM invoices i
       LEFT JOIN destinations d ON d.id = i.destination_id
       ${whereSql}
       ORDER BY i.created_at DESC
       LIMIT $${params.length-1} OFFSET $${params.length}`,
      params
    );
    res.json(r.rows);
  } catch (e) {
    console.error(e);
    res.status(500).json({ error: 'Server error' });
  }
});

app.get('/invoices/:id', auth, async (req, res) => {
  try {
    const id = +req.params.id;
    const r = await pool.query(
      `SELECT i.*, d.name AS destination_name FROM invoices i
       LEFT JOIN destinations d ON d.id = i.destination_id
       WHERE i.id = $1`, [id]
    );
    const inv = r.rows[0];
    if (!inv) return res.status(404).json({ error: 'Nuk u gjet' });
    if (req.user.role === 'employee' && inv.user_id !== req.user.sub) return res.status(403).json({ error: 'Forbidden' });
    res.json(inv);
  } catch (e) {
    console.error(e);
    res.status(500).json({ error: 'Server error' });
  }
});

app.patch('/invoices/:id', auth, async (req, res) => {
  try {
    const id = +req.params.id;
    const own = await pool.query(`SELECT user_id FROM invoices WHERE id=$1`, [id]);
    if (!own.rowCount) return res.status(404).json({ error: 'Nuk u gjet' });
    if (req.user.role === 'employee' && own.rows[0].user_id !== req.user.sub) return res.status(403).json({ error: 'Forbidden' });

    const allowed = ['customer_name','receiver_phone','sender_phone','item_details','destination_id','destination_text','weight_kg','is_paid'];
    const set = [];
    const values = [];
    Object.entries(req.body || {}).forEach(([k,v]) => {
      if (!allowed.includes(k)) return;
      values.push(v);
      set.push(`${k} = $${values.length}`);
    });
    if (!set.length) return res.status(400).json({ error: 'Asnjë fushë përditësimi' });

    values.push(id);
    const r = await pool.query(
      `UPDATE invoices SET ${set.join(', ')} WHERE id = $${values.length} RETURNING *`,
      values
    );
    res.json(r.rows[0]);
  } catch (e) {
    console.error(e);
    res.status(500).json({ error: 'Server error' });
  }
});

/* -------------------- Bootstrap admin -------------------- */
app.post('/bootstrap/admin', async (req, res) => {
  try {
    const { full_name, email, phone, password } = req.body;
    const c = await pool.query('SELECT 1 FROM users LIMIT 1');
    if (c.rowCount) return res.status(400).json({ error: 'Ka përdorues. Bootstrap jo i lejuar.' });
    const hash = await bcrypt.hash(password, BCRYPT_ROUNDS);
    const r = await pool.query(
      `INSERT INTO users(full_name,email,phone,password_hash,role)
       VALUES ($1,$2,$3,$4,'admin') RETURNING id,full_name,role`,
      [full_name || 'Admin', email || null, phone || null, hash]
    );
    res.status(201).json(r.rows[0]);
  } catch (e) {
    console.error(e);
    res.status(500).json({ error: 'Server error' });
  }
});

app.get('/health', (_req,res)=>res.json({ ok:true }));

const port = process.env.PORT || 8080;
app.listen(port, () => console.log(`API running on :${port}`));
