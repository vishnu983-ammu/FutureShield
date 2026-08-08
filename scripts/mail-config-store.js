/**
 * FutureShield — persistent SMTP config (local JSON file)
 * Password is XOR-obfuscated with a key derived from MAIL_SECRET (not strong crypto;
 * relies on filesystem access control). Never commit data/mail-smtp.json.
 */
"use strict";

const fs = require("fs");
const path = require("path");
const crypto = require("crypto");

const CONFIG_DIR = path.join(__dirname, "..", "data");
const CONFIG_PATH = path.join(CONFIG_DIR, "mail-smtp.json");

function secretKey() {
  const raw =
    process.env.MAIL_SECRET ||
    process.env.WA_SECRET ||
    "futureshield-mail-secret";
  return crypto.createHash("sha256").update(String(raw)).digest();
}

function encodePass(plain) {
  if (!plain) return "";
  const key = secretKey();
  const buf = Buffer.from(String(plain), "utf8");
  const out = Buffer.alloc(buf.length);
  for (let i = 0; i < buf.length; i++) out[i] = buf[i] ^ key[i % key.length];
  return "enc:" + out.toString("base64");
}

function decodePass(stored) {
  if (!stored) return "";
  const s = String(stored);
  if (!s.startsWith("enc:")) return s; // legacy plaintext
  try {
    const key = secretKey();
    const buf = Buffer.from(s.slice(4), "base64");
    const out = Buffer.alloc(buf.length);
    for (let i = 0; i < buf.length; i++) out[i] = buf[i] ^ key[i % key.length];
    return out.toString("utf8");
  } catch (_) {
    return "";
  }
}

function defaultsFromEnv() {
  return {
    host: String(process.env.SMTP_HOST || "").trim(),
    port: parseInt(process.env.SMTP_PORT || "587", 10) || 587,
    secure:
      String(process.env.SMTP_SECURE || "").toLowerCase() === "1" ||
      String(process.env.SMTP_SECURE || "").toLowerCase() === "true" ||
      parseInt(process.env.SMTP_PORT || "587", 10) === 465,
    user: String(process.env.SMTP_USER || "").trim(),
    pass: String(process.env.SMTP_PASS || "").trim(),
    from: String(process.env.SMTP_FROM || "").trim(),
    fromName: String(process.env.SMTP_FROM_NAME || "Future Shield").trim(),
    tlsRejectUnauthorized: process.env.SMTP_TLS_REJECT_UNAUTHORIZED !== "0",
    updatedAt: null,
    source: "env",
  };
}

function normalizeIncoming(body, existing) {
  const prev = existing || defaultsFromEnv();
  const port = parseInt(body.port != null ? body.port : prev.port, 10);
  let pass = prev.pass;
  if (body.pass != null && String(body.pass).trim() !== "") {
    pass = String(body.pass).trim();
  } else if (body.password != null && String(body.password).trim() !== "") {
    pass = String(body.password).trim();
  }

  const secureRaw = body.secure;
  const secure =
    secureRaw === true ||
    secureRaw === "true" ||
    secureRaw === "1" ||
    secureRaw === 1 ||
    (secureRaw == null && (prev.secure || port === 465));

  return {
    host: String(body.host != null ? body.host : prev.host || "").trim(),
    port: Number.isFinite(port) && port > 0 ? port : 587,
    secure: !!secure || port === 465,
    user: String(body.user != null ? body.user : prev.user || "").trim(),
    pass,
    from: String(body.from != null ? body.from : prev.from || "").trim(),
    fromName: String(
      body.fromName != null ? body.fromName : prev.fromName || "Future Shield"
    ).trim(),
    tlsRejectUnauthorized:
      body.tlsRejectUnauthorized == null
        ? prev.tlsRejectUnauthorized !== false
        : !(
            body.tlsRejectUnauthorized === false ||
            body.tlsRejectUnauthorized === "0" ||
            body.tlsRejectUnauthorized === 0
          ),
    updatedAt: new Date().toISOString(),
    source: "file",
  };
}

