/**
 * FutureShield — Admin Backup Settings (Google Drive daily backup)
 * Collections: backup_settings/config, backup_logs, backup_requests
 * Admin only (session.role === "admin").
 */
(function (global) {
  "use strict";

  let _db = null;
  let _fs = null;
  let _ui = { esc: (s) => String(s ?? ""), showToast: () => {} };
  let _unsubLogs = null;

  function isAdmin() {
    return global._session?.role === "admin";
  }

  function requireAdmin() {
    if (!isAdmin()) {
      _ui.showToast("Backup settings are available to admins only.", "error");
      return false;
    }
    return true;
  }

  function fmtWhen(v) {
    if (!v) return "—";
    const d = typeof v.toDate === "function" ? v.toDate() : new Date(v);
    if (Number.isNaN(d.getTime())) return "—";
    return d.toLocaleString("en-IN", {
      day: "2-digit",
      month: "short",
      year: "numeric",
      hour: "2-digit",
      minute: "2-digit",
    });
  }

  function statusBadge(status) {
    const s = String(status || "").toLowerCase();
    if (s === "success") {
      return `<span class="text-xs font-semibold px-2 py-0.5 rounded-full bg-emerald-100 text-emerald-700">Success</span>`;
    }
    if (s === "failure" || s === "failed") {
      return `<span class="text-xs font-semibold px-2 py-0.5 rounded-full bg-rose-100 text-rose-700">Failure</span>`;
    }
    if (s === "skipped") {
      return `<span class="text-xs font-semibold px-2 py-0.5 rounded-full bg-amber-100 text-amber-700">Skipped</span>`;
    }
    if (s === "running" || s === "pending") {
      return `<span class="text-xs font-semibold px-2 py-0.5 rounded-full bg-sky-100 text-sky-700">${_ui.esc(s)}</span>`;
    }
    return `<span class="text-xs text-gray-400">${_ui.esc(status || "—")}</span>`;
  }

  function functionsBaseUrl() {
    const override = (localStorage.getItem("fs_functions_url") || "").replace(/\/$/, "");
    if (override) return override;
    // Default Gen2 URL pattern for asia-south1 / future-shield
    return "https://asia-south1-future-shield.cloudfunctions.net";
  }

  global.initBackupManagement = function initBackupManagement(db, fs, ui) {
    _db = db;
    _fs = fs;
    _ui = Object.assign(_ui, ui || {});
    if (isAdmin()) {
      global.loadBackupSettings?.();
      global.startBackupLogListener?.();
    }
  };

  global.loadBackupSettings = async function loadBackupSettings() {
    if (!requireAdmin() || !_db || !_fs) return;
    const { doc, getDoc } = _fs;
    try {
      const snap = await getDoc(doc(_db, "backup_settings", "config"));
      const data = snap.exists() ? snap.data() : {};
      const folderEl = document.getElementById("backup-folder-id");
      const enabledEl = document.getElementById("backup-enabled");
      const emailEl = document.getElementById("backup-sa-email");
      const statusEl = document.getElementById("backup-last-status");
      const fnUrlEl = document.getElementById("backup-functions-url");

      if (folderEl) folderEl.value = data.folderId || "";
      if (enabledEl) enabledEl.checked = data.enabled !== false;
      if (emailEl) {
        emailEl.textContent = data.saClientEmail
          ? data.saClientEmail
          : (data.hasServiceAccount ? "(configured — email unknown)" : "Not configured");
      }
      if (statusEl) {
        const when = fmtWhen(data.lastBackupAt);
        statusEl.innerHTML = `${statusBadge(data.lastStatus)} <span class="text-xs text-gray-500 ml-2">${_ui.esc(when)}</span>`;
        if (data.lastError) {
          statusEl.innerHTML += `<p class="text-xs text-rose-600 mt-1">${_ui.esc(data.lastError)}</p>`;
        }
      }
      if (fnUrlEl && !fnUrlEl.value) {
        fnUrlEl.value = localStorage.getItem("fs_functions_url") || functionsBaseUrl();
      }
    } catch (err) {
      console.error("[Backup] loadBackupSettings:", err);
      _ui.showToast("Could not load backup settings.", "error");
    }
  };

  global.saveBackupSettings = async function saveBackupSettings() {
    if (!requireAdmin() || !_db || !_fs) return;
    const { doc, setDoc, serverTimestamp } = _fs;
    const folderId = String(document.getElementById("backup-folder-id")?.value || "").trim();
    const enabled = document.getElementById("backup-enabled")?.checked !== false;
    const fnUrl = String(document.getElementById("backup-functions-url")?.value || "").trim().replace(/\/$/, "");

    if (!folderId) {
      _ui.showToast("Google Drive Folder ID is required.", "error");
      document.getElementById("backup-folder-id")?.focus();
      return;
    }

    const btn = document.getElementById("btn-save-backup-settings");
    if (btn) btn.disabled = true;
    try {
      if (fnUrl) localStorage.setItem("fs_functions_url", fnUrl);
      await setDoc(
        doc(_db, "backup_settings", "config"),
        {
          folderId,
          enabled,
          updatedAt: serverTimestamp(),
          updatedBy: global._session?.username || "admin",
        },
        { merge: true }
      );
      _ui.showToast("Backup settings saved.", "success");
    } catch (err) {
      console.error("[Backup] saveBackupSettings:", err);
      _ui.showToast("Failed to save settings.", "error");
    } finally {
      if (btn) btn.disabled = false;
    }
  };

  /**
   * Upload SA JSON to Cloud Function → Secret Manager.
   * Requires admin username/password confirmation (no Firebase Auth in this app).
   */
  global.configureBackupServiceAccount = async function configureBackupServiceAccount() {
    if (!requireAdmin()) return;
    const raw = String(document.getElementById("backup-sa-json")?.value || "").trim();
    if (!raw) {
      _ui.showToast("Paste the Service Account JSON key first.", "error");
      return;
    }
    let parsed;
    try {
      parsed = JSON.parse(raw);
    } catch (_) {
      _ui.showToast("Service Account JSON is not valid JSON.", "error");
      return;
    }
    if (!parsed.client_email || !parsed.private_key) {
      _ui.showToast("JSON must include client_email and private_key.", "error");
      return;
    }

    const password = window.prompt(
      "Confirm admin password to store the Drive service account in Secret Manager:"
    );
    if (!password) return;

    const btn = document.getElementById("btn-configure-backup-sa");
    if (btn) btn.disabled = true;
    try {
      const url = `${functionsBaseUrl()}/configureBackupSa`;
      const res = await fetch(url, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          username: global._session?.username || "admin",
          password,
          serviceAccountJson: parsed,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.ok) {
        throw new Error(data.error || `HTTP ${res.status}`);
      }
      document.getElementById("backup-sa-json").value = "";
      _ui.showToast(data.message || "Service account configured.", "success");
      await global.loadBackupSettings();
    } catch (err) {
      console.error("[Backup] configureBackupServiceAccount:", err);
      _ui.showToast(
        "Could not configure SA. Deploy functions first, or use CLI: firebase functions:secrets:set DRIVE_BACKUP_SA_JSON — " +
          (err.message || ""),
        "error"
      );
    } finally {
      if (btn) btn.disabled = false;
    }
  };

  /** Backup Now — creates backup_requests doc (Cloud Function trigger). */
  global.triggerManualBackup = async function triggerManualBackup() {
    if (!requireAdmin() || !_db || !_fs) return;
    const folderId = String(document.getElementById("backup-folder-id")?.value || "").trim();
    if (!folderId) {
      _ui.showToast("Save a Google Drive Folder ID before running a backup.", "error");
      return;
    }

    if (!window.confirm("Start a manual Firestore backup to Google Drive now?")) return;

    const btn = document.getElementById("btn-backup-now");
    const spin = document.getElementById("backup-now-spinner");
    if (btn) btn.disabled = true;
    spin?.classList.remove("hidden");

    try {
      // Persist folder first
      await global.saveBackupSettings();

      const { collection, addDoc, serverTimestamp } = _fs;
      await addDoc(collection(_db, "backup_requests"), {
        status: "pending",
        requestedBy: global._session?.username || "admin",
        requestedAt: serverTimestamp(),
        source: "admin_ui",
      });
      _ui.showToast("Backup started. Status will appear in the log shortly.", "success");
    } catch (err) {
      console.error("[Backup] triggerManualBackup:", err);
      // Fallback: HTTP manualBackup if Firestore trigger not deployed
      try {
        const password = window.prompt("Cloud trigger failed. Enter admin password to call manualBackup HTTP:");
        if (!password) throw err;
        const url = `${functionsBaseUrl()}/manualBackup`;
        const res = await fetch(url, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            username: global._session?.username || "admin",
            password,
          }),
        });
        const data = await res.json().catch(() => ({}));
        if (!res.ok || !data.ok) throw new Error(data.error || data.message || `HTTP ${res.status}`);
        _ui.showToast("Manual backup completed.", "success");
        await global.loadBackupSettings();
      } catch (httpErr) {
        _ui.showToast("Backup failed: " + (httpErr.message || err.message), "error");
      }
    } finally {
      if (btn) btn.disabled = false;
      spin?.classList.add("hidden");
    }
  };

  global.startBackupLogListener = function startBackupLogListener() {
    if (!isAdmin() || !_db || !_fs) return;
    const { collection, query, orderBy, limit, onSnapshot } = _fs;
    if (_unsubLogs) {
      try { _unsubLogs(); } catch (_) { /* ignore */ }
    }
    try {
      const q = query(collection(_db, "backup_logs"), orderBy("createdAt", "desc"), limit(5));
      _unsubLogs = onSnapshot(
        q,
        (snap) => {
          const rows = snap.docs.map((d) => ({ id: d.id, ...d.data() }));
          global.renderBackupLogs(rows);
        },
        (err) => {
          console.warn("[Backup] logs listener failed:", err);
          global.renderBackupLogs([]);
        }
      );
    } catch (err) {
      console.error("[Backup] startBackupLogListener:", err);
    }
  };

  global.renderBackupLogs = function renderBackupLogs(rows) {
    const tbody = document.getElementById("backup-logs-tbody");
    if (!tbody) return;
    if (!rows || !rows.length) {
      tbody.innerHTML =
        `<tr><td colspan="5" class="text-center py-8 text-gray-400 text-sm">No backups yet</td></tr>`;
      return;
    }
    tbody.innerHTML = rows
      .map((r) => {
        const when = fmtWhen(r.createdAt || r.finishedAt || r.startedAt);
        const detail = r.fileName
          ? _ui.esc(r.fileName)
          : _ui.esc(r.message || "—");
        const link = r.webViewLink
          ? `<a href="${_ui.esc(r.webViewLink)}" target="_blank" rel="noopener" class="text-indigo-600 hover:underline text-xs">Open</a>`
          : "—";
        return `<tr class="border-b border-gray-50">
          <td class="px-4 py-3 text-sm text-gray-700 whitespace-nowrap">${_ui.esc(when)}</td>
          <td class="px-4 py-3">${statusBadge(r.status)}</td>
          <td class="px-4 py-3 text-xs text-gray-500">${_ui.esc(r.trigger || "—")}</td>
          <td class="px-4 py-3 text-xs text-gray-600 max-w-xs truncate" title="${detail}">${detail}</td>
          <td class="px-4 py-3 text-sm">${link}</td>
        </tr>`;
      })
      .join("");
  };
})(typeof window !== "undefined" ? window : globalThis);
