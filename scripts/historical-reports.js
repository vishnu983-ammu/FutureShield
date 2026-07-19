/**
 * FutureShield — Historical Reports page helpers
 * Thin page module for /reports. Period state lives in
 * window._dashboardFilterState (scripts/dashboard-historical.js)
 * so Dashboard financial tiles stay in sync.
 */
(function (global) {
  "use strict";

  global.initHistoricalReportsPage = function initHistoricalReportsPage() {
    if (global._session?.role !== "admin") {
      if (typeof global.showToast === "function") {
        global.showToast("Historical reports are available to admins only.", "error");
      }
      if (typeof global.showSection === "function") {
        global.showSection("dashboard");
      }
      return;
    }
    if (typeof global.initDashboardHistoricalReporting === "function") {
      global.initDashboardHistoricalReporting();
    }
    if (typeof global.refreshReportsPageBreakdown === "function") {
      global.refreshReportsPageBreakdown();
    }
  };
})(typeof window !== "undefined" ? window : globalThis);