function readFileConfig() {
  try {
    if (!fs.existsSync(CONFIG_PATH)) return null;
    const raw = fs.readFileSync(CONFIG_PATH, "utf8");
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== "object") return null;
    return {
      host: String(parsed.host || "").trim(),
      port: parseInt(parsed.port || "587", 10) || 587,
      secure: !!parsed.secure,
      user: String(parsed.user || "").trim(),
      pass: decodePass(parsed.pass || ""),
      from: String(parsed.from || "").trim(),
      fromName: String(parsed.fromName || "Future Shield").trim(),
      tlsRejectUnauthorized: parsed.tlsRejectUnauthorized !== false,
      updatedAt: parsed.updatedAt || null,
      source: "file",
    };
  } catch (err) {
    console.warn("[MailConfig] failed to read", CONFIG_PATH, err.message);
    return null;
  }
}

function writeFileConfig(cfg) {
  fs.mkdirSync(CONFIG_DIR, { recursive: true });
  const payload = {
    host: cfg.host,
    port: cfg.port,
    secure: !!cfg.secure,
    user: cfg.user,
    pass: encodePass(cfg.pass),
    from: cfg.from,
    fromName: cfg.fromName,
    tlsRejectUnauthorized: cfg.tlsRejectUnauthorized !== false,
    updatedAt: cfg.updatedAt || new Date().toISOString(),
  };
  fs.writeFileSync(CONFIG_PATH, JSON.stringify(payload, null, 2), {
    encoding: "utf8",
    mode: 0o600,
  });
}

/** Effective runtime config: saved file wins over .env fallbacks. */
function loadSmtpConfig() {
  const fileCfg = readFileConfig();
  if (fileCfg && fileCfg.host && fileCfg.user && fileCfg.pass) {
    return fileCfg;
  }
  if (fileCfg && (fileCfg.host || fileCfg.user)) {
    // Partial file — merge with env for missing pass/host
    const env = defaultsFromEnv();
    return {
      host: fileCfg.host || env.host,
      port: fileCfg.port || env.port,
      secure: fileCfg.secure != null ? fileCfg.secure : env.secure,
      user: fileCfg.user || env.user,
      pass: fileCfg.pass || env.pass,
      from: fileCfg.from || env.from,
      fromName: fileCfg.fromName || env.fromName,
      tlsRejectUnauthorized:
        fileCfg.tlsRejectUnauthorized != null
          ? fileCfg.tlsRejectUnauthorized
          : env.tlsRejectUnauthorized,
      updatedAt: fileCfg.updatedAt,
      source: fileCfg.pass ? "file" : "mixed",
    };
  }
  return defaultsFromEnv();
}

function saveSmtpConfig(body) {
  const existing = loadSmtpConfig();
  const next = normalizeIncoming(body || {}, existing);
  if (!next.host || !next.user) {
    const err = new Error("SMTP host and username are required.");
    err.code = "VALIDATION";
    throw err;
  }
  if (!next.pass) {
    const err = new Error("SMTP password is required (enter a password on first save).");
    err.code = "VALIDATION";
    throw err;
  }
  writeFileConfig(next);
  return next;
}

/** Safe for API responses — never returns the real password. */
function publicSmtpConfig(cfg) {
  const c = cfg || loadSmtpConfig();
  return {
    host: c.host || "",
    port: c.port || 587,
    secure: !!c.secure,
    user: c.user || "",
    from: c.from || "",
    fromName: c.fromName || "Future Shield",
    tlsRejectUnauthorized: c.tlsRejectUnauthorized !== false,
    passwordSet: !!(c.pass && String(c.pass).length),
    updatedAt: c.updatedAt || null,
    source: c.source || "env",
    configured: !!(c.host && c.user && c.pass),
  };
}

module.exports = {
  CONFIG_PATH,
  loadSmtpConfig,
  saveSmtpConfig,
  publicSmtpConfig,
  readFileConfig,
  defaultsFromEnv,
};
