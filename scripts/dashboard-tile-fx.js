/**
 * FutureShield — Dashboard / Reports tile count-up animations
 */
(function (global) {
  "use strict";

  const METRIC_IDS = [
    "count-managers",
    "count-advisors",
    "count-leads",
    "count-approvals",
    "count-closedsales",
    "count-revenue",
    "count-commission-total",
    "count-company-commission",
    "count-total-expenses",
    "dash-contest-progress-count",
    "dash-contest-pct",
    "reports-count-revenue",
    "reports-count-commission",
    "reports-count-company",
    "reports-count-expenses",
  ];

  function prefersReducedMotion() {
    try {
      return window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    } catch (_) {
      return false;
    }
  }

  function parseMetric(text) {
    const raw = String(text ?? "").trim();
    if (!raw || raw === "—" || raw === "-" || raw === "…") {
      return { prefix: "", suffix: "", value: null, decimals: 0 };
    }
    const m = raw.match(/^([^0-9\-]*)(-?[\d,]+(?:\.\d+)?)(.*)$/);
    if (!m) return { prefix: "", suffix: raw, value: null, decimals: 0 };
    const numStr = m[2].replace(/,/g, "");
    const value = Number(numStr);
    if (!Number.isFinite(value)) {
      return { prefix: m[1] || "", suffix: m[3] || "", value: null, decimals: 0 };
    }
    const decimals = numStr.includes(".") ? (numStr.split(".")[1] || "").length : 0;
    return {
      prefix: m[1] || "",
      suffix: m[3] || "",
      value,
      decimals: Math.min(decimals, 2),
    };
  }

  function formatMetric(value, decimals, prefix, suffix) {
    const abs = Math.abs(value);
    const formatted = abs.toLocaleString("en-IN", {
      minimumFractionDigits: decimals,
      maximumFractionDigits: decimals,
    });
    const signed = value < 0 ? "-" + formatted : formatted;
    return `${prefix}${signed}${suffix}`;
  }

  function easeOutCubic(t) {
    return 1 - Math.pow(1 - t, 3);
  }

  /**
   * Animate an element from its current numeric display to a new display string.
   * @param {HTMLElement|string} elOrId
   * @param {string|number} nextDisplay
   * @param {{ duration?: number }} [opts]
   */
  global.animateDashboardMetric = function animateDashboardMetric(elOrId, nextDisplay, opts) {
    const el = typeof elOrId === "string" ? document.getElementById(elOrId) : elOrId;
    if (!el) return;
    if (el.dataset.dashLoading === "1") return;

    const nextText = nextDisplay == null ? "—" : String(nextDisplay);
    const parsedNext = parseMetric(nextText);

    if (prefersReducedMotion() || parsedNext.value == null) {
      if (el._dashAnimRaf) cancelAnimationFrame(el._dashAnimRaf);
      el.textContent = nextText;
      el.dataset.dashMetricValue = parsedNext.value == null ? "" : String(parsedNext.value);
      return;
    }

    const fromRaw = el.dataset.dashMetricValue !== undefined && el.dataset.dashMetricValue !== ""
      ? Number(el.dataset.dashMetricValue)
      : parseMetric(el.textContent).value;
    const from = Number.isFinite(fromRaw) ? fromRaw : 0;
    const to = parsedNext.value;
    const duration = Math.max(280, Math.min(1100, (opts && opts.duration) || 750));
    const started = performance.now();

    if (el._dashAnimRaf) cancelAnimationFrame(el._dashAnimRaf);

    // Skip tiny changes
    if (Math.abs(to - from) < 0.005) {
      el.textContent = nextText;
      el.dataset.dashMetricValue = String(to);
      return;
    }

    function frame(now) {
      const t = Math.min(1, (now - started) / duration);
      const eased = easeOutCubic(t);
      const current = from + (to - from) * eased;
      el.textContent = formatMetric(
        current,
        parsedNext.decimals,
        parsedNext.prefix,
        t < 1 ? parsedNext.suffix : parsedNext.suffix
      );
      if (t < 1) {
        el._dashAnimRaf = requestAnimationFrame(frame);
      } else {
        el.textContent = nextText;
        el.dataset.dashMetricValue = String(to);
        el._dashAnimRaf = null;
      }
    }

    el._dashAnimRaf = requestAnimationFrame(frame);
  };

  /** Re-run count-up on all known dashboard / reports metrics (after bulk updates). */
  global.animateAllDashboardMetrics = function animateAllDashboardMetrics() {
    METRIC_IDS.forEach((id) => {
      const el = document.getElementById(id);
      if (!el || el.dataset.dashLoading === "1") return;
      const text = el.textContent;
      // Restart from 0 for a fresh load feel when value is numeric
      const parsed = parseMetric(text);
      if (parsed.value == null) return;
      delete el.dataset.dashMetricValue;
      el.textContent = formatMetric(0, parsed.decimals, parsed.prefix, parsed.suffix);
      global.animateDashboardMetric(el, text, { duration: 850 });
    });
  };

  global.__DASH_METRIC_IDS = METRIC_IDS;
})(typeof window !== "undefined" ? window : globalThis);
