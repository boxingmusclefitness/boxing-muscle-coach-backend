require("dotenv").config({ override: true });
const express    = require("express");
const cors       = require("cors");
const fs         = require("fs");
const path       = require("path");
const nodemailer = require("nodemailer");
const multer     = require("multer");

const store            = require("./db");
const { extractLead }  = require("./jotform");

const app    = express();
const PORT   = process.env.PORT || 3000;
const upload = multer();

app.use(cors({ origin: "*" }));
app.use(express.json({ limit: "2mb" }));
app.use(express.urlencoded({ extended: true, limit: "2mb" }));

// ── EMAIL ─────────────────────────────────────────────────────────────────────
async function sendLeadEmail(lead) {
  if (!process.env.GMAIL_APP_PASSWORD) {
    console.log("[EMAIL] GMAIL_APP_PASSWORD not set — skipping email");
    return;
  }
  try {
    const mailer = nodemailer.createTransport({
      service: "gmail",
      auth: {
        user: "boxingmusclefitness@gmail.com",
        pass: process.env.GMAIL_APP_PASSWORD,
      },
    });
    await mailer.sendMail({
      from: '"Boxing Muscle AI" <boxingmusclefitness@gmail.com>',
      to:   "boxingmusclefitness@gmail.com",
      subject: `New Lead: ${lead.name}`,
      text: [
        "New lead from Boxing Muscle AI Coach:",
        "",
        `Name:       ${lead.name}`,
        `Email:      ${lead.email}`,
        `Phone:      ${lead.phone}`,
        `Goal:       ${lead.goal}`,
        `Experience: ${lead.experience}`,
        `Days/week:  ${lead.days}`,
        `Time:       ${lead.timestamp}`,
      ].join("\n"),
    });
    console.log(`[EMAIL] Sent notification for ${lead.email}`);
  } catch (err) {
    console.error("[EMAIL] Failed:", err.message);
  }
}

// ── LEADS ─────────────────────────────────────────────────────────────────────
const LEADS_FILE = path.join(__dirname, "leads.json");

function readLeads() {
  try { return JSON.parse(fs.readFileSync(LEADS_FILE, "utf8")); }
  catch { return []; }
}

function saveLead(lead) {
  const leads = readLeads();
  leads.push({ ...lead, timestamp: new Date().toISOString() });
  fs.writeFileSync(LEADS_FILE, JSON.stringify(leads, null, 2));
  console.log(`[LEAD] Saved: ${lead.name} - ${lead.email} - ${lead.phone}`);
}

function hasReceivedPlan(email, phone) {
  const leads = readLeads();
  return leads.some(l => l.email === email || l.phone === phone);
}

// ── ROUTES ────────────────────────────────────────────────────────────────────
app.get("/", (req, res) => res.json({ status: "Boxing Muscle Coach API live." }));

// Claude proxy
app.post("/api/chat", async (req, res) => {
  const { messages, system, max_tokens = 1000 } = req.body;
  if (!messages || !Array.isArray(messages))
    return res.status(400).json({ error: "messages array required" });
  try {
    const response = await fetch("https://api.anthropic.com/v1/messages", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "x-api-key": process.env.ANTHROPIC_API_KEY,
        "anthropic-version": "2023-06-01",
      },
      body: JSON.stringify({ model: "claude-sonnet-4-20250514", max_tokens, system, messages }),
    });
    const data = await response.json();
    res.json(data);
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: "API call failed" });
  }
});

// Pre-check before showing plan (duplicate check only)
app.post("/api/lead-check", (req, res) => {
  const { email, phone } = req.body;
  if (hasReceivedPlan(email, phone))
    return res.status(429).json({ error: "You already received your free plan. For a fully personalised program and 1-on-1 coaching with Petros, visit boxingmuscle.com." });
  res.json({ success: true });
});

// Save lead + send email
app.post("/api/lead", (req, res) => {
  const { name, email, phone, goal, experience, days } = req.body;
  if (!email || !email.includes("@"))
    return res.status(400).json({ error: "Valid email required." });
  if (!phone)
    return res.status(400).json({ error: "Phone required." });

  if (hasReceivedPlan(email, phone))
    return res.status(429).json({ error: "Already received a plan." });

  const lead = { name, email, phone, goal: goal || "", experience: experience || "", days: days || "" };
  saveLead(lead);
  sendLeadEmail(lead);
  res.json({ success: true });
});

// View leads
app.get("/api/leads", (req, res) => {
  if (req.query.key !== process.env.ADMIN_KEY)
    return res.status(401).json({ error: "Unauthorized" });
  res.json(readLeads());
});

// ════════════════════════════════════════════════════════════════════════════
//  COACH CLIENT MANAGER
// ════════════════════════════════════════════════════════════════════════════

