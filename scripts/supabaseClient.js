/**
 * FutureShield — Supabase client (browser)
 * Loads @supabase/supabase-js from CDN and exposes window.supabaseClient.
 */
(function (global) {
  "use strict";

  function resolvedCfg() {
    var cfg = global.__FS_CONFIG__ || {};
    var url =
      (typeof global.fsEnv === "function" && global.fsEnv("SUPABASE_URL")) ||
      (cfg.supabaseUrl || "").trim();
    var key =
      (typeof global.fsEnv === "function" && global.fsEnv("SUPABASE_ANON_KEY")) ||
      (cfg.supabaseAnonKey || "").trim();
    var backend =
      (typeof global.fsEnv === "function" && global.fsEnv("DATA_BACKEND")) ||
      cfg.dataBackend ||
      "firebase";
    return { url: String(url || "").trim(), key: String(key || "").trim(), backend: backend };
  }

  global._supabaseReadyPromise = null;
  global.supabaseClient = null;

  global.isSupabaseBackend = function isSupabaseBackend() {
    return String(resolvedCfg().backend || "firebase").toLowerCase() === "supabase";
  };

  global.initSupabaseClient = async function initSupabaseClient() {
    if (global.supabaseClient) return global.supabaseClient;
    if (global._supabaseReadyPromise) return global._supabaseReadyPromise;

    global._supabaseReadyPromise = (async function () {
      var resolved = resolvedCfg();
      var url = resolved.url;
      var key = resolved.key;
      if (!url || !key) {
        console.warn(
          "[Supabase] Missing URL or anon key. Set SUPABASE_URL / SUPABASE_ANON_KEY via env or scripts/supabase-config.js"
        );
        return null;
      }
      var mod = await import(
        "https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2.49.8/+esm"
      );
      var client = mod.createClient(url, key, {
        auth: { persistSession: false, autoRefreshToken: false },
      });
      global.supabaseClient = client;
      console.info("[Supabase] client ready", url);
      return client;
    })();

    return global._supabaseReadyPromise;
  };
})(typeof window !== "undefined" ? window : globalThis);
