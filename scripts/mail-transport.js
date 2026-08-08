/**
 * FutureShield — SMTP / webmail transport (Nodemailer)
 * Loads credentials from data/mail-smtp.json (UI-saved) with .env fallback.
 */
"use strict";

const nodemailer = require("nodemailer");
const {
  loadSmtpConfig,
  saveSmtpConfig,
  publicSmtpConfig,
} = require("./mail-config-store");

let _transporter = null;
let _transporterKey = "";

function configFingerprint(cfg) {
  return [
    cfg.host,
    cfg.port,
    cfg.secure ? "1" : "0",
    cfg.user,
    cfg.pass ? "yes" : "no",
    cfg.from,
    cfg.fromName,
    cfg.tlsRejectUnauthorized === false ? "0" : "1",
  ].join("|");
}

function smtpConfigured() {
  const cfg = loadSmtpConfig();
  return !!(cfg.host && cfg.user && cfg.pass);
}

function getFromAddress(cfg) {
  const c = cfg || loadSmtpConfig();
  const from = String(c.from || "").trim();
  if (from) {
    if (c.fromName && !from.includes("<")) {
      return `"${c.fromName}" <${from}>`;
    }
    return from;
  }
  const user = String(c.user || "").trim();
  const name = String(c.fromName || "Future Shield").trim();
  return name && user ? `"${name}" <${user}>` : user;
}

function invalidateTransporter() {
  _transporter = null;
  _transporterKey = "";
}

function getTransporter() {
  const cfg = loadSmtpConfig();
  if (!cfg.host || !cfg.user || !cfg.pass) {
    throw new Error(
      "SMTP not configured. Save Mail Configuration in Admin → System Configuration, or set SMTP_* in .env"
    );
  }

  const key = configFingerprint(cfg);
  if (_transporter && _transporterKey === key) return _transporter;

  const port = parseInt(cfg.port || 587, 10) || 587;
  const secure = !!cfg.secure || port === 465;

  _transporter = nodemailer.createTransport({
    host: String(cfg.host).trim(),
    port,
    secure,
    auth: {
      user: String(cfg.user).trim(),
      pass: String(cfg.pass).trim(),
    },
    tls: {
      rejectUnauthorized: cfg.tlsRejectUnauthorized !== false,
    },
  });
  _transporterKey = key;
  return _transporter;
}

/**
 * Persist UI-posted SMTP settings and refresh the live transporter.
 */
function applySmtpConfig(body) {
  const saved = saveSmtpConfig(body);
  invalidateTransporter();
  // Warm transporter so bad credentials fail early on next send/verify
  try {
    getTransporter();
  } catch (_) { /* ignore until send */ }
  return publicSmtpConfig(saved);
}

async function verifySmtpConnection() {
  try {
    if (!smtpConfigured()) {
      return { ok: false, error: "SMTP not configured" };
    }
    const transporter = getTransporter();
    await transporter.verify();
    return { ok: true };
  } catch (err) {
    const message = err && (err.message || String(err));
    console.warn("[Mail] SMTP verify failed:", message);
    return { ok: false, error: message };
  }
}

/**
 * Send a plain/HTML email via configured webmail SMTP.
 * @returns {Promise<{ ok: boolean, messageId?: string, error?: string }>}
 */
async function sendMail({ to, subject, text, html, cc, replyTo }) {
  try {
    const recipients = Array.isArray(to) ? to.filter(Boolean) : [to].filter(Boolean);
    if (!recipients.length) {
      console.warn("[Mail] skipped — no recipient");
      return { ok: false, error: "No recipient" };
    }

    const cfg = loadSmtpConfig();
    const transporter = getTransporter();
    const info = await transporter.sendMail({
      from: getFromAddress(cfg),
      to: recipients.join(", "),
      cc: cc || undefined,
      replyTo: replyTo || undefined,
      subject: subject || "(no subject)",
      text: text || "",
      html: html || undefined,
    });

    console.info("[Mail] sent →", recipients.join(", "), info.messageId || "");
    return { ok: true, messageId: info.messageId || "" };
  } catch (err) {
    const message = err && (err.message || String(err));
    console.warn("[Mail] delivery failed:", message);
    invalidateTransporter();
    return { ok: false, error: message };
  }
}