// All /api/coach/* routes require the coach password, sent as the
// `x-coach-key` header (the app stores it after login).
function coachAuth(req, res, next) {
  const pass = process.env.COACH_PASSWORD;
  if (!pass) {
    return res.status(503).json({ error: "COACH_PASSWORD not configured on the server." });
  }
  const key = req.get("x-coach-key") || req.query.key;
  if (key !== pass) return res.status(401).json({ error: "Wrong password." });
  next();
}

// Login: verify the password so the app can store it.
app.post("/api/coach/login", (req, res) => {
  const pass = process.env.COACH_PASSWORD;
  if (!pass) return res.status(503).json({ error: "COACH_PASSWORD not configured on the server." });
  if ((req.body && req.body.password) !== pass) return res.status(401).json({ error: "Wrong password." });
  res.json({ ok: true });
});

// Dashboard stats
app.get("/api/coach/stats", coachAuth, (req, res) => res.json(store.stats()));

// Clients
app.get("/api/coach/clients", coachAuth, (req, res) => {
  res.json(store.listClients({ includeArchived: req.query.archived === "1" }));
});

app.post("/api/coach/clients", coachAuth, (req, res) => {
  const { name, email, phone, notes } = req.body || {};
  if (!name || !name.trim()) return res.status(400).json({ error: "Name required." });
  res.json(store.createClient({ name: name.trim(), email, phone, notes }));
});

app.get("/api/coach/clients/:id", coachAuth, (req, res) => {
  const c = store.getClientWithTransactions(req.params.id);
  if (!c) return res.status(404).json({ error: "Not found." });
  res.json(c);
});

app.patch("/api/coach/clients/:id", coachAuth, (req, res) => {
  const c = store.updateClient(req.params.id, req.body || {});
  if (!c) return res.status(404).json({ error: "Not found." });
  res.json(c);
});

// Add a payment (euros)
app.post("/api/coach/clients/:id/payment", coachAuth, (req, res) => {
  const { amount, service, note } = req.body || {};
  if (amount == null || isNaN(Number(amount)))
    return res.status(400).json({ error: "Valid amount required." });
  res.json(store.addPayment(req.params.id, { amount: Number(amount), service, note }));
});

// Adjust sessions done (+1, -1, or any integer delta)
app.post("/api/coach/clients/:id/session", coachAuth, (req, res) => {
  const { delta, note } = req.body || {};
  const d = delta == null ? 1 : Math.trunc(Number(delta));
  if (isNaN(d) || d === 0) return res.status(400).json({ error: "Non-zero integer delta required." });
  res.json(store.addSession(req.params.id, { delta: d, note }));
});

// Undo a single ledger entry
app.delete("/api/coach/transactions/:id", coachAuth, (req, res) => {
  const c = store.deleteTransaction(req.params.id);
  if (!c) return res.status(404).json({ error: "Not found." });
  res.json(c);
});

// Recent JotForm submissions (for auditing / debugging field mapping)
app.get("/api/coach/submissions", coachAuth, (req, res) => res.json(store.listSubmissions()));

// ── JOTFORM WEBHOOK ───────────────────────────────────────────────────────────
// Point your JotForm webhook here:
//   https://<your-backend>/api/jotform/webhook?key=YOUR_JOTFORM_SECRET
// It creates/updates the client and logs a payment for the booked service.
app.post("/api/jotform/webhook", upload.any(), (req, res) => {
  if (process.env.JOTFORM_SECRET && req.query.key !== process.env.JOTFORM_SECRET) {
    return res.status(401).json({ error: "Unauthorized" });
  }
  try {
    const body = req.body || {};
    const lead = extractLead(body);
    store.saveSubmission(body, { matched: false }); // always keep the raw copy

    // Find existing client by email/phone, else create a new one.
    let client = store.findClientByContact({ email: lead.email, phone: lead.phone });
    if (!client) {
      client = store.createClient({
        name:  lead.name,
        email: lead.email,
        phone: lead.phone,
        notes: lead.appointment ? `First booking: ${lead.appointment}` : "",
      });
    }

    const noteParts = ["Booked via JotForm"];
    if (lead.appointment) noteParts.push(lead.appointment);
    const note = noteParts.join(" · ");

    // Log the payment if an amount came through.
    if (lead.amount > 0) {
      store.addPayment(client.id, {
        amount:  lead.amount,
        service: lead.service || "Booking",
        note,
        source:  "jotform",
      });
    }
    // Credit one session for the booking.
    store.addSession(client.id, {
      delta:  1,
      note:   lead.service ? `${lead.service} — ${note}` : note,
      source: "jotform",
    });

    console.log(`[JOTFORM] Booking logged: ${lead.name} €${lead.amount} ${lead.service}`);
    res.json({ success: true });
  } catch (err) {
    console.error("[JOTFORM] Failed:", err);
    // Still 200 so JotForm doesn't retry forever; raw copy is already saved.
    res.status(200).json({ success: false, error: err.message });
  }
});

app.listen(PORT, () => console.log(`Boxing Muscle API running on port ${PORT}`));
