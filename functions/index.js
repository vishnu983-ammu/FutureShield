/**
 * FutureShield Cloud Functions
 *
 * Auth: Drive Service Account JSON in Secret Manager (DRIVE_BACKUP_SA_JSON)
 *       Folder ID in Firestore backup_settings/config
 *
 * - scheduledBackup: every day 02:00 Asia/Kolkata
 * - manualBackup: HTTPS POST (admin username/password)
 * - configureBackupSa: HTTPS POST → upsert SA into Secret Manager
 * - onBackupRequestCreated: Admin "Backup Now" via backup_requests/*
 */
"use strict";

const { onSchedule } = require("firebase-functions/v2/scheduler");
const { onRequest } = require("firebase-functions/v2/https");
const { onDocumentCreated } = require("firebase-functions/v2/firestore");
const { setGlobalOptions } = require("firebase-functions/v2");
const admin = require("firebase-admin");

const {
  runFirestoreBackup,
  upsertDriveSaSecret,
  verifySystemAdmin,
  SECRET_ID,
} = require("./src/backup");

const { runScheduledFyClose } = require("./src/yearly-ledger");

if (!admin.apps.length) {
  admin.initializeApp();
}

setGlobalOptions({
  region: "asia-south1",
  maxInstances: 2,
  timeoutSeconds: 540,
  memory: "1GiB",
});

function applyCors(res) {
  res.set("Access-Control-Allow-Origin", "*");
  res.set("Access-Control-Allow-Methods", "GET, POST, OPTIONS");
  res.set("Access-Control-Allow-Headers", "Content-Type, Authorization");
}

function parseBody(req) {
  if (!req.body) return {};
  if (typeof req.body === "string") {
    try {
      return JSON.parse(req.body);
    } catch (_) {
      return {};
    }
  }
  return req.body;
}

/** Daily automated backup — 02:00 Asia/Kolkata. */
exports.scheduledBackup = onSchedule(
  {
    schedule: "every day 02:00",
    timeZone: "Asia/Kolkata",
    retryCount: 1,
  },
  async () => {
    const result = await runFirestoreBackup({ trigger: "schedule", requestedBy: "scheduler" });
    console.info("[scheduledBackup]", result.status || (result.ok ? "success" : "failure"), result.logId);
    if (!result.ok && !result.skipped) {
      throw new Error(result.message || "Scheduled backup failed");
    }
    return null;
  }
);

/**
 * Financial Year close + carry-forward — daily 00:30 Asia/Kolkata.
 * On/after Apr 1, closes the previous FY (Apr–Mar) into yearly_ledger
 * and seeds the next FY opening balance.
 */
exports.scheduledFinancialYearClose = onSchedule(
  {
    schedule: "every day 00:30",
    timeZone: "Asia/Kolkata",
    retryCount: 2,
  },
  async () => {
    const result = await runScheduledFyClose(new Date());
    console.info("[scheduledFinancialYearClose]", result);
    if (!result.ok) {
      throw new Error(result.message || "FY close failed");
    }
    return null;
  }
);

/**
 * Manual backup via HTTPS.
 * Body: { username, password }
 */
exports.manualBackup = onRequest(
  { cors: true },
  async (req, res) => {
    applyCors(res);
    if (req.method === "OPTIONS") {
      res.status(204).send("");
      return;
    }
    if (req.method !== "POST") {
      res.status(405).json({ ok: false, error: "POST required" });
      return;
    }

    try {
      const body = parseBody(req);
      const okAdmin = await verifySystemAdmin(body.username, body.password);
      if (!okAdmin) {
        res.status(403).json({ ok: false, error: "Admin authentication failed." });
        return;
      }

      const result = await runFirestoreBackup({
        trigger: "manual",
        requestedBy: String(body.username || "admin").toLowerCase(),
      });
      res.status(result.ok ? 200 : 500).json(result);
    } catch (err) {
      console.error("[manualBackup]", err);
      res.status(500).json({ ok: false, error: err.message || String(err) });
    }
  }
);

/**
 * Store / rotate Drive service-account JSON in Secret Manager.
 * Body: { username, password, serviceAccountJson }
 */
exports.configureBackupSa = onRequest(
  {
    cors: true,
    timeoutSeconds: 120,
  },
  async (req, res) => {
    applyCors(res);
    if (req.method === "OPTIONS") {
      res.status(204).send("");
      return;
    }
    if (req.method !== "POST") {
      res.status(405).json({ ok: false, error: "POST required" });
      return;
    }

    try {
      const body = parseBody(req);
      const okAdmin = await verifySystemAdmin(body.username, body.password);
      if (!okAdmin) {
        res.status(403).json({ ok: false, error: "Admin authentication failed." });
        return;
      }

      let sa = body.serviceAccountJson;
      if (typeof sa === "string") sa = JSON.parse(sa);
      if (!sa || !sa.client_email || !sa.private_key) {
        res.status(400).json({
          ok: false,
          error: "Invalid service account JSON (client_email + private_key required).",
        });
        return;
      }

      const clientEmail = await upsertDriveSaSecret(sa);
      await admin.firestore().doc("backup_settings/config").set(
        {
          saClientEmail: clientEmail,
          hasServiceAccount: true,
          secretId: SECRET_ID,
          saConfiguredAt: admin.firestore.FieldValue.serverTimestamp(),
          updatedAt: admin.firestore.FieldValue.serverTimestamp(),
          updatedBy: String(body.username || "").toLowerCase(),
        },
        { merge: true }
      );

      res.status(200).json({
        ok: true,
        saClientEmail: clientEmail,
        message:
          `Service account stored in Secret Manager (${SECRET_ID}). ` +
          `Share your Google Drive folder with ${clientEmail} as Editor.`,
      });
    } catch (err) {
      console.error("[configureBackupSa]", err);
      res.status(500).json({ ok: false, error: err.message || String(err) });
    }
  }
);

/**
 * Backup Now from Admin UI — creates backup_requests/{id}.
 */
exports.onBackupRequestCreated = onDocumentCreated(
  {
    document: "backup_requests/{requestId}",
  },
  async (event) => {
    const snap = event.data;
    if (!snap) return null;
    const data = snap.data() || {};
    const ref = snap.ref;

    if (data.status && data.status !== "pending") {
      return null;
    }

    await ref.set(
      {
        status: "running",
        startedAt: admin.firestore.FieldValue.serverTimestamp(),
      },
      { merge: true }
    );

    const result = await runFirestoreBackup({
      trigger: "manual",
      requestedBy: data.requestedBy || "admin",
    });

    await ref.set(
      {
        status: result.ok ? "success" : "failure",
        finishedAt: admin.firestore.FieldValue.serverTimestamp(),
        result: {
          ok: result.ok,
          logId: result.logId || null,
          fileId: result.fileId || null,
          fileName: result.fileName || null,
          message: result.message || null,
        },
      },
      { merge: true }
    );

    return null;
  }
);
