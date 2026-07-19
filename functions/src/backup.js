/**
 * FutureShield — Firestore → Google Drive backup engine
 *
 * Auth model (recommended):
 *   1. Dedicated Google Cloud Service Account with Drive API enabled
 *   2. SA JSON stored in Firebase/GCP Secret Manager as DRIVE_BACKUP_SA_JSON
 *   3. Target Drive folder shared with the SA client_email (Editor)
 *   4. Folder ID stored in Firestore backup_settings/config
 */
"use strict";

const admin = require("firebase-admin");
const { google } = require("googleapis");
const { SecretManagerServiceClient } = require("@google-cloud/secret-manager");

const SETTINGS_DOC = "backup_settings/config";
const LOGS_COLLECTION = "backup_logs";
const SECRET_ID = "DRIVE_BACKUP_SA_JSON";

function db() {
  return admin.firestore();
}

function projectId() {
  return (
    process.env.GCLOUD_PROJECT ||
    process.env.GCP_PROJECT ||
    process.env.FS_FIREBASE_PROJECT_ID ||
    admin.app().options.projectId ||
    "future-shield"
  );
}

/**
 * Load Drive service-account JSON from Secret Manager (preferred)
 * or optional env fallback for local emulators.
 */
async function loadDriveServiceAccountJson() {
  if (process.env.DRIVE_BACKUP_SA_JSON) {
    const raw = process.env.DRIVE_BACKUP_SA_JSON;
    return typeof raw === "string" ? JSON.parse(raw) : raw;
  }

  const client = new SecretManagerServiceClient();
  const name = `projects/${projectId()}/secrets/${SECRET_ID}/versions/latest`;
  const [version] = await client.accessSecretVersion({ name });
  const payload = version.payload?.data?.toString("utf8");
  if (!payload) {
    throw new Error(`Secret ${SECRET_ID} is empty. Run: firebase functions:secrets:set ${SECRET_ID}`);
  }
  return JSON.parse(payload);
}

async function getBackupSettings() {
  const snap = await db().doc(SETTINGS_DOC).get();
  const data = snap.exists ? snap.data() : {};
  return {
    enabled: data.enabled !== false,
    folderId: String(data.folderId || "").trim(),
    saClientEmail: String(data.saClientEmail || "").trim(),
    timezone: String(data.timezone || "Asia/Kolkata"),
    lastBackupAt: data.lastBackupAt || null,
    lastStatus: data.lastStatus || null,
    lastError: data.lastError || null,
    lastFileId: data.lastFileId || null,
    lastFileName: data.lastFileName || null,
  };
}

async function exportAllCollections() {
  const collections = await db().listCollections();
  const exportedAt = new Date().toISOString();
  const payload = {
    meta: {
      exportedAt,
      projectId: projectId(),
      source: "futureshield-firestore-backup",
      collectionCount: collections.length,
    },
    collections: {},
  };

  let totalDocs = 0;
  for (const col of collections) {
    // Skip volatile / large binary-ish collections if needed later
    const name = col.id;
    const snap = await col.get();
    const docs = [];
    snap.forEach((docSnap) => {
      const data = docSnap.data();
      docs.push({
        id: docSnap.id,
        data: serializeFirestore(data),
      });
    });
    payload.collections[name] = {
      count: docs.length,
      documents: docs,
    };
    totalDocs += docs.length;
  }

  payload.meta.documentCount = totalDocs;
  return payload;
}

function serializeFirestore(value) {
  if (value == null) return value;
  if (typeof value?.toDate === "function") {
    try {
      return { __type: "Timestamp", iso: value.toDate().toISOString() };
    } catch (_) {
      return String(value);
    }
  }
  if (Array.isArray(value)) return value.map(serializeFirestore);
  if (typeof value === "object") {
    // GeoPoint / DocumentReference heuristics
    if (typeof value.latitude === "number" && typeof value.longitude === "number" && Object.keys(value).length <= 4) {
      return { __type: "GeoPoint", latitude: value.latitude, longitude: value.longitude };
    }
    if (typeof value.path === "string" && typeof value.id === "string" && value.firestore) {
      return { __type: "DocumentReference", path: value.path };
    }
    const out = {};
    for (const [k, v] of Object.entries(value)) {
      out[k] = serializeFirestore(v);
    }
    return out;
  }
  return value;
}

async function uploadJsonToDrive(saJson, folderId, fileName, jsonText) {
  const auth = new google.auth.GoogleAuth({
    credentials: saJson,
    scopes: ["https://www.googleapis.com/auth/drive.file"],
  });
  const drive = google.drive({ version: "v3", auth });

  const media = {
    mimeType: "application/json",
    body: Buffer.from(jsonText, "utf8"),
  };

  // googleapis Node upload prefers Readable stream; Buffer works via PassThrough
  const { Readable } = require("stream");
  media.body = Readable.from([Buffer.from(jsonText, "utf8")]);

  const res = await drive.files.create({
    requestBody: {
      name: fileName,
      parents: [folderId],
      mimeType: "application/json",
    },
    media,
    fields: "id,name,webViewLink,size,createdTime",
    supportsAllDrives: true,
  });

  return res.data;
}

async function writeBackupLog(entry) {
  const ref = db().collection(LOGS_COLLECTION).doc();
  await ref.set({
    ...entry,
    createdAt: admin.firestore.FieldValue.serverTimestamp(),
  });
  return ref.id;
}

