/**
 * FutureShield — browser mail notification client (SMTP backend)
 * Calls mail-server.js over SMTP/webmail (Nodemailer backend).
 * All sends are fire-and-forget; failures only console.warn.
 *
 * window.FsEmail API (stable for call sites):
 *   notifyManagerWelcome(payload)
 *   notifyCustomerSaleThanks(payload)
 *   notifyManagerPayoutReleased(payload)
 *   notifyAdvisorPayoutReleased(payload)  // also notifies manager
 */
(function (global) {
  "use strict";

  function mailApiUrl() {
    try {
      var fromLs = localStorage.getItem("fs_mail_api_url");
      if (fromLs && String(fromLs).trim()) return String(fromLs).trim().replace(/\/$/, "");
    } catch (_) { /* ignore */ }
    var fromEnv =
      (typeof global.fsEnv === "function" &&
        (global.fsEnv("MAIL_API_URL") || global.fsEnv("VITE_MAIL_API_URL"))) ||
      (global.__FS_ENV__ && (global.__FS_ENV__.MAIL_API_URL || global.__FS_ENV__.VITE_MAIL_API_URL)) ||
      "";
    if (fromEnv) return String(fromEnv).trim().replace(/\/$/, "");
    try {
      if (location.protocol === "https:") return "https://localhost:3004";
      return "http://localhost:3004";
    } catch (_) {
      return "http://localhost:3004";
    }
  }

  function mailSecret() {
    try {
      var fromLs = localStorage.getItem("fs_mail_secret");
      if (fromLs && String(fromLs).trim()) return String(fromLs).trim();
    } catch (_) { /* ignore */ }
    return (
      (typeof global.fsEnv === "function" &&
        (global.fsEnv("MAIL_SECRET") || global.fsEnv("VITE_MAIL_SECRET"))) ||
      (global.__FS_ENV__ && (global.__FS_ENV__.MAIL_SECRET || global.__FS_ENV__.VITE_MAIL_SECRET)) ||
      ""
    );
  }

  async function postNotify(type, payload) {
    var base = mailApiUrl();
    var secret = mailSecret();
    if (!base) {
      console.warn("[Mail] MAIL_API_URL not set — skipped " + type);
      return false;
    }
    if (!secret) {
      console.warn(
        "[Mail] MAIL_SECRET not set (env or localStorage fs_mail_secret) — skipped " + type
      );
      return false;
    }

    var ctrl = typeof AbortController !== "undefined" ? new AbortController() : null;
    var timer = null;
    if (ctrl) {
      timer = setTimeout(function () {
        try {
          ctrl.abort();
        } catch (_) { /* ignore */ }
      }, 15000);
    }

    try {
      var res = await fetch(base + "/api/mail/notify", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: "Bearer " + secret,
        },
        body: JSON.stringify({ type: type, payload: payload || {} }),
        signal: ctrl ? ctrl.signal : undefined,
      });
      var data = null;
      try {
        data = await res.json();
      } catch (_) {
        data = null;
      }
      if (!res.ok || (data && data.ok === false)) {
        console.warn(
          "[Mail] " + type + " delivery issue:",
          (data && (data.error || JSON.stringify(data.results))) || res.status
        );
        return false;
      }
      console.info("[Mail] " + type + " accepted by mail server");
      return true;
    } catch (err) {
      console.warn(
        "[Mail] " + type + " failed (non-blocking):",
        err && (err.name === "AbortError" ? "timeout" : err.message || err)
      );
      return false;
    } finally {
      if (timer) clearTimeout(timer);
    }
  }

  function fire(type, payload) {
    try {
      Promise.resolve()
        .then(function () {
          return postNotify(type, payload);
        })
        .catch(function (err) {
          console.warn("[Mail] unexpected error (non-blocking):", err);
        });
    } catch (err) {
      console.warn("[Mail] unexpected error (non-blocking):", err);
    }
  }

  global.FsEmail = {
    notifyManagerWelcome: function (payload) {
      fire("manager_welcome", payload);
    },
    notifyCustomerSaleThanks: function (payload) {
      var email = payload && String(payload.email || "").trim();
      if (!email) return;
      fire("customer_thanks", payload);
    },
    notifyManagerPayoutReleased: function (payload) {
      fire("manager_payout", payload);
    },
    notifyAdvisorPayoutReleased: function (payload) {
      // Server sends advisor email + manager notice when managerEmail is present
      fire("advisor_payout", payload);
    },
  };
})(typeof window !== "undefined" ? window : globalThis);
