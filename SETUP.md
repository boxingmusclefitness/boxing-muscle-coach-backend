# Boxing Muscle Coach — Setup Guide

This adds a private **Coach** app for managing your clients (payments + sessions),
plus automatic logging of JotForm bookings. It lives inside your existing website,
installs on your iPhone home screen like a real app, and is protected by a password
only you know.

- **Coach app URL:** `https://boxing-muscle-coach-frontend.vercel.app/coach`
- **Backend (Render):** handles the data + the JotForm webhook
- **Frontend (Vercel):** the app you open on your phone

Nothing here changes your existing marketing site or AI coach — that all stays the same.

---

## 1. Backend settings (Render)

Open your backend service on Render → **Environment** → add these variables:

| Variable | What to set it to | Why |
|---|---|---|
| `COACH_PASSWORD` | A password **you** choose (e.g. `BoxingMuscle2026!`) | This is the password you type to open the Coach app. Keep it private. |
| `JOTFORM_SECRET` | Any random word/phrase (e.g. `jf_7hkq92`) | A secret code added to the webhook URL so only JotForm can log bookings. |
| `DATA_DIR` | `/var/data` | Where your client data is stored (see step 2 — this keeps it safe). |

Your existing variables (`ANTHROPIC_API_KEY`, `GMAIL_APP_PASSWORD`, `ADMIN_KEY`) stay as they are.

After saving, Render redeploys automatically.

---

## 2. ⚠️ Keep your data safe — add a Render Disk (important)

By default, Render **wipes the file system every time it redeploys or restarts**.
Without a disk, your client list, payments and session counts would be lost on the
next deploy. To prevent that:

1. On Render, open your backend service → **Disks** → **Add Disk**.
2. Name: `coach-data` · **Mount Path:** `/var/data` · Size: 1 GB is plenty.
3. Save. (Render disks require the service to be on a paid instance — the cheapest
   Starter plan is enough, ~$7/month.)

That's it — the app is already set to store its database at `/var/data/coach.db`.

> Prefer to stay on the free tier? Tell me and I'll switch the storage to a free
> hosted database (e.g. Neon/Supabase Postgres) instead — a bit more setup but no
> monthly cost.

---

## 3. Frontend settings (Vercel)

Your Vercel project needs to know where the backend is. Open the Vercel project →
**Settings → Environment Variables**:

| Variable | Value |
|---|---|
| `VITE_API_URL` | Your Render backend URL, e.g. `https://boxing-muscle-coach-backend.onrender.com` |

Then **redeploy** the frontend (Deployments → ⋯ → Redeploy) so it picks up the value.
(If this variable already exists for your AI coach, you don't need to change it.)

---

## 4. Connect JotForm (auto-log bookings)

When someone books and pays through your JotForm, it will create/update the client
in the app and log the payment + 1 session automatically.

1. Open your form on JotForm → **Settings → Integrations** → search **Webhooks**.
2. Paste this URL (replace with your real backend URL and the `JOTFORM_SECRET` you set):

   ```
   https://boxing-muscle-coach-backend.onrender.com/api/jotform/webhook?key=YOUR_JOTFORM_SECRET
   ```

3. Click **Complete Integration**. Done.

**Test it:** submit your own form once. The booking should appear in the Coach app
within a few seconds. If the name/amount didn't map perfectly, that's normal —
JotForm field names vary between forms. Every raw submission is saved, so I can
fine-tune the mapping to *your* exact form. (You/I can inspect raw submissions at
`/api/coach/submissions`.)

---

## 5. Put it on your iPhone home screen

1. Open **Safari** (must be Safari) and go to:
   `https://boxing-muscle-coach-frontend.vercel.app/coach`
2. Log in once with your `COACH_PASSWORD`.
3. Tap the **Share** button (the square with an arrow) → **Add to Home Screen** → **Add**.
4. You'll get a red **BM** icon on your home screen. Tap it — it opens full-screen,
   no browser bars, just like an App Store app. It stays logged in.

---

## What the app does

- **Clients** — add anyone, with phone/email/notes. Tap a client for their page.
- **Payments** — log any amount (€) with a service label; running total per client
  and across everyone.
- **Sessions** — tap **+ / −** to add or remove sessions done at any time; quick
  **+5 / +10 / −5** buttons too.
- **History** — every payment and session change is listed and can be deleted/undone.
- **JotForm** — paid bookings land here automatically, tagged "JotForm".

## Questions / changes

Anything you want changed — extra fields, "sessions remaining" vs "done", outstanding
balance, exporting to a spreadsheet, SMS reminders — just ask.
