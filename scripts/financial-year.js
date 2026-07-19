/**
 * FutureShield — Financial Year helpers + yearly_ledger carry-forward
 *
 * FY definition (India): Apr 1 – Mar 31
 * FY key "2026-27" = 2026-04-01 → 2027-03-31
 *
 * Company Commission:
 *   Current FY Commission = sum(sale.totalCommission in FY) − sum(paid expenses in FY)
 *   Opening Balance       = previous FY closing (from yearly_ledger)
 *   Lifetime Total        = Opening + Current FY Commission
 */
(function (global) {
  "use strict";

  const LEDGER_COL = "yearly_ledger";

  function engine() {
    return global.CommissionEngine || null;
  }

  function pad2(n) {
    return String(n).padStart(2, "0");
  }

  /** @returns {string} e.g. "2026-27" */
  global.getFinancialYearKey = function getFinancialYearKey(dateInput) {
    const d = dateInput instanceof Date ? dateInput : new Date();
    const y = d.getFullYear();
    const m = d.getMonth() + 1;
    if (m <= 3) {
      return `${y - 1}-${String(y).slice(-2)}`;
    }
    return `${y}-${String(y + 1).slice(-2)}`;
  };

  global.parseFinancialYearKey = function parseFinancialYearKey(fyKey) {
    const m = String(fyKey || "").match(/^(\d{4})-(\d{2})$/);
    if (!m) return null;
    const startYear = Number(m[1]);
    const endSuffix = Number(m[2]);
    const endYear = startYear + 1;
    // Validate short year matches
    if (Number(String(endYear).slice(-2)) !== endSuffix) {
      // Still accept if user picked from our dropdown
    }
    return {
      fyKey: `${startYear}-${pad2(endYear % 100)}`,
      startYear,
      endYear: startYear + 1,
      label: `FY ${startYear}-${pad2((startYear + 1) % 100)}`,
      fromMonthKey: `${startYear}-04`,
      toMonthKey: `${startYear + 1}-03`,
      fromDate: new Date(startYear, 3, 1, 0, 0, 0, 0),
      toDate: new Date(startYear + 1, 2, 31, 23, 59, 59, 999),
    };
  };

  global.listFinancialYearOptions = function listFinancialYearOptions(now, yearsBack) {
    const ref = now instanceof Date ? now : new Date();
    const back = yearsBack == null ? 6 : yearsBack;
    const current = global.getFinancialYearKey(ref);
    const parsed = global.parseFinancialYearKey(current);
    const startY = parsed.startYear;
    const opts = [];
    for (let i = 0; i < back; i++) {
      const sy = startY - i;
      const key = `${sy}-${pad2((sy + 1) % 100)}`;
      const p = global.parseFinancialYearKey(key);
      opts.push({ key: p.fyKey, label: p.label, fromMonthKey: p.fromMonthKey, toMonthKey: p.toMonthKey });
    }
    return opts;
  };

  global.getFyMonthRange = function getFyMonthRange(fyKey) {
    const p = global.parseFinancialYearKey(fyKey || global.getFinancialYearKey());
    if (!p) return null;
    return {
      fyKey: p.fyKey,
      label: p.label,
      fromDate: p.fromMonthKey,
      toDate: p.toMonthKey,
      mode: "fy",
    };
  };

  function salePoolAmount(sale) {
    const total = Number(sale?.totalCommission);
    if (total > 0) return total;
    const adv = Number(sale?.advisorCommission) || 0;
    const mgr = Number(sale?.managerCommission) || 0;
    const co = Number(sale?.companyCommission) || 0;
    if (adv || mgr || co) return adv + mgr + co;
    if (typeof global.getSaleCommissionValues === "function") {
      const v = global.getSaleCommissionValues(sale);
      return (Number(v.total) || 0) + (Number(sale?.companyCommission) || 0);
    }
    return 0;
  }

  global.getSalesInFinancialYear = function getSalesInFinancialYear(fyKey) {
    const range = global.getFyMonthRange(fyKey);
    if (!range) return [];
    const scoped = typeof global.getScopedClosedSales === "function"
      ? global.getScopedClosedSales()
      : (global._closedSalesCache || []);
    const eng = engine();
    if (eng?.saleInMonthRange) {
      return scoped.filter((s) => eng.saleInMonthRange(s, range.fromDate, range.toDate));
    }
    return scoped.filter((s) => s.approvalStatus === "approved");
  };

  global.getExpensesInFinancialYear = function getExpensesInFinancialYear(fyKey) {
    const range = global.getFyMonthRange(fyKey);
    if (!range) return [];
    if (typeof global.getPaidExpensesInRange === "function") {
      return global.getPaidExpensesInRange(range.fromDate, range.toDate);
    }
    return (global._expensesCache || []).filter((e) => e.paymentStatus === "paid");
  };

  /**
   * Compute FY activity + opening/lifetime from ledger cache.
   * @returns {{
   *   fyKey, label, openingBalance, commissionPool, paidExpenses,
   *   fyCommission, lifetimeTotal, closingBalance, status
   * }}
   */
  global.computeFinancialYearCommission = function computeFinancialYearCommission(fyKey) {
    const parsed = global.parseFinancialYearKey(fyKey || global.getFinancialYearKey());
    const key = parsed.fyKey;
    const sales = global.getSalesInFinancialYear(key);
    const expenses = global.getExpensesInFinancialYear(key);
    const commissionPool = sales.reduce((a, s) => a + salePoolAmount(s), 0);
    const paidExpenses = expenses.reduce((a, e) => a + (Number(e.amount) || 0), 0);
    const fyCommission = commissionPool - paidExpenses;

    const ledger = (global._yearlyLedgerCache || {})[key] || null;
    const prevKey = `${parsed.startYear - 1}-${pad2(parsed.startYear % 100)}`;
    const prevLedger = (global._yearlyLedgerCache || {})[prevKey] || null;

    let openingBalance = 0;
    if (ledger && Number.isFinite(Number(ledger.openingBalance))) {
      openingBalance = Number(ledger.openingBalance) || 0;
    } else if (prevLedger && Number.isFinite(Number(prevLedger.closingBalance))) {
      openingBalance = Number(prevLedger.closingBalance) || 0;
    }

    const lifetimeTotal = openingBalance + fyCommission;
    const closingBalance = lifetimeTotal;

    return {
      fyKey: key,
      label: parsed.label,
      fromMonthKey: parsed.fromMonthKey,
      toMonthKey: parsed.toMonthKey,
      openingBalance: parseFloat(openingBalance.toFixed(2)),
      commissionPool: parseFloat(commissionPool.toFixed(2)),
      paidExpenses: parseFloat(paidExpenses.toFixed(2)),
      fyCommission: parseFloat(fyCommission.toFixed(2)),
      lifetimeTotal: parseFloat(lifetimeTotal.toFixed(2)),
      closingBalance: parseFloat(closingBalance.toFixed(2)),
      status: ledger?.status || "open",
      salesCount: sales.length,
      expensesCount: expenses.length,
    };
  };

  global._yearlyLedgerCache = global._yearlyLedgerCache || {};

  global.getLedgerDocId = function getLedgerDocId(fyKey) {
    return String(fyKey || "").trim();
  };

  /**
   * Ensure yearly_ledger docs exist for previous (if closed) and current FY.
   * Closes any past-ended FY that is still open (missed cron safety net).
   * Requires closed_sales + expenses caches to be loaded before closing years.
   */
  global.ensureYearlyLedger = async function ensureYearlyLedger(db, fs) {
    if (global._session?.role !== "admin" || !db || !fs) return;
    const { doc, getDoc, setDoc, collection, getDocs, serverTimestamp } = fs;

    // Hydrate cache
    try {
      const snap = await getDocs(collection(db, LEDGER_COL));
      const map = {};
      snap.docs.forEach((d) => {
        map[d.id] = { id: d.id, ...d.data() };
      });
      global._yearlyLedgerCache = map;
    } catch (err) {
      console.warn("[FY] load yearly_ledger failed:", err);
    }

    const salesReady = Array.isArray(global._closedSalesCache);
    const expensesReady = Array.isArray(global._expensesCache);
    const now = new Date();
    const currentKey = global.getFinancialYearKey(now);
    const currentParsed = global.parseFinancialYearKey(currentKey);

    // Without transaction caches, only seed opening balance from previous ledger (no close)
    if (!salesReady || !expensesReady) {
      const prevKey = `${currentParsed.startYear - 1}-${pad2(currentParsed.startYear % 100)}`;
      const prev = global._yearlyLedgerCache[prevKey];
      const opening = prev && Number.isFinite(Number(prev.closingBalance))
        ? Number(prev.closingBalance)
        : (Number(global._yearlyLedgerCache[currentKey]?.openingBalance) || 0);
      const curSnap = await getDoc(doc(db, LEDGER_COL, currentKey));
      if (!curSnap.exists()) {
        await setDoc(doc(db, LEDGER_COL, currentKey), {
          fyKey: currentKey,
          label: currentParsed.label,
          fromMonthKey: currentParsed.fromMonthKey,
          toMonthKey: currentParsed.toMonthKey,
          openingBalance: opening,
          status: "open",
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
          createdBy: global._session?.username || "admin",
        }, { merge: true });
        global._yearlyLedgerCache[currentKey] = {
          id: currentKey,
          fyKey: currentKey,
          openingBalance: opening,
          status: "open",
        };
      }
      return { deferred: true };
    }

    // Close any FY whose end date is before now and still open (oldest first → correct openings)
    const options = global.listFinancialYearOptions(now, 8).slice().reverse();
    for (const opt of options) {
      const p = global.parseFinancialYearKey(opt.key);
      if (!p) continue;
      const ended = now > p.toDate;
      const existing = global._yearlyLedgerCache[opt.key];
      if (ended && (!existing || existing.status !== "closed")) {
        await global.closeFinancialYearLedger(db, fs, opt.key, { source: "ensure" });
      }
    }

    // Ensure current FY doc exists with correct opening
    const prevKey = `${currentParsed.startYear - 1}-${pad2(currentParsed.startYear % 100)}`;
    const prev = global._yearlyLedgerCache[prevKey];
    const opening = prev && Number.isFinite(Number(prev.closingBalance))
      ? Number(prev.closingBalance)
      : 0;
    const curSnap = await getDoc(doc(db, LEDGER_COL, currentKey));
    const stats = global.computeFinancialYearCommission(currentKey);
    const payload = {
      fyKey: currentKey,
      label: currentParsed.label,
      fromMonthKey: currentParsed.fromMonthKey,
      toMonthKey: currentParsed.toMonthKey,
      openingBalance: opening,
      commissionPool: stats.commissionPool,
      paidExpenses: stats.paidExpenses,
      fyCommission: stats.fyCommission,
      closingBalance: opening + stats.fyCommission,
      status: "open",
      updatedAt: serverTimestamp(),
    };
    if (!curSnap.exists()) {
      payload.createdAt = serverTimestamp();
      payload.createdBy = global._session?.username || "admin";
    }
    await setDoc(doc(db, LEDGER_COL, currentKey), payload, { merge: true });
    global._yearlyLedgerCache[currentKey] = {
      ...(global._yearlyLedgerCache[currentKey] || {}),
      ...payload,
      id: currentKey,
      updatedAt: new Date(),
    };
    return { deferred: false, fyKey: currentKey };
  };

  global.scheduleEnsureYearlyLedger = function scheduleEnsureYearlyLedger(db, fs) {
    if (global._session?.role !== "admin" || !db || !fs) return;
    if (global._fyEnsureTimer) clearTimeout(global._fyEnsureTimer);
    global._fyEnsureTimer = setTimeout(() => {
      global.ensureYearlyLedger(db, fs).catch((err) => console.warn("[FY] ensure:", err));
    }, 800);
  };

  /** Persist closing for a completed FY and seed next FY opening. */
  global.closeFinancialYearLedger = async function closeFinancialYearLedger(db, fs, fyKey, meta) {
    const { doc, setDoc, serverTimestamp } = fs;
    const parsed = global.parseFinancialYearKey(fyKey);
    if (!parsed) throw new Error("Invalid FY key");

    const prevKey = `${parsed.startYear - 1}-${pad2(parsed.startYear % 100)}`;
    const prev = global._yearlyLedgerCache[prevKey];
    const opening = prev && Number.isFinite(Number(prev.closingBalance))
      ? Number(prev.closingBalance)
      : (Number(global._yearlyLedgerCache[fyKey]?.openingBalance) || 0);

    const stats = global.computeFinancialYearCommission(fyKey);
    const closing = opening + stats.fyCommission;

    const closedPayload = {
      fyKey,
      label: parsed.label,
      fromMonthKey: parsed.fromMonthKey,
      toMonthKey: parsed.toMonthKey,
      openingBalance: parseFloat(opening.toFixed(2)),
      commissionPool: stats.commissionPool,
      paidExpenses: stats.paidExpenses,
      fyCommission: stats.fyCommission,
      closingBalance: parseFloat(closing.toFixed(2)),
      status: "closed",
      closedAt: serverTimestamp(),
      closeSource: meta?.source || "manual",
      updatedAt: serverTimestamp(),
    };
    await setDoc(doc(db, LEDGER_COL, fyKey), closedPayload, { merge: true });
    global._yearlyLedgerCache[fyKey] = {
      ...(global._yearlyLedgerCache[fyKey] || {}),
      ...closedPayload,
      id: fyKey,
      closedAt: new Date(),
    };

    // Seed next FY opening
    const nextKey = `${parsed.endYear}-${pad2((parsed.endYear + 1) % 100)}`;
    const nextParsed = global.parseFinancialYearKey(nextKey);
    await setDoc(
      doc(db, LEDGER_COL, nextKey),
      {
        fyKey: nextKey,
        label: nextParsed.label,
        fromMonthKey: nextParsed.fromMonthKey,
        toMonthKey: nextParsed.toMonthKey,
        openingBalance: parseFloat(closing.toFixed(2)),
        status: "open",
        seededFrom: fyKey,
        updatedAt: serverTimestamp(),
        createdAt: serverTimestamp(),
      },
      { merge: true }
    );
    global._yearlyLedgerCache[nextKey] = {
      ...(global._yearlyLedgerCache[nextKey] || {}),
      id: nextKey,
      fyKey: nextKey,
      openingBalance: closing,
      status: "open",
    };

    console.info("[FY] Closed", fyKey, "closing=", closing, "→ opening of", nextKey);
    return closedPayload;
  };

  /** Refresh live open FY stats onto the ledger doc (non-closing). */
  global.syncOpenFinancialYearStats = async function syncOpenFinancialYearStats(db, fs) {
    if (!db || !fs || global._session?.role !== "admin") return;
    const { doc, setDoc, serverTimestamp } = fs;
    const key = global.getFinancialYearKey();
    const stats = global.computeFinancialYearCommission(key);
    await setDoc(
      doc(db, LEDGER_COL, key),
      {
        commissionPool: stats.commissionPool,
        paidExpenses: stats.paidExpenses,
        fyCommission: stats.fyCommission,
        closingBalance: stats.lifetimeTotal,
        openingBalance: stats.openingBalance,
        status: "open",
        updatedAt: serverTimestamp(),
      },
      { merge: true }
    );
    global._yearlyLedgerCache[key] = {
      ...(global._yearlyLedgerCache[key] || {}),
      ...stats,
      id: key,
      status: "open",
    };
  };

  global.startYearlyLedgerListener = function startYearlyLedgerListener(db, fs) {
    if (!db || !fs || global._session?.role !== "admin") return;
    if (global._unsubYearlyLedger) {
      try { global._unsubYearlyLedger(); } catch (_) { /* ignore */ }
    }
    const { collection, onSnapshot } = fs;
    global._unsubYearlyLedger = onSnapshot(
      collection(db, LEDGER_COL),
      (snap) => {
        const map = {};
        snap.docs.forEach((d) => {
          map[d.id] = { id: d.id, ...d.data() };
        });
        global._yearlyLedgerCache = map;
        if (typeof global.refreshDashboardSummaryTiles === "function") {
          global.refreshDashboardSummaryTiles();
        }
        if (typeof global.refreshReportsPageBreakdown === "function") {
          global.refreshReportsPageBreakdown();
        }
      },
      (err) => console.warn("[FY] yearly_ledger listener:", err)
    );
  };
})(typeof window !== "undefined" ? window : globalThis);