async function pruneOldLogs(keep = 20) {
  const snap = await db()
    .collection(LOGS_COLLECTION)
    .orderBy("createdAt", "desc")
    .limit(keep + 30)
    .get();
  if (snap.size <= keep) return;
  const batch = db().batch();
  snap.docs.slice(keep).forEach((d) => batch.delete(d.ref));
  await batch.commit();
}

/**
 * Core backup runner used by schedule + HTTP/manual triggers.
 * @param {{ trigger: string, requestedBy?: string }} opts
 */
async function runFirestoreBackup(opts = {}) {
  const trigger = opts.trigger || "manual";
  const requestedBy = opts.requestedBy || "system";
  const startedAt = new Date();
  let logId = null;

  try {
    const settings = await getBackupSettings();
    if (!settings.folderId) {
      throw new Error("Google Drive Folder ID is not configured in backup_settings/config.");
    }
    if (trigger === "schedule" && settings.enabled === false) {
      const skipped = {
        status: "skipped",
        trigger,
        requestedBy,
        message: "Automatic backups disabled in settings.",
        startedAt: startedAt.toISOString(),
        finishedAt: new Date().toISOString(),
      };
      logId = await writeBackupLog(skipped);
      return { ok: true, skipped: true, logId, ...skipped };
    }

    const saJson = await loadDriveServiceAccountJson();
    const exportPayload = await exportAllCollections();
    const stamp = startedAt.toISOString().replace(/[:.]/g, "-");
    const fileName = `futureshield-backup-${stamp}.json`;
    const jsonText = JSON.stringify(exportPayload, null, 2);
    const bytes = Buffer.byteLength(jsonText, "utf8");

    const uploaded = await uploadJsonToDrive(saJson, settings.folderId, fileName, jsonText);
    const finishedAt = new Date();

    const successEntry = {
      status: "success",
      trigger,
      requestedBy,
      folderId: settings.folderId,
      fileId: uploaded.id || null,
      fileName: uploaded.name || fileName,
      webViewLink: uploaded.webViewLink || null,
      bytes,
      collectionCount: exportPayload.meta.collectionCount,
      documentCount: exportPayload.meta.documentCount,
      startedAt: startedAt.toISOString(),
      finishedAt: finishedAt.toISOString(),
      durationMs: finishedAt.getTime() - startedAt.getTime(),
      message: "Backup uploaded to Google Drive.",
    };

    logId = await writeBackupLog(successEntry);
    await db().doc(SETTINGS_DOC).set(
      {
        lastBackupAt: admin.firestore.FieldValue.serverTimestamp(),
        lastStatus: "success",
        lastError: null,
        lastFileId: successEntry.fileId,
        lastFileName: successEntry.fileName,
        lastBytes: bytes,
        saClientEmail: saJson.client_email || settings.saClientEmail || "",
        updatedAt: admin.firestore.FieldValue.serverTimestamp(),
      },
      { merge: true }
    );
    try {
      await pruneOldLogs(20);
    } catch (pruneErr) {
      console.warn("[Backup] prune logs failed:", pruneErr.message);
    }

    return { ok: true, logId, ...successEntry };
  } catch (err) {
    const finishedAt = new Date();
    const failureEntry = {
      status: "failure",
      trigger,
      requestedBy,
      startedAt: startedAt.toISOString(),
      finishedAt: finishedAt.toISOString(),
      durationMs: finishedAt.getTime() - startedAt.getTime(),
      message: err?.message || String(err),
    };
    try {
      logId = await writeBackupLog(failureEntry);
      await db().doc(SETTINGS_DOC).set(
        {
          lastBackupAt: admin.firestore.FieldValue.serverTimestamp(),
          lastStatus: "failure",
          lastError: failureEntry.message,
          updatedAt: admin.firestore.FieldValue.serverTimestamp(),
        },
        { merge: true }
      );
    } catch (logErr) {
      console.error("[Backup] failed to write failure log:", logErr);
    }
    console.error("[Backup] failed:", err);
    return { ok: false, logId, ...failureEntry };
  }
}

/**
 * Persist SA JSON into Secret Manager (admin-triggered setup).
 */
async function upsertDriveSaSecret(saObject) {
  const client = new SecretManagerServiceClient();
  const parent = `projects/${projectId()}`;
  const secretName = `${parent}/secrets/${SECRET_ID}`;
  const payload = Buffer.from(JSON.stringify(saObject), "utf8");

  try {
    await client.getSecret({ name: secretName });
  } catch (err) {
    if (err.code === 5 /* NOT_FOUND */) {
      await client.createSecret({
        parent,
        secretId: SECRET_ID,
        secret: { replication: { automatic: {} } },
      });
    } else {
      throw err;
    }
  }

  await client.addSecretVersion({
    parent: secretName,
    payload: { data: payload },
  });

  return saObject.client_email || "";
}

async function verifySystemAdmin(username, password) {
  const id = String(username || "").trim().toLowerCase();
  if (!id || !password) return false;
  const snap = await db().collection("system_admins").doc(id).get();
  if (!snap.exists) return false;
  const data = snap.data() || {};
  if (data.isActive === false) return false;
  const crypto = require("crypto");
  const hash = crypto.createHash("sha256").update(String(password), "utf8").digest("hex");
  if (data.passwordHash && data.passwordHash === hash) return true;
  // Legacy plain-password field (unlikely)
  if (data.password && data.password === password) return true;
  return false;
}

module.exports = {
  SETTINGS_DOC,
  LOGS_COLLECTION,
  SECRET_ID,
  runFirestoreBackup,
  upsertDriveSaSecret,
  verifySystemAdmin,
  getBackupSettings,
  loadDriveServiceAccountJson,
};
