// ── JOTFORM PARSER ────────────────────────────────────────────────────────────
// JotForm webhooks POST multipart/form-data. The useful payload is usually a
// `rawRequest` field containing a URL-encoded JSON blob of all answers, keyed
// by question id (e.g. "q3_name", "q10_myProducts"). Field names differ between
// forms, so this does best-effort extraction. Every raw submission is also
// stored verbatim so mapping can be refined after seeing a real booking.

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

function flatten(obj, out = {}, prefix = "") {
  if (obj && typeof obj === "object" && !Array.isArray(obj)) {
    for (const [k, v] of Object.entries(obj)) {
      const key = prefix ? `${prefix}.${k}` : k;
      if (v && typeof v === "object") flatten(v, out, key);
      else out[key] = v;
    }
  } else {
    out[prefix] = obj;
  }
  return out;
}

// Merge rawRequest JSON (if any) with the top-level body fields.
function normalize(body = {}) {
  let merged = { ...body };
  if (typeof body.rawRequest === "string") {
    try {
      merged = { ...merged, ...JSON.parse(body.rawRequest) };
    } catch {
      /* ignore malformed rawRequest */
    }
  } else if (body.rawRequest && typeof body.rawRequest === "object") {
    merged = { ...merged, ...body.rawRequest };
  }
  return merged;
}

function extractName(data) {
  // Prefer a field whose key mentions "name".
  for (const [k, v] of Object.entries(data)) {
    if (!/name/i.test(k)) continue;
    if (v && typeof v === "object") {
      const parts = [v.first, v.middle, v.last].filter(Boolean);
      if (parts.length) return parts.join(" ").trim();
    }
    if (typeof v === "string" && v.trim() && !EMAIL_RE.test(v.trim())) {
      return v.trim();
    }
  }
  return "";
}

function extractEmail(data) {
  for (const v of Object.values(data)) {
    if (typeof v === "string" && EMAIL_RE.test(v.trim())) return v.trim();
  }
  return "";
}

function extractPhone(data) {
  for (const [k, v] of Object.entries(data)) {
    if (v && typeof v === "object" && v.full) return String(v.full).trim();
    if (/phone|mobile|tel|number/i.test(k)) {
      if (typeof v === "string" && v.replace(/\D/g, "").length >= 6) return v.trim();
      if (v && typeof v === "object") {
        const joined = Object.values(v).join(" ").trim();
        if (joined.replace(/\D/g, "").length >= 6) return joined;
      }
    }
  }
  // Fallback: any string that looks like a phone number.
  for (const v of Object.values(data)) {
    if (typeof v === "string" && /^[+\d][\d\s().-]{6,}$/.test(v.trim())) return v.trim();
  }
  return "";
}

// Pull "€50", "EUR 50.00", "50.00" etc. out of a string.
function parseMoney(str) {
  if (typeof str !== "string") return null;
  const m = str.match(/(\d+(?:[.,]\d{1,2})?)/);
  if (!m) return null;
  return parseFloat(m[1].replace(",", "."));
}

// JotForm payment fields serialize to a `paymentArray` JSON string like:
// {"product":["Boxing Session (Amount: € 50.00)"],"currency":"EUR","total":"50.00"}
function extractPayment(data) {
  let amount = 0;
  let service = "";

  for (const [k, v] of Object.entries(data)) {
    if (/paymentarray|products?/i.test(k)) {
      let pa = v;
      if (typeof v === "string") {
        try { pa = JSON.parse(v); } catch { pa = null; }
      }
      if (pa && typeof pa === "object") {
        if (pa.total) amount = parseMoney(String(pa.total)) || amount;
        const prod = Array.isArray(pa.product) ? pa.product[0] : pa.product;
        if (prod) {
          service = String(prod).replace(/\s*\(amount:.*\)/i, "").trim();
          if (!amount) amount = parseMoney(String(prod)) || 0;
        }
      }
    }
  }

  // Fallback: look for amount/price/total/service-ish fields.
  if (!amount) {
    for (const [k, v] of Object.entries(data)) {
      if (/amount|price|total|paid|cost|fee/i.test(k)) {
        const m = parseMoney(typeof v === "string" ? v : String(v));
        if (m) { amount = m; break; }
      }
    }
  }
  if (!service) {
    for (const [k, v] of Object.entries(data)) {
      if (/service|session|appointment|package|type|coaching|booking/i.test(k) && typeof v === "string" && v.trim()) {
        service = v.trim();
        break;
      }
    }
  }
  return { amount, service };
}

function extractAppointment(data) {
  for (const [k, v] of Object.entries(data)) {
    if (/appointment|datetime|date|slot|time/i.test(k)) {
      if (v && typeof v === "object") {
        const joined = Object.values(v).filter(Boolean).join(" ").trim();
        if (joined) return joined;
      }
      if (typeof v === "string" && v.trim()) return v.trim();
    }
  }
  return "";
}

// Returns { name, email, phone, service, amount, appointment, flat }.
function extractLead(body) {
  const data = normalize(body);
  const flat = flatten(data);
  const { amount, service } = extractPayment(data);
  return {
    name: extractName(data) || "Unknown (JotForm)",
    email: extractEmail(data),
    phone: extractPhone(data),
    service: service || "",
    amount: amount || 0,
    appointment: extractAppointment(data),
    flat,
  };
}

module.exports = { extractLead, normalize, flatten };
