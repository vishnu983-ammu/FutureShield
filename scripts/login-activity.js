/**
 * FutureShield — Login Activity & Audit Trail (Admin-only)
 * Collection: login_activity
 * Fields: userId, name, role, loginAt, logoutAt, sessionDurationMs,
 *         sessionDurationLabel, ip, userAgent, browser, active
 */
(function (global) {
  "use strict";

  var COL = "login_activity";
  var _db = null;
  var _fs = null;
  var _unsub = null;

  function esc(s) {
    return String(s ?? "")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;");
  }

  function parseUa(ua) {
    ua = String(ua || "");
    var browser = "Unknown";
    if (/Edg\//.test(ua)) browser = "Edge";
    else if (/Chrome\//.test(ua) && !/Edg\//.test(ua)) browser = "Chrome";
    else if (/Safari\//.test(ua) && !/Chrome\//.test(ua)) browser = "Safari";
    else if (/Firefox\//.test(ua)) browser = "Firefox";
    else if (/MSIE|Trident/.test(ua)) browser = "IE";
    return { userAgent: ua.slice(0, 400), browser: browser };
  }

  function formatDuration(ms) {
    if (!Number.isFinite(ms) || ms < 0) return "—";
    var sec = Math.floor(ms / 1000);
    var h = Math.floor(sec / 3600);
    var m = Math.floor((sec % 3600) / 60);
    var s = sec % 60;
    if (h > 0) return h + "h " + m + "m";
    if (m > 0) return m + "m " + s + "s";
    return s + "s";
  }

  function formatTs(value) {
    if (!value) return "—";
    var d =
      typeof value.toDate === "function"
        ? value.toDate()
        : value instanceof Date
          ? value
          : value.seconds
            ? new Date(value.seconds * 1000)
            : new Date(value);
    if (Number.isNaN(d.getTime())) return "—";
    return d.toLocaleString("en-IN", {
      day: "2-digit",
      month: "short",
      year: "numeric",
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
    });
  }

  async function resolveIp() {
    try {
      var ctrl = new AbortController();
      var t = setTimeout(function () {
        ctrl.abort();
      }, 2500);
      var res = await fetch("https://api.ipify.org?format=json", { signal: ctrl.signal });
      clearTimeout(t);
      if (!res.ok) return "";
      var data = await res.json();
      return (data && data.ip) || "";
    } catch (_) {
      return "";
    }
  }

  global.initLoginActivity = function initLoginActivity(db, fs) {
    _db = db;
    _fs = fs;
  };

  /**
   * Record a successful login. Returns activity doc id (or null).
   * Non-blocking on IP lookup — writes immediately, patches IP when ready.
   */
  global.recordLoginActivity = async function recordLoginActivity(session) {
    try {
      if (!_db || !_fs || !session) return null;
      var { addDoc, collection, serverTimestamp, updateDoc, doc } = _fs;
      var uaInfo = parseUa(typeof navigator !== "undefined" ? navigator.userAgent : "");
      var userId =
        session.managerId ||
        session.uid ||
        session.userId ||
        session.username ||
        "unknown";
      var payload = {
        userId: String(userId),
        name: session.name || session.displayName || session.username || "—",
        role: session.role || "unknown",
        loginAt: serverTimestamp(),
        logoutAt: null,
        sessionDurationMs: null,
        sessionDurationLabel: null,
        ip: "",
        userAgent: uaInfo.userAgent,
        browser: uaInfo.browser,
        active: true,
        createdAt: serverTimestamp(),
      };
      var ref = await addDoc(collection(_db, COL), payload);
      try {
        sessionStorage.setItem("fs_login_activity_id", ref.id);
        sessionStorage.setItem("fs_login_activity_at", String(Date.now()));
      } catch (_) { /* ignore */ }

      resolveIp().then(function (ip) {
        if (!ip) return;
        updateDoc(doc(_db, COL, ref.id), { ip: ip }).catch(function (err) {
          console.warn("[LoginActivity] IP patch failed:", err);
        });
      });

      return ref.id;
    } catch (err) {
      console.warn("[LoginActivity] record failed (non-blocking):", err);
      return null;
    }
  };

  /** Close active session row on logout (session duration). */
  global.closeLoginActivity = async function closeLoginActivity() {
    try {
      if (!_db || !_fs) return;
      var id = null;
      var startedAt = null;
      try {
        id = sessionStorage.getItem("fs_login_activity_id");
        startedAt = Number(sessionStorage.getItem("fs_login_activity_at") || 0);
        sessionStorage.removeItem("fs_login_activity_id");
        sessionStorage.removeItem("fs_login_activity_at");
      } catch (_) { /* ignore */ }
      if (!id) return;

      var { updateDoc, doc, serverTimestamp } = _fs;
      var durationMs = startedAt ? Math.max(0, Date.now() - startedAt) : null;
      await updateDoc(doc(_db, COL, id), {
        logoutAt: serverTimestamp(),
        active: false,
        sessionDurationMs: durationMs,
        sessionDurationLabel: formatDuration(durationMs),
      });
    } catch (err) {
      console.warn("[LoginActivity] close failed (non-blocking):", err);
    }
  };

  global.renderLoginActivityPage = function renderLoginActivityPage(rows) {
    if (global._session?.role !== "admin") return;
    var tbody = document.getElementById("login-activity-table-body");
    var activeEl = document.getElementById("login-activity-active-count");
    var totalEl = document.getElementById("login-activity-total-count");
    if (!tbody) return;

    var list = (rows || []).slice();
    var activeCount = list.filter(function (r) {
      return r.active === true;
    }).length;
    if (activeEl) activeEl.textContent = String(activeCount);
    if (totalEl) totalEl.textContent = String(list.length);

    if (!list.length) {
      tbody.innerHTML =
        '<tr><td colspan="8" class="text-center py-14 text-gray-400 text-sm">No login activity recorded yet.</td></tr>';
      return;
    }

    tbody.innerHTML = list
      .map(function (r) {
        var activeBadge = r.active
          ? '<span class="inline-block text-xs font-semibold px-2.5 py-1 rounded-full bg-emerald-100 text-emerald-700">Active</span>'
          : '<span class="inline-block text-xs font-semibold px-2.5 py-1 rounded-full bg-gray-100 text-gray-500">Ended</span>';
        var roleCls =
          r.role === "admin"
            ? "bg-violet-100 text-violet-700"
            : r.role === "manager"
              ? "bg-sky-100 text-sky-700"
              : "bg-amber-100 text-amber-700";
        var duration =
          r.sessionDurationLabel ||
          (r.active && r._clientLoginAt
            ? formatDuration(Date.now() - r._clientLoginAt)
            : r.active
              ? "In progress"
              : "—");
        return (
          '<tr class="border-b border-gray-50 hover:bg-slate-50/60 transition-colors">' +
          '<td class="px-5 py-3 text-sm font-medium text-gray-800">' +
          esc(r.name) +
          "</td>" +
          '<td class="px-5 py-3 text-xs font-mono text-gray-500">' +
          esc(r.userId) +
          "</td>" +
          '<td class="px-5 py-3"><span class="text-xs font-semibold px-2 py-0.5 rounded-full ' +
          roleCls +
          '">' +
          esc(r.role) +
          "</span></td>" +
          '<td class="px-5 py-3 text-sm text-gray-700 whitespace-nowrap">' +
          esc(formatTs(r.loginAt)) +
          "</td>" +
          '<td class="px-5 py-3 text-sm text-gray-500 whitespace-nowrap">' +
          esc(r.logoutAt ? formatTs(r.logoutAt) : "—") +
          "</td>" +
          '<td class="px-5 py-3 text-sm text-gray-600">' +
          esc(duration) +
          "</td>" +
          '<td class="px-5 py-3 text-xs text-gray-500"><span class="font-medium text-gray-700">' +
          esc(r.browser || "—") +
          '</span><br/><span class="font-mono">' +
          esc(r.ip || "—") +
          "</span></td>" +
          '<td class="px-5 py-3">' +
          activeBadge +
          "</td>" +
          "</tr>"
        );
      })
      .join("");
  };

  global.startLoginActivityListener = function startLoginActivityListener() {
    if (!_db || !_fs) return;
    if (global._session?.role !== "admin") {
      global.stopLoginActivityListener();
      return;
    }
    if (_unsub) return;

    var { collection, query, orderBy, limit, onSnapshot } = _fs;
    try {
      var q = query(collection(_db, COL), orderBy("loginAt", "desc"), limit(200));
      _unsub = onSnapshot(
        q,
        function (snap) {
          var rows = [];
          snap.forEach(function (d) {
            var data = d.data() || {};
            var loginAt = data.loginAt;
            var clientMs = null;
            if (loginAt && typeof loginAt.toDate === "function") {
              clientMs = loginAt.toDate().getTime();
            } else if (loginAt && loginAt.seconds) {
              clientMs = loginAt.seconds * 1000;
            }
            rows.push(Object.assign({ id: d.id, _clientLoginAt: clientMs }, data));
          });
          global._loginActivityCache = rows;
          global.renderLoginActivityPage(rows);
        },
        function (err) {
          console.warn("[LoginActivity] listener error:", err);
        }
      );
    } catch (err) {
      console.warn("[LoginActivity] failed to start listener:", err);
    }
  };

  global.stopLoginActivityListener = function stopLoginActivityListener() {
    if (typeof _unsub === "function") {
      try {
        _unsub();
      } catch (_) { /* ignore */ }
    }
    _unsub = null;
  };
})(typeof window !== "undefined" ? window : globalThis);
