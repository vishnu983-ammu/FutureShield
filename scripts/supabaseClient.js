/**
 * FutureShield — Supabase client (browser)
 * Loads @supabase/supabase-js from CDN and exposes window.supabaseClient.
 */
(function (global) {
  "use strict";

  var cfg = global.__FS_CONFIG__ || {};
  var url = (cfg.supabaseUrl || "").trim();
  var key = (cfg.supabaseAnonKey || "").trim();

  global._supabaseReadyPromise = null;
  global.supabaseClient = null;

  global.isSupabaseBackend = function isSupabaseBackend() {
    return String(cfg.dataBackend || "firebase").toLowerCase() === "supabase";
  };

  global.initSupabaseClient = async function initSupabaseClient() {
    if (global.supabaseClient) return global.supabaseClient;
    if (global._supabaseReadyPromise) return global._supabaseReadyPromise;

    global._supabaseReadyPromise = (async function () {
      if (!url || !key) {
        console.warn(
          "[Supabase] Missing URL or anon key. Set them in scripts/supabase-config.js"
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
