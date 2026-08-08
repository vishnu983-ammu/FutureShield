/**
 * FutureShield — Admin Mail Configuration UI helpers
 * Saves Mail API URL/secret locally; pushes SMTP settings to mail-server.
 */
(function (global) {
  "use strict";

  var LS_URL = "fs_mail_api_url";
  var LS_SECRET = "fs_mail_secret";

  function defaultMailUrl() {
    try {
      if (location.protocol === "https:") return "https://localhost:3004";
    } catch (_) { /* ignore */ }
    return "http://localhost:3004";
  }

  function getMailApiUrl() {
    try {
      var fromLs = localStorage.getItem(LS_URL);
      if (fromLs && String(fromLs).trim()) return String(fromLs).trim().replace(/\/$/, "");
    } catch (_) { /* ignore */ }
    var fromEnv =
      (typeof global.fsEnv === "function" &&
        (global.fsEnv("MAIL_API_URL") || global.fsEnv("VITE_MAIL_API_URL"))) ||
      "";
    return (fromEnv || defaultMailUrl()).replace(/\/$/, "");
  }

  function getMailSecret() {
    try {
      var fromLs = localStorage.getItem(LS_SECRET);
      if (fromLs && String(fromLs).trim()) return String(fromLs).trim();
    } catch (_) { /* ignore */ }
    return (
      (typeof global.fsEnv === "function" &&
        (global.fsEnv("MAIL_SECRET") || global.fsEnv("VITE_MAIL_SECRET"))) ||
      ""
    );
  }

  function persistClientEndpoint(url, secret) {
    try {
      if (url) localStorage.setItem(LS_URL, String(url).trim().replace(/\/$/, ""));
      if (secret) localStorage.setItem(LS_SECRET, String(secret).trim());
    } catch (_) { /* ignore */ }
  }

  async function mailFetch(path, options) {
    var base = getMailApiUrl();
    var secret = getMailSecret();
    if (!base) throw new Error("Mail API URL is required.");
    if (!secret) throw new Error("Mail API secret is required (must match MAIL_SECRET).");

    var ctrl = new AbortController();
    var timer = setTimeout(function () {
      ctrl.abort();
    }, 20000);

    try {
      var res = await fetch(base + path, Object.assign({}, options || {}, {
        signal: ctrl.signal,
        headers: Object.assign(
          {
            "Content-Type": "application/json",
            Authorization: "Bearer " + secret,
          },
          (options && options.headers) || {}
        ),
      }));
      var data = null;
      try {
        data = await res.json();
      } catch (_) {
        data = null;
      }
      if (!res.ok) {
        var msg =
          (data && data.error) ||
          "Mail server error (" + res.status + ")";
        var err = new Error(msg);
        err.status = res.status;
        err.body = data;
        throw err;
      }
      return data || { ok: true };
    } finally {
      clearTimeout(timer);
    }
  }

  function setStatus(msg, kind) {
    var el = document.getElementById("mail-config-status");
    if (!el) return;
    el.classList.remove("hidden", "text-gray-400", "text-emerald-600", "text-red-600", "text-amber-600");
    el.textContent = msg || "";
    if (!msg) {
      el.classList.add("hidden", "text-gray-400");
      return;
    }
    el.classList.remove("hidden");
    if (kind === "success") el.classList.add("text-emerald-600");
    else if (kind === "error") el.classList.add("text-red-600");
    else if (kind === "warn") el.classList.add("text-amber-600");
    else el.classList.add("text-gray-400");
  }

  function fillForm(config) {
    var c = config || {};
    var map = {
      "mail-smtp-host": c.host || "",
      "mail-smtp-port": c.port != null ? String(c.port) : "587",
      "mail-smtp-user": c.user || "",
      "mail-smtp-from": c.from || "",
      "mail-smtp-from-name": c.fromName || "Future Shield",
    };
    Object.keys(map).forEach(function (id) {
      var el = document.getElementById(id);
      if (el && document.activeElement !== el) el.value = map[id];
    });
    var secureEl = document.getElementById("mail-smtp-secure");
    if (secureEl) secureEl.checked = !!c.secure;
    var passEl = document.getElementById("mail-smtp-pass");
    if (passEl && document.activeElement !== passEl) {
      passEl.value = "";
      passEl.placeholder = c.passwordSet
        ? "•••••••• (leave blank to keep current)"
        : "SMTP / webmail password";
    }
    var badge = document.getElementById("mail-smtp-configured-badge");
    if (badge) {
      badge.classList.toggle("hidden", !c.configured);
    }
    var meta = document.getElementById("mail-smtp-meta");
    if (meta) {
      var parts = [];
      if (c.source) parts.push("Source: " + c.source);
      if (c.updatedAt) {
        try {
          parts.push("Updated: " + new Date(c.updatedAt).toLocaleString("en-IN"));
        } catch (_) {
          parts.push("Updated: " + c.updatedAt);
        }
      }
      meta.textContent = parts.join(" · ") || "";
    }
  }

  function readClientEndpointFields() {
    var urlEl = document.getElementById("mail-api-url-input");
    var secretEl = document.getElementById("mail-api-secret-input");
    return {
      url: (urlEl && urlEl.value.trim()) || getMailApiUrl(),
      secret: (secretEl && secretEl.value.trim()) || getMailSecret(),
    };
  }

  function readSmtpForm() {
    return {
      host: document.getElementById("mail-smtp-host")?.value.trim() || "",
      port: parseInt(document.getElementById("mail-smtp-port")?.value || "587", 10) || 587,
      secure: document.getElementById("mail-smtp-secure")?.checked === true,
      user: document.getElementById("mail-smtp-user")?.value.trim() || "",
      pass: document.getElementById("mail-smtp-pass")?.value || "",
      from: document.getElementById("mail-smtp-from")?.value.trim() || "",
      fromName: document.getElementById("mail-smtp-from-name")?.value.trim() || "Future Shield",
    };
  }

  global.initMailConfigPanel = async function initMailConfigPanel() {
    if (global._session?.role !== "admin") return;

    var urlEl = document.getElementById("mail-api-url-input");
    var secretEl = document.getElementById("mail-api-secret-input");
    if (urlEl && !urlEl.value) urlEl.value = getMailApiUrl();
    if (secretEl && !secretEl.value) secretEl.value = getMailSecret();

    setStatus("Loading saved SMTP settings…", "info");
    try {
      var data = await mailFetch("/api/mail/config", { method: "GET" });
      fillForm(data.config || {});
      setStatus(
        data.config?.configured
          ? "SMTP settings loaded. Mail server is ready."
          : "Mail server reachable. Complete and save SMTP settings below.",
        data.config?.configured ? "success" : "warn"
      );
    } catch (err) {
      fillForm({});
      setStatus(
        (err && err.message) ||
          "Cannot reach mail server. Start it with npm run start:mail, then check API URL / secret.",
        "error"
      );
    }
  };

  global.saveMailConfiguration = async function saveMailConfiguration() {
    if (global._session?.role !== "admin") {
      global.showToast?.("Admin only.", "error");
      return;
    }

    var endpoint = readClientEndpointFields();
    if (!endpoint.url) {
      global.showFieldError?.("mail-api-url-input", "Enter the Mail API URL.");
      return;
    }
    if (!endpoint.secret) {
      global.showFieldError?.("mail-api-secret-input", "Enter the Mail API secret.");
      return;
    }
    persistClientEndpoint(endpoint.url, endpoint.secret);

    var smtp = readSmtpForm();
    if (!smtp.host) {
      global.showFieldError?.("mail-smtp-host", "SMTP host is required.");
      return;
    }
    if (!smtp.user) {
      global.showFieldError?.("mail-smtp-user", "SMTP username is required.");
      return;
    }

    var btn = document.getElementById("btn-mail-config-save");
    if (btn) btn.disabled = true;
    setStatus("Saving SMTP configuration…", "info");

    try {
      var data = await mailFetch("/api/mail/config", {
        method: "PUT",
        body: JSON.stringify(smtp),
      });
      fillForm(data.config || {});
      setStatus(data.message || "Configuration saved.", "success");
      global.showToast?.("Mail configuration saved.", "success");
    } catch (err) {
      setStatus(err.message || "Save failed.", "error");
      global.showToast?.(err.message || "Could not save mail configuration.", "error");
    } finally {
      if (btn) btn.disabled = false;
    }
  };

  global.testMailConfiguration = async function testMailConfiguration() {
    if (global._session?.role !== "admin") {
      global.showToast?.("Admin only.", "error");
      return;
    }

    var endpoint = readClientEndpointFields();
    persistClientEndpoint(endpoint.url, endpoint.secret);

    var to = document.getElementById("mail-test-to")?.value.trim() || "";
    var btn = document.getElementById("btn-mail-config-test");
    if (btn) btn.disabled = true;
    setStatus(to ? "Sending test email…" : "Verifying SMTP connection…", "info");

    try {
      var data = await mailFetch("/api/mail/test", {
        method: "POST",
        body: JSON.stringify({ to: to || undefined, verifyOnly: !to }),
      });
      setStatus(data.message || "SMTP OK.", "success");
      global.showToast?.(data.message || "Mail test succeeded.", "success");
    } catch (err) {
      setStatus(err.message || "Test failed.", "error");
      global.showToast?.(err.message || "Mail test failed.", "error");
    } finally {
      if (btn) btn.disabled = false;
    }
  };
})(typeof window !== "undefined" ? window : globalThis);
