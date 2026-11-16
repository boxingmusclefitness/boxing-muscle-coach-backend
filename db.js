// ── DATABASE ────────────────────────────────────────────────────────────────
// SQLite storage for the Coach client-manager.
//
// IMPORTANT (persistence on Render): by default the database lives in ./data,
// which on Render's free tier is WIPED on every redeploy/restart. To keep your
// client data safe, attach a Render Persistent Disk (e.g. mounted at /var/data)
// and set the env var  DATA_DIR=/var/data  . See SETUP.md.

const fs   = require("fs");
const path = require("path");
const Database = require("better-sqlite3");

const DATA_DIR = process.env.DATA_DIR || path.join(__dirname, "data");
fs.mkdirSync(DATA_DIR, { recursive: true });

const DB_PATH = path.join(DATA_DIR, "coach.db");
const db = new Database(DB_PATH);
db.pragma("journal_mode = WAL");

db.exec(`
  CREATE TABLE IF NOT EXISTS clients (
    id          TEXT PRIMARY KEY,
    name        TEXT NOT NULL,
    email       TEXT,
    phone       TEXT,
    notes       TEXT DEFAULT '',
    archived    INTEGER DEFAULT 0,
    created_at  TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS transactions (
    id           TEXT PRIMARY KEY,
    client_id    TEXT NOT NULL,
    type         TEXT NOT NULL,          -- 'payment' | 'session'
    amount_cents INTEGER DEFAULT 0,      -- payments only (euros * 100)
    sessions     INTEGER DEFAULT 0,      -- session adjustments: +1, -1, +10 ...
    service      TEXT DEFAULT '',
    note         TEXT DEFAULT '',
    source       TEXT DEFAULT 'manual',  -- 'manual' | 'jotform'
    created_at   TEXT NOT NULL,
    FOREIGN KEY (client_id) REFERENCES clients(id) ON DELETE CASCADE
  );

  CREATE TABLE IF NOT EXISTS jotform_submissions (
    id         TEXT PRIMARY KEY,
    raw        TEXT NOT NULL,
    matched    INTEGER DEFAULT 0,        -- 1 if we mapped it to a client
    client_id  TEXT,
    created_at TEXT NOT NULL
  );

  CREATE INDEX IF NOT EXISTS idx_tx_client ON transactions(client_id);
`);

const now = () => new Date().toISOString();
const uid = () =>
  Date.now().toString(36) + Math.random().toString(36).slice(2, 10);

// ── CLIENTS ───────────────────────────────────────────────────────────────────
function createClient({ name, email = "", phone = "", notes = "" }) {
  const id = uid();
  db.prepare(
    `INSERT INTO clients (id, name, email, phone, notes, created_at)
     VALUES (?, ?, ?, ?, ?, ?)`
  ).run(id, name, email, phone, notes, now());
  return getClient(id);
}

function updateClient(id, fields) {
  const allowed = ["name", "email", "phone", "notes", "archived"];
  const sets = [];
  const vals = [];
  for (const key of allowed) {
    if (key in fields) {
      sets.push(`${key} = ?`);
      vals.push(fields[key]);
    }
  }
  if (!sets.length) return getClient(id);
  vals.push(id);
  db.prepare(`UPDATE clients SET ${sets.join(", ")} WHERE id = ?`).run(...vals);
  return getClient(id);
}

// A client row enriched with computed totals.
function summarize(row) {
  if (!row) return null;
  const agg = db
    .prepare(
      `SELECT
         COALESCE(SUM(CASE WHEN type='payment' THEN amount_cents END), 0) AS paid_cents,
         COALESCE(SUM(CASE WHEN type='session' THEN sessions END), 0)     AS sessions_done,
         MAX(created_at)                                                  AS last_activity
       FROM transactions WHERE client_id = ?`
    )
    .get(row.id);
  return {
    ...row,
    archived: !!row.archived,
    paid: (agg.paid_cents || 0) / 100,
    sessionsDone: agg.sessions_done || 0,
    lastActivity: agg.last_activity || row.created_at,
  };
}

function getClient(id) {
  const row = db.prepare(`SELECT * FROM clients WHERE id = ?`).get(id);
  return summarize(row);
}

