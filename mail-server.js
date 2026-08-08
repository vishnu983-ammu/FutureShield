/**
 * FutureShield — Webmail / SMTP notification microservice
 * ========================================================================
 * Sends Manager / Advisor payout emails via Nodemailer.
 * SMTP credentials can be set in Admin UI (stored in data/mail-smtp.json)
 * or via SMTP_* environment variables as fallback.
 *
 * Endpoints:
 *   GET  /api/mail/health
 *   GET  /api/mail/config      (Bearer) — masked SMTP settings
 *   PUT  /api/mail/config      (Bearer) — save SMTP settings (hot-reload)
 *   POST /api/mail/test        (Bearer) — verify + optional test email
 *   POST /api/mail/notify      (Bearer)
 *   POST /api/mail/send        (Bearer)
 *
 * Start: npm run start:mail  (default port 3004)
 */

"use strict";

const path = require("path");
try {
  require("dotenv").config({ path: path.join(__dirname, ".env") });
} catch (_) {}

const express = require("express");
const cors = require("cors");
const {
  smtpConfigured,
  sendMail,
  sendNotification,
  applySmtpConfig,
  verifySmtpConnection,
  publicSmtpConfig,
} = require("./scripts/mail-transport");

const PORT = parseInt(process.env.MAIL_PORT || "3004", 10);
const SECRET =
  process.env.MAIL_SECRET ||
  process.env.WA_SECRET ||
  "futureshield-mail-secret";

const app = express();
app.use(
  cors({
    origin: "*",
    methods: ["GET", "POST", "PUT", "OPTIONS"],
    allowedHeaders: ["Content-Type", "Authorization"],
  })
);
app.options("*", cors());
app.use(express.json({ limit: "1mb" }));

function requireAuth(req, res, next) {
  const auth = req.headers.authorization || "";
  const token = auth.startsWith("Bearer ") ? auth.slice(7) : "";
  if (!token || token !== SECRET) {
    return res.status(401).json({ error: "Unauthorized. Invalid or missing Bearer token." });
  }
  next();
}

app.get("/api/mail/health", (_req, res) => {
  const pub = publicSmtpConfig();
  res.json({
    ok: true,
    service: "futureshield-mail",
    port: PORT,
    smtpConfigured: smtpConfigured(),
    configSource: pub.source || null,
    updatedAt: pub.updatedAt || null,
  });
});

app.get("/api/mail/config", requireAuth, (_req, res) => {
  try {
    res.json({ ok: true, config: publicSmtpConfig() });
  } catch (err) {
    res.status(500).json({ ok: false, error: err.message || "Failed to load config" });
  }
});

app.put("/api/mail/config", requireAuth, (req, res) => {
  try {
    const config = applySmtpConfig(req.body || {});
    console.info("[Mail API] SMTP config saved · host=", config.host, "user=", config.user);
    res.json({
      ok: true,
      message: "SMTP configuration saved. Mail server will use these settings immediately.",
      config,
    });
  } catch (err) {
    const status = err.code === "VALIDATION" ? 400 : 500;
    console.warn("[Mail API] config save failed:", err.message);
    res.status(status).json({ ok: false, error: err.message || "Failed to save config" });
  }
});

/**
 * Body: { to?: string, verifyOnly?: boolean }
 * Verifies SMTP connection; optionally sends a test message to `to`.
 */
app.post("/api/mail/test", requireAuth, async (req, res) => {
  try {
    if (!smtpConfigured()) {
      return res.status(503).json({
        ok: false,
        error: "SMTP not configured. Save Mail Configuration first.",
      });
    }

    const verify = await verifySmtpConnection();
    if (!verify.ok) {
      return res.status(502).json({
        ok: false,
        error: verify.error || "SMTP connection verification failed",
        verified: false,
      });
    }

    const to = String(req.body?.to || "").trim();
    const verifyOnly = req.body?.verifyOnly === true || !to;

    if (verifyOnly) {
      return res.json({
        ok: true,
        verified: true,
        message: "SMTP connection verified successfully.",
      });
    }

    const brand = publicSmtpConfig().fromName || "Future Shield";
    const result = await sendMail({
      to,
      subject: `${brand} — SMTP test email`,
      text:
        `This is a test email from ${brand}.\n\n` +
        `If you received this, your Mail Configuration is working.\n\n` +
        `Sent at: ${new Date().toISOString()}`,
      html:
        `<p>This is a <strong>test email</strong> from <strong>${brand}</strong>.</p>` +
        `<p>If you received this, your Mail Configuration is working.</p>` +
        `<p style="color:#6b7280;font-size:12px">Sent at ${new Date().toLocaleString("en-IN")}</p>`,
    });

    if (!result.ok) {
      return res.status(502).json({
        ok: false,
        verified: true,
        error: result.error || "Test email failed to send",
      });
    }

    res.json({
      ok: true,
      verified: true,
      sent: true,
      messageId: result.messageId || "",
      message: `Test email sent to ${to}`,
    });
  } catch (err) {
    console.warn("[Mail API] test failed:", err && err.message);
    res.status(500).json({
      ok: false,
      error: err && err.message ? err.message : "Mail test failed",
    });
  }
});

app.post("/api/mail/notify", requireAuth, async (req, res) => {
  try {
    if (!smtpConfigured()) {
      console.warn("[Mail API] SMTP not configured — email skipped");
      return res.status(503).json({
        ok: false,
        error: "SMTP not configured. Save Mail Configuration in the admin panel.",
      });
    }

    const type = String(req.body?.type || "").trim();
    const payload = req.body?.payload && typeof req.body.payload === "object"
      ? req.body.payload
      : {};

    if (!type) {
      return res.status(400).json({ ok: false, error: "type is required" });
    }

    const results = [];

    if (type === "advisor_payout") {
      const advisorResult = await sendNotification("advisor_payout", payload);
      results.push({ type: "advisor_payout", ...advisorResult });

      if (
        payload.skipManagerNotice !== true &&
        String(payload.managerEmail || "").trim()
      ) {
        const notice = await sendNotification("manager_advisor_payout_notice", payload);
        results.push({ type: "manager_advisor_payout_notice", ...notice });
      }
    } else {
      const result = await sendNotification(type, payload);
      results.push({ type, ...result });
    }

    const anyOk = results.some((r) => r.ok);
    const allFailed = results.every((r) => !r.ok);

    res.status(allFailed ? 502 : 200).json({
      ok: anyOk,
      results,
    });
  } catch (err) {
    console.warn("[Mail API] notify failed:", err && err.message);
    res.status(500).json({
      ok: false,
      error: err && err.message ? err.message : "Mail notify failed",
    });
  }
});

app.post("/api/mail/send", requireAuth, async (req, res) => {
  try {
    if (!smtpConfigured()) {
      return res.status(503).json({
        ok: false,
        error: "SMTP not configured. Save Mail Configuration in the admin panel.",
      });
    }
    const { to, subject, text, html, cc, replyTo } = req.body || {};
    const result = await sendMail({ to, subject, text, html, cc, replyTo });
    res.status(result.ok ? 200 : 502).json(result);
  } catch (err) {
    console.warn("[Mail API] send failed:", err && err.message);
    res.status(500).json({
      ok: false,
      error: err && err.message ? err.message : "Mail send failed",
    });
  }
});

app.listen(PORT, () => {
  const pub = publicSmtpConfig();
  console.info(
    `[Mail] listening on http://localhost:${PORT} · SMTP ${
      smtpConfigured() ? "ready (" + (pub.source || "unknown") + ")" : "NOT configured"
    }`
  );
});
