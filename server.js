'use strict';

const express = require('express');
const path = require('path');
const crypto = require('crypto');
const { Pool } = require('pg');

const PORT = process.env.PORT || 3000;
const DATABASE_URL = process.env.DATABASE_URL;
const IP_SALT = process.env.IP_SALT || 'una-amistad-navidena';

if (!DATABASE_URL) {
  console.error('❌ Falta la variable de entorno DATABASE_URL');
  process.exit(1);
}

// SSL para Neon, URLs externas de Render o cualquier URL con sslmode=require.
// La URL interna de Render no usa SSL.
const useSSL =
  process.env.PGSSL === 'require' || /\.render\.com|neon\.tech|sslmode=require/.test(DATABASE_URL);
const pool = new Pool({
  connectionString: DATABASE_URL,
  ssl: useSSL ? { rejectUnauthorized: false } : false,
  max: 5,
});

async function initDb() {
  await pool.query(`
    CREATE TABLE IF NOT EXISTS groups (
      id          SERIAL PRIMARY KEY,
      slug        TEXT UNIQUE NOT NULL,
      name        TEXT NOT NULL,
      budget      TEXT,
      event_date  TEXT,
      admin_token TEXT NOT NULL,
      created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
    );
    CREATE TABLE IF NOT EXISTS participants (
      id          SERIAL PRIMARY KEY,
      group_id    INT NOT NULL REFERENCES groups(id) ON DELETE CASCADE,
      name        TEXT NOT NULL,
      target_id   INT REFERENCES participants(id),
      claimed_ip  TEXT,
      claimed_at  TIMESTAMPTZ
    );
    CREATE INDEX IF NOT EXISTS participants_group_idx ON participants(group_id);
    CREATE UNIQUE INDEX IF NOT EXISTS participants_group_ip_uq
      ON participants(group_id, claimed_ip) WHERE claimed_ip IS NOT NULL;
  `);
}

// ---------- utilidades ----------
const randomSlug = () => crypto.randomBytes(6).toString('base64url');
const randomToken = () => crypto.randomBytes(24).toString('hex');

// Identifica el dispositivo con una cookie persistente (1 año).
// Se guarda solo un hash en la columna claimed_ip (nombre histórico; ya no guarda IPs).
const DEVICE_COOKIE = 'aan_device';
function deviceKey(req, res) {
  const m = new RegExp('(?:^|;\\s*)' + DEVICE_COOKIE + '=([a-f0-9]{32})').exec(req.headers.cookie || '');
  let id = m && m[1];
  if (!id) {
    id = crypto.randomBytes(16).toString('hex');
    res.cookie(DEVICE_COOKIE, id, {
      httpOnly: true,
      sameSite: 'lax',
      secure: req.secure,
      maxAge: 365 * 24 * 60 * 60 * 1000,
    });
    req.headers.cookie = (req.headers.cookie ? req.headers.cookie + '; ' : '') + `${DEVICE_COOKIE}=${id}`;
  }
  return crypto.createHash('sha256').update(IP_SALT + ':' + id).digest('hex');
}

