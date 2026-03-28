require("dotenv").config({ override: true });
const express    = require("express");
const cors       = require("cors");
const fs         = require("fs");
const path       = require("path");
const nodemailer = require("nodemailer");

const app  = express();
const PORT = process.env.PORT || 3000;

app.use(cors({ origin: "*" }));
app.use(express.json());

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

app.listen(PORT, () => console.log(`Boxing Muscle API running on port ${PORT}`));