function formatInr(n) {
  const num = Number(n) || 0;
  try {
    return "₹" + num.toLocaleString("en-IN", { maximumFractionDigits: 2 });
  } catch (_) {
    return "₹" + String(num);
  }
}

function formatDate(value) {
  if (!value) return new Date().toLocaleString("en-IN");
  const d = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(d.getTime())) return new Date().toLocaleString("en-IN");
  return d.toLocaleString("en-IN", {
    day: "2-digit",
    month: "short",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
}

function companyName() {
  const cfg = loadSmtpConfig();
  return String(
    cfg.fromName || process.env.SMTP_FROM_NAME || process.env.COMPANY_NAME || "Future Shield"
  ).trim();
}

function wrapHtml(title, bodyHtml) {
  const brand = companyName();
  return `<!DOCTYPE html><html><body style="font-family:Segoe UI,Arial,sans-serif;color:#1f2937;line-height:1.5;background:#f8fafc;padding:24px">
  <div style="max-width:560px;margin:0 auto;background:#fff;border:1px solid #e5e7eb;border-radius:12px;padding:28px">
    <p style="margin:0 0 4px;font-size:12px;letter-spacing:.08em;text-transform:uppercase;color:#6366f1;font-weight:700">${brand}</p>
    <h1 style="margin:0 0 16px;font-size:20px;color:#111827">${title}</h1>
    ${bodyHtml}
    <p style="margin:24px 0 0;font-size:12px;color:#9ca3af">This message was sent automatically by ${brand}. Please do not reply unless instructed.</p>
  </div></body></html>`;
}

async function sendNotification(type, payload = {}) {
  const brand = companyName();

  switch (type) {
    case "manager_welcome": {
      const email = String(payload.email || "").trim();
      const name = payload.name || "Manager";
      const subject = `Welcome to ${brand} — your manager account`;
      const text =
        `Hello ${name},\n\nYour manager account has been created.\n\n` +
        `Username: ${payload.username || ""}\nPassword: ${payload.password || ""}\n` +
        `Mobile: ${payload.mobile || payload.phone || ""}\n` +
        `Dashboard: ${payload.dashboardUrl || ""}\n\n` +
        `Please sign in and change your password after first login.\n\n— ${brand}`;
      const html = wrapHtml("Your manager account is ready", `
        <p>Hello <strong>${name}</strong>,</p>
        <p>Your manager account has been created on ${brand}.</p>
        <ul>
          <li><strong>Username:</strong> ${payload.username || ""}</li>
          <li><strong>Password:</strong> ${payload.password || ""}</li>
          <li><strong>Mobile:</strong> ${payload.mobile || payload.phone || ""}</li>
          <li><strong>Employee ID:</strong> ${payload.empId || ""}</li>
        </ul>
        <p><a href="${payload.dashboardUrl || "#"}">Open dashboard</a></p>`);
      return sendMail({ to: email, subject, text, html });
    }

    case "customer_thanks": {
      const email = String(payload.email || "").trim();
      if (!email) return { ok: false, error: "No customer email" };
      const customerName = payload.customerName || "Customer";
      const product = payload.productCategory || payload.product || "";
      const premium = formatInr(payload.premiumAmount);
      const subject = `Thank You for choosing ${brand}`;
      const text =
        `Dear ${customerName},\n\nThank You for choosing ${brand}.\n\n` +
        `Product: ${product}\nPremium: ${premium}\n` +
        (payload.policyReference ? `Policy ref: ${payload.policyReference}\n` : "") +
        `\nWe appreciate your trust.\n\n— ${brand}`;
      const html = wrapHtml("Thank You for choosing Future Shield", `
        <p>Dear <strong>${customerName}</strong>,</p>
        <p>Thank You for choosing <strong>${brand}</strong>. We appreciate your trust and look forward to serving you.</p>
        <ul>
          <li><strong>Product:</strong> ${product || "—"}</li>
          <li><strong>Premium:</strong> ${premium}</li>
          ${payload.policyReference ? `<li><strong>Policy reference:</strong> ${payload.policyReference}</li>` : ""}
        </ul>`);
      return sendMail({ to: email, subject, text, html });
    }

    case "manager_payout": {
      const email = String(payload.email || "").trim();
      const name = payload.name || "Manager";
      const total = formatInr(payload.totalAmount);
      const direct = formatInr(payload.directAmount);
      const team = formatInr(payload.teamAmount);
      const txn = payload.transactionId || payload.txnId || "";
      const paymentDate = formatDate(payload.paymentDate);
      const subject = `${brand} — Manager payout released (${total})`;
      const text =
        `Hello ${name},\n\nYour commission payout has been released.\n\n` +
        `Total: ${total}\nDirect: ${direct}\nTeam: ${team}\n` +
        `Payment date: ${paymentDate}\nTransaction ID: ${txn}\n` +
        (payload.customerName ? `Customer: ${payload.customerName}\n` : "") +
        `\n— ${brand}`;
      const html = wrapHtml("Manager payout released", `
        <p>Hello <strong>${name}</strong>,</p>
        <p>Your commission payout has been released.</p>
        <ul>
          <li><strong>Total amount:</strong> ${total}</li>
          <li><strong>Direct:</strong> ${direct}</li>
          <li><strong>Team:</strong> ${team}</li>
          <li><strong>Payment date:</strong> ${paymentDate}</li>
          <li><strong>Transaction ID:</strong> ${txn || "—"}</li>
          ${payload.customerName ? `<li><strong>Customer:</strong> ${payload.customerName}</li>` : ""}
        </ul>`);
      return sendMail({ to: email, subject, text, html });
    }

    case "advisor_payout": {
      const email = String(payload.advisorEmail || payload.email || "").trim();
      const name = payload.advisorName || "Advisor";
      const amount = formatInr(payload.amount);
      const txn = payload.transactionId || payload.txnId || "";
      const paymentDate = formatDate(payload.paymentDate);
      const subject = `${brand} — Advisor payout released (${amount})`;
      const text =
        `Hello ${name},\n\nYour commission payout of ${amount} has been released.\n\n` +
        `Payment date: ${paymentDate}\nTransaction ID: ${txn}\n` +
        (payload.customerName ? `Customer: ${payload.customerName}\n` : "") +
        `\n— ${brand}`;
      const html = wrapHtml("Advisor payout released", `
        <p>Hello <strong>${name}</strong>,</p>
        <p>Your commission payout of <strong>${amount}</strong> has been released.</p>
        <ul>
          <li><strong>Payment date:</strong> ${paymentDate}</li>
          <li><strong>Transaction ID:</strong> ${txn || "—"}</li>
          ${payload.customerName ? `<li><strong>Customer:</strong> ${payload.customerName}</li>` : ""}
          ${payload.managerName ? `<li><strong>Manager:</strong> ${payload.managerName}</li>` : ""}
        </ul>`);
      return sendMail({ to: email, subject, text, html });
    }

    case "manager_advisor_payout_notice": {
      const email = String(payload.managerEmail || payload.email || "").trim();
      const managerName = payload.managerName || "Manager";
      const advisorName = payload.advisorName || "Advisor";
      const amount = formatInr(payload.amount);
      const txn = payload.transactionId || payload.txnId || "";
      const paymentDate = formatDate(payload.paymentDate);
      const subject = `${brand} — Team advisor payout released`;
      const message =
        `Payout of ${amount} has been released for your team advisor ${advisorName}.`;
      const text =
        `Hello ${managerName},\n\n${message}\n\n` +
        `Payment date: ${paymentDate}\nTransaction ID: ${txn}\n\n— ${brand}`;
      const html = wrapHtml("Team advisor payout notification", `
        <p>Hello <strong>${managerName}</strong>,</p>
        <p>${message}</p>
        <ul>
          <li><strong>Advisor:</strong> ${advisorName}</li>
          <li><strong>Amount:</strong> ${amount}</li>
          <li><strong>Payment date:</strong> ${paymentDate}</li>
          <li><strong>Transaction ID:</strong> ${txn || "—"}</li>
        </ul>`);
      return sendMail({ to: email, subject, text, html });
    }

    default:
      console.warn("[Mail] unknown notification type:", type);
      return { ok: false, error: "Unknown notification type: " + type };
  }
}

module.exports = {
  smtpConfigured,
  getTransporter,
  sendMail,
  sendNotification,
  applySmtpConfig,
  verifySmtpConnection,
  invalidateTransporter,
  loadSmtpConfig,
  publicSmtpConfig,
  formatInr,
  formatDate,
};
