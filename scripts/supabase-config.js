/**
 * FutureShield — Supabase browser config
 *
 * Fill SUPABASE_ANON_KEY with your full publishable key from
 * Supabase → Project Settings → API.
 *
 * DATA_BACKEND:
 *   "firebase"  — existing Firestore (default, safe)
 *   "supabase"  — use Supabase for sales / commissions / expenses / contests
 */
(function (global) {
  "use strict";

  global.__FS_CONFIG__ = Object.assign({}, global.__FS_CONFIG__ || {}, {
    dataBackend: "firebase",
    supabaseUrl: "https://luzupygeymxwgwtmysyq.supabase.co",
    // Paste your FULL anon/publishable key below (the chat value was truncated).
    supabaseAnonKey: "",
  });
})(typeof window !== "undefined" ? window : globalThis);