function listClients({ includeArchived = false } = {}) {
  const rows = db
    .prepare(
      `SELECT * FROM clients ${includeArchived ? "" : "WHERE archived = 0"}
       ORDER BY name COLLATE NOCASE ASC`
    )
    .all();
  return rows.map(summarize);
}

function getClientWithTransactions(id) {
  const client = getClient(id);
  if (!client) return null;
  const transactions = db
    .prepare(`SELECT * FROM transactions WHERE client_id = ? ORDER BY created_at DESC`)
    .all(id)
    .map((t) => ({ ...t, amount: t.amount_cents / 100 }));
  return { ...client, transactions };
}

// Find an existing client by email (preferred) or phone, case-insensitive.
function findClientByContact({ email, phone }) {
  if (email) {
    const r = db
      .prepare(`SELECT * FROM clients WHERE lower(email) = lower(?) LIMIT 1`)
      .get(email);
    if (r) return summarize(r);
  }
  if (phone) {
    const digits = String(phone).replace(/\D/g, "");
    if (digits.length >= 6) {
      const r = db
        .prepare(
          `SELECT * FROM clients
           WHERE replace(replace(replace(replace(phone,' ',''),'-',''),'(',''),')','') LIKE ?
           LIMIT 1`
        )
        .get(`%${digits.slice(-9)}%`);
      if (r) return summarize(r);
    }
  }
  return null;
}

// ── TRANSACTIONS ────────────────────────────────────────────────────────────
function addPayment(clientId, { amount = 0, service = "", note = "", source = "manual" }) {
  const id = uid();
  db.prepare(
    `INSERT INTO transactions (id, client_id, type, amount_cents, service, note, source, created_at)
     VALUES (?, ?, 'payment', ?, ?, ?, ?, ?)`
  ).run(id, clientId, Math.round(Number(amount) * 100), service, note, source, now());
  return getClientWithTransactions(clientId);
}

function addSession(clientId, { delta = 1, note = "", source = "manual" }) {
  const id = uid();
  db.prepare(
    `INSERT INTO transactions (id, client_id, type, sessions, note, source, created_at)
     VALUES (?, ?, 'session', ?, ?, ?, ?)`
  ).run(id, clientId, Math.trunc(Number(delta)), note, source, now());
  return getClientWithTransactions(clientId);
}

function deleteTransaction(txId) {
  const tx = db.prepare(`SELECT client_id FROM transactions WHERE id = ?`).get(txId);
  if (!tx) return null;
  db.prepare(`DELETE FROM transactions WHERE id = ?`).run(txId);
  return getClientWithTransactions(tx.client_id);
}

// ── STATS ─────────────────────────────────────────────────────────────────────
function stats() {
  const t = db
    .prepare(
      `SELECT
         COALESCE(SUM(CASE WHEN type='payment' THEN amount_cents END),0) AS paid_cents,
         COALESCE(SUM(CASE WHEN type='session' THEN sessions END),0)     AS sessions
       FROM transactions`
    )
    .get();
  const clientCount = db
    .prepare(`SELECT COUNT(*) AS n FROM clients WHERE archived = 0`)
    .get().n;
  return {
    totalPaid: (t.paid_cents || 0) / 100,
    totalSessions: t.sessions || 0,
    activeClients: clientCount,
  };
}

// ── JOTFORM ─────────────────────────────────────────────────────────────────
function saveSubmission(raw, { matched = false, clientId = null } = {}) {
  const id = uid();
  db.prepare(
    `INSERT INTO jotform_submissions (id, raw, matched, client_id, created_at)
     VALUES (?, ?, ?, ?, ?)`
  ).run(id, JSON.stringify(raw), matched ? 1 : 0, clientId, now());
  return id;
}

function listSubmissions(limit = 50) {
  return db
    .prepare(`SELECT * FROM jotform_submissions ORDER BY created_at DESC LIMIT ?`)
    .all(limit)
    .map((s) => ({ ...s, matched: !!s.matched, raw: JSON.parse(s.raw) }));
}

module.exports = {
  db,
  DB_PATH,
  createClient,
  updateClient,
  getClient,
  listClients,
  getClientWithTransactions,
  findClientByContact,
  addPayment,
  addSession,
  deleteTransaction,
  stats,
  saveSubmission,
  listSubmissions,
};
