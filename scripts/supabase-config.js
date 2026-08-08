/**
 * FutureShield — Supabase browser config (placeholders + env overlays)
 *
 * Prefer env vars (Netlify / .env → scripts/env.generated.js via generate-env-config.js):
 *   SUPABASE_URL / VITE_SUPABASE_URL
 *   SUPABASE_ANON_KEY / VITE_SUPABASE_ANON_KEY
 *   DATA_BACKEND = "firebase" | "supabase"
 *
 * Hardcoded values below are local-dev fallbacks only.
 */
(function (global) {
  "use strict";

  global.__FS_CONFIG__ = Object.assign({}, global.__FS_CONFIG__ || {}, {
    dataBackend: "firebase",
    supabaseUrl: "https://luzupygeymxwgwtmysyq.supabase.co",
    // Paste your FULL anon/publishable key below when not using env injection.
    supabaseAnonKey: "",
  });
})(typeof window !== "undefined" ? window : globalThis);
