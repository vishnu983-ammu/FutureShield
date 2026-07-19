# Automated Daily Backup → Google Drive

## Environment analysis (this repo)

| Item | Status |
|------|--------|
| Firebase project | `future-shield` (`.env` / `.firebaserc`) |
| Firebase Admin SDK | Used by cron scripts; Cloud Functions init via `admin.initializeApp()` |
| Existing `functions/` | **Created by this feature** |
| Client auth | Custom `system_admins` (username/password) — **not** Firebase Auth |
| Drive auth choice | **Service Account JSON in Secret Manager** (`DRIVE_BACKUP_SA_JSON`) |

## Recommended authentication flow

```
┌─────────────────┐     share folder (Editor)      ┌──────────────────────┐
│ Google Drive    │◄────────────────────────────────│ Drive Service Account│
│ Folder (ID)     │                                 │ client_email         │
└────────▲────────┘                                 └──────────▲───────────┘
         │ upload JSON                                            │
         │                                              private key
┌────────┴────────┐                                 ┌──────────┴───────────┐
│ Cloud Function  │──── Secret Manager ────────────►│ DRIVE_BACKUP_SA_JSON │
│ scheduledBackup │                                 └──────────────────────┘
│ manualBackup    │
└────────▲────────┘
         │ folderId / enabled
┌────────┴────────┐
│ Firestore       │
│ backup_settings │
│ backup_logs     │
└─────────────────┘
```

1. Create (or reuse) a **Google Cloud service account** with **Google Drive API** enabled.
2. Download its JSON key.
3. Create a Drive folder; open it and copy the **Folder ID** from the URL  
   `https://drive.google.com/drive/folders/<FOLDER_ID>`.
4. **Share that folder** with the SA `client_email` as **Editor**.
5. Store the JSON in Secret Manager (CLI or Admin UI → “Save Service Account”).
6. Save the Folder ID in Admin → Backup Settings.

Never commit the SA JSON to git.

## Deploy

```bash
# From repo root
cd functions && npm install && cd ..

# Set secret (paste entire SA JSON when prompted)
firebase functions:secrets:set DRIVE_BACKUP_SA_JSON

# Deploy functions
firebase deploy --only functions
```

Grant the default Functions runtime SA permission to access the secret (Firebase usually wires this when using `defineSecret`).

Also grant Secret Manager access if you use **configureBackupSa** from the Admin UI:
- Role: `Secret Manager Admin` (or Secret Version Adder + Secret Creator) on the App Engine / Compute default SA.

## Admin UI

- Nav: **Backup** (`/backup`) — admin only
- Fields: Folder ID, auto-backup toggle, Functions base URL
- Paste SA JSON → stores in Secret Manager via `configureBackupSa`
- **Backup Now** → writes `backup_requests/{id}` → `onBackupRequestCreated`
- Log table: last 5 docs from `backup_logs`

## Schedule

`scheduledBackup` runs **every day at 02:00 Asia/Kolkata** (`firebase-functions/v2/scheduler`).

## Manual HTTP (fallback)

```bash
curl -X POST https://asia-south1-future-shield.cloudfunctions.net/manualBackup \
  -H "Content-Type: application/json" \
  -d "{\"username\":\"admin\",\"password\":\"YOUR_PASSWORD\"}"
```

## Collections

| Path | Purpose |
|------|---------|
| `backup_settings/config` | `folderId`, `enabled`, last status, `saClientEmail` (no private key) |
| `backup_logs` | Success/failure history |
| `backup_requests` | Manual “Backup Now” queue |

## Security notes

- Only Admins see the Backup UI (CSS + `session.role === 'admin'`).
- Manual HTTP endpoints re-verify `system_admins` username/password.
- Private keys live in Secret Manager, not in client-readable Firestore fields.
- Firestore rules in this repo are currently open; tighten `backup_*` paths before production if the client SDK remains privileged.