function shuffle(arr) {
  const a = arr.slice();
  for (let i = a.length - 1; i > 0; i--) {
    const j = crypto.randomInt(i + 1);
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

function safeEqual(a, b) {
  const ba = Buffer.from(String(a || ''));
  const bb = Buffer.from(String(b || ''));
  return ba.length === bb.length && crypto.timingSafeEqual(ba, bb);
}

const clean = (s, max) => String(s || '').replace(/\s+/g, ' ').trim().slice(0, max);

// ---------- app ----------
const app = express();
app.set('trust proxy', true);
app.disable('x-powered-by');
app.use(express.json({ limit: '20kb' }));
app.use(express.static(path.join(__dirname, 'public'), { maxAge: '1h', index: false }));

const page = (file) => (req, res) => res.sendFile(path.join(__dirname, 'public', file));
app.get('/', page('index.html'));
app.get('/g/:slug', page('group.html'));
app.get('/admin/:slug', page('admin.html'));
app.get('/health', (req, res) => res.json({ ok: true }));

// Crear un grupo y hacer el sorteo
app.post('/api/groups', async (req, res) => {
  const name = clean(req.body.name, 60) || 'Una Amistad Navideña';
  const budget = clean(req.body.budget, 40) || null;
  const eventDate = clean(req.body.eventDate, 40) || null;
  const rawNames = Array.isArray(req.body.names) ? req.body.names : [];
  const names = [];
  const seen = new Set();
  for (const n of rawNames) {
    const c = clean(n, 40);
    if (!c) continue;
    const key = c.toLocaleLowerCase('es');
    if (seen.has(key)) return res.status(400).json({ error: `El nombre "${c}" está repetido.` });
    seen.add(key);
    names.push(c);
  }
  if (names.length < 3) return res.status(400).json({ error: 'Necesitas al menos 3 participantes.' });
  if (names.length > 100) return res.status(400).json({ error: 'Máximo 100 participantes.' });

  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const slug = randomSlug();
    const adminToken = randomToken();
    const g = await client.query(
      'INSERT INTO groups (slug, name, budget, event_date, admin_token) VALUES ($1,$2,$3,$4,$5) RETURNING id',
      [slug, name, budget, eventDate, adminToken]
    );
    const groupId = g.rows[0].id;
    const ins = await client.query(
      'INSERT INTO participants (group_id, name) SELECT $1, unnest($2::text[]) RETURNING id',
      [groupId, names]
    );
    // Un solo ciclo aleatorio: nadie se toca a sí mismo y todos dan y reciben uno.
    const ids = shuffle(ins.rows.map((r) => r.id));
    const targets = ids.map((_, i) => ids[(i + 1) % ids.length]);
    await client.query(
      `UPDATE participants p SET target_id = v.t
         FROM (SELECT unnest($1::int[]) AS id, unnest($2::int[]) AS t) v
        WHERE p.id = v.id`,
      [ids, targets]
    );
    await client.query('COMMIT');
    res.json({ slug, adminToken });
  } catch (e) {
    await client.query('ROLLBACK').catch(() => {});
    console.error(e);
    res.status(500).json({ error: 'No se pudo crear el sorteo.' });
  } finally {
    client.release();
  }
});

async function findGroup(slug) {
  const r = await pool.query('SELECT * FROM groups WHERE slug = $1', [slug]);
  return r.rows[0];
}

async function myResult(groupId, ipHash) {
  const r = await pool.query(
    `SELECT p.name, t.name AS target
       FROM participants p JOIN participants t ON t.id = p.target_id
      WHERE p.group_id = $1 AND p.claimed_ip = $2`,
    [groupId, ipHash]
  );
  return r.rows[0] || null;
}

// Datos públicos del grupo
app.get('/api/groups/:slug', async (req, res) => {
  try {
    const g = await findGroup(req.params.slug);
    if (!g) return res.status(404).json({ error: 'Este sorteo no existe.' });
    const p = await pool.query(
      'SELECT id, name, claimed_ip IS NOT NULL AS taken FROM participants WHERE group_id = $1 ORDER BY name',
      [g.id]
    );
    res.json({
      name: g.name,
      budget: g.budget,
      eventDate: g.event_date,
      participants: p.rows,
      mine: await myResult(g.id, deviceKey(req, res)),
    });
  } catch (e) {
    console.error(e);
    res.status(500).json({ error: 'Error del servidor.' });
  }
});

// Descubrir amiga secreta (1 vez por dispositivo)
app.post('/api/groups/:slug/claim', async (req, res) => {
  try {
    const g = await findGroup(req.params.slug);
    if (!g) return res.status(404).json({ error: 'Este sorteo no existe.' });
    const devKey = deviceKey(req, res);
    const already = await myResult(g.id, devKey);
    if (already) return res.status(409).json({ error: 'Ya descubriste a tu amiga secreta 💝', mine: already });

    const pid = parseInt(req.body.participantId, 10);
    if (!pid) return res.status(400).json({ error: 'Elige tu nombre.' });

    const r = await pool.query(
      `UPDATE participants p SET claimed_ip = $3, claimed_at = now()
         FROM participants t
        WHERE p.id = $1 AND p.group_id = $2 AND p.claimed_ip IS NULL AND t.id = p.target_id
        RETURNING p.name, t.name AS target`,
      [pid, g.id, devKey]
    );
    if (!r.rows[0]) return res.status(409).json({ error: 'Ese nombre ya fue elegido por otra persona.' });
    res.json({ mine: r.rows[0] });
  } catch (e) {
    if (e.code === '23505') {
      const g = await findGroup(req.params.slug);
      return res.status(409).json({ error: 'Ya descubriste a tu amiga secreta 💝', mine: await myResult(g.id, deviceKey(req, res)) });
    }
    console.error(e);
    res.status(500).json({ error: 'Error del servidor.' });
  }
});

// ---------- administración ----------
async function adminGroup(req, res) {
  const g = await findGroup(req.params.slug);
  const token = req.query.token || req.body?.token;
  if (!g || !safeEqual(token, g.admin_token)) {
    res.status(403).json({ error: 'Enlace de administración inválido.' });
    return null;
  }
  return g;
}

app.get('/api/admin/:slug', async (req, res) => {
  try {
    const g = await adminGroup(req, res);
    if (!g) return;
    const p = await pool.query(
      'SELECT id, name, claimed_at FROM participants WHERE group_id = $1 ORDER BY name',
      [g.id]
    );
    res.json({ name: g.name, slug: g.slug, budget: g.budget, eventDate: g.event_date, participants: p.rows });
  } catch (e) {
    console.error(e);
    res.status(500).json({ error: 'Error del servidor.' });
  }
});

// Liberar un nombre (por si alguien lo eligió por error o comparten wifi)
app.post('/api/admin/:slug/reset', async (req, res) => {
  try {
    const g = await adminGroup(req, res);
    if (!g) return;
    await pool.query(
      'UPDATE participants SET claimed_ip = NULL, claimed_at = NULL WHERE id = $1 AND group_id = $2',
      [parseInt(req.body.participantId, 10), g.id]
    );
    res.json({ ok: true });
  } catch (e) {
    console.error(e);
    res.status(500).json({ error: 'Error del servidor.' });
  }
});

initDb()
  .then(() => app.listen(PORT, () => console.log(`🎄 Una Amistad Navideña en http://localhost:${PORT}`)))
  .catch((e) => {
    console.error('No se pudo inicializar la base de datos:', e);
    process.exit(1);
  });
