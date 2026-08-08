/**
 * FutureShield — browser + Node env resolver
 *
 * Reads Mail API / Supabase credentials from (first match wins):
 *   1. process.env       (Node; Netlify inject via generate-env-config.js)
 *   2. window.__FS_ENV__ (scripts/env.generated.js)
 *   3. window.__FS_CONFIG__ fallbacks (supabase-config.js placeholders)
 *
 * SMTP passwords stay on the mail-server only — never inject SMTP_PASS into the browser.
 * Netlify build runs `node scripts/generate-env-config.js` before publish.
 */
(function (global) {
  "use strict";

  function fromProcess(key) {
    try {
      if (typeof process !== "undefined" && process.env && process.env[key] != null) {
        var v = String(process.env[key]).trim();
        if (v) return v;
      }
    } catch (_) { /* ignore */ }
    return "";
  }

  function fromWindowBags(key) {
    var bags = [global.__FS_ENV__, global.__FS_CONFIG__];
    for (var i = 0; i < bags.length; i++) {
      var bag = bags[i];
      if (bag && bag[key] != null && String(bag[key]).trim() !== "") {
        return String(bag[key]).trim();
      }
    }
    return "";
  }

  /** Resolve a single key, trying Vite-style VITE_ prefix as alternate. */
  function env(key, fallback) {
    var aliases = [key];
    if (key.indexOf("VITE_") !== 0) aliases.push("VITE_" + key);
    if (key.indexOf("VITE_") === 0) aliases.push(key.slice(5));

    for (var i = 0; i < aliases.length; i++) {
      var k = aliases[i];
      var v = fromProcess(k) || fromWindowBags(k);
      if (v) return v;
    }
    if (key === "SUPABASE_URL" || key === "VITE_SUPABASE_URL") {
      return fromWindowBags("supabaseUrl") || (fallback || "");
    }
    if (key === "SUPABASE_ANON_KEY" || key === "VITE_SUPABASE_ANON_KEY") {
      return fromWindowBags("supabaseAnonKey") || (fallback || "");
    }
    return fallback || "";
  }

  var resolved = {
    MAIL_API_URL: env("MAIL_API_URL") || env("VITE_MAIL_API_URL"),
    MAIL_SECRET: env("MAIL_SECRET") || env("VITE_MAIL_SECRET"),
    SUPABASE_URL: env("SUPABASE_URL") || env("VITE_SUPABASE_URL"),
    SUPABASE_ANON_KEY: env("SUPABASE_ANON_KEY") || env("VITE_SUPABASE_ANON_KEY"),
    DATA_BACKEND: env("DATA_BACKEND") || fromWindowBags("dataBackend") || "firebase",
    APP_DASHBOARD_URL:
      env("APP_DASHBOARD_URL") ||
      (typeof location !== "undefined" ? location.origin : ""),
  };

  global.__FS_RESOLVED_ENV__ = resolved;
  global.fsEnv = function fsEnv(key, fallback) {
    if (key && Object.prototype.hasOwnProperty.call(resolved, key) && resolved[key]) {
      return resolved[key];
    }
    return env(key, fallback);
  };
  global.fsEnvAll = function fsEnvAll() {
    return Object.assign({}, resolved);
  };

  global.__FS_CONFIG__ = Object.assign({}, global.__FS_CONFIG__ || {}, {
    supabaseUrl: resolved.SUPABASE_URL || (global.__FS_CONFIG__ && global.__FS_CONFIG__.supabaseUrl) || "",
    supabaseAnonKey:
      resolved.SUPABASE_ANON_KEY || (global.__FS_CONFIG__ && global.__FS_CONFIG__.supabaseAnonKey) || "",
    dataBackend:
      resolved.DATA_BACKEND || (global.__FS_CONFIG__ && global.__FS_CONFIG__.dataBackend) || "firebase",
    mail: {
      apiUrl: resolved.MAIL_API_URL,
      // Secret may be empty in static builds — set via localStorage fs_mail_secret
      secretConfigured: !!resolved.MAIL_SECRET,
    },
  });
})(typeof window !== "undefined" ? window : globalThis);
