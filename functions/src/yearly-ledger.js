/**
 * Financial Year carry-forward for Company Commission.
 * FY = Apr 1 – Mar 31. Closing = opening + (commission pool − paid expenses).
 */
"use strict";

const admin = require("firebase-admin");

function pad2(n) {
  return String(n).padStart(2, "0");
}

function getFinancialYearKey(dateInput) {
  const d = dateInput instanceof Date ? dateInput : new Date();
  const y = d.getFullYear();
  const m = d.getMonth() + 1;
  if (m <= 3) return `${y - 1}-${String(y).slice(-2)}`;
  return `${y}-${String(y + 1).slice(-2)}`;
}

function parseFinancialYearKey(fyKey) {
  const m = String(fyKey || "").match(/^(\d{4})-(\d{2})$/);
  if (!m) return null;
  const startYear = Number(m[1]);
  return {
    fyKey: `${startYear}-${pad2((startYear + 1) % 100)}`,
    startYear,
    endYear: startYear + 1,
    label: `FY ${startYear}-${pad2((startYear + 1) % 100)}`,
    fromMonthKey: `${startYear}-04`,
    toMonthKey: `${startYear + 1}-03`,
    fromDate: new Date(startYear, 3, 1, 0, 0, 0, 0),
    toDate: new Date(startYear + 1, 2, 31, 23, 59, 59, 999),
  };
}

function toDateSafe(v) {
  if (!v) return null;
  if (v instanceof Date) return Number.isNaN(v.getTime()) ? null : v;
  if (typeof v.toDate === "function") {
    try {
      const d = v.toDate();
      return Number.isNaN(d.getTime()) ? null : d;
    } catch (_) {
      return null;
    }
  }
  if (typeof v.seconds === "number") {
    const d = new Date(v.seconds * 1000);
    return Number.isNaN(d.getTime()) ? null : d;
  }
  const d = new Date(v);
  return Number.isNaN(d.getTime()) ? null : d;
}

function monthKeyFromDate(d) {
  if (!d) return null;
  return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}`;
}

function saleMonthKey(sale) {
  const d =
    toDateSafe(sale.saleDate) ||
    toDateSafe(sale.approvedAt) ||
    toDateSafe(sale.submittedAt) ||
    toDateSafe(sale.createdAt);
  if (d) return monthKeyFromDate(d);
  if (sale.commissionMonthKey) return sale.commissionMonthKey;
  return null;
}

function expenseMonthKey(exp) {
  const d =
    toDateSafe(exp.paidAt) ||
    toDateSafe(exp.approvedAt) ||
    toDateSafe(exp.createdAt);
  return monthKeyFromDate(d) || exp.monthKey || null;
}

function inMonthRange(mk, fromKey, toKey) {
  if (!mk) return false;
  return mk >= fromKey && mk <= toKey;
}

function salePoolAmount(sale) {
  const total = Number(sale.totalCommission);
  if (total > 0) return total;
  const adv = Number(sale.advisorCommission) || 0;
  const mgr = Number(sale.managerCommission) || 0;
  const co = Number(sale.companyCommission) || 0;
  return adv + mgr + co;
}

async function computeFyActivity(db, fyKey) {
  const parsed = parseFinancialYearKey(fyKey);
  if (!parsed) throw new Error(`Invalid FY key: ${fyKey}`);

  const salesSnap = await db.collection("closed_sales").get();
  let commissionPool = 0;
  salesSnap.docs.forEach((docSnap) => {
    const s = docSnap.data() || {};
    if (s.approvalStatus !== "approved") return;
    const mk = saleMonthKey(s);
    if (!inMonthRange(mk, parsed.fromMonthKey, parsed.toMonthKey)) return;
    commissionPool += salePoolAmount(s);
  });

  const expSnap = await db.collection("expenses").get();
  let paidExpenses = 0;
  expSnap.docs.forEach((docSnap) => {
    const e = docSnap.data() || {};
    if (e.paymentStatus !== "paid") return;
    const mk = expenseMonthKey(e);
    if (!inMonthRange(mk, parsed.fromMonthKey, parsed.toMonthKey)) return;
    paidExpenses += Number(e.amount) || 0;
  });

  const fyCommission = commissionPool - paidExpenses;
  return {
    commissionPool: Math.round(commissionPool * 100) / 100,
    paidExpenses: Math.round(paidExpenses * 100) / 100,
    fyCommission: Math.round(fyCommission * 100) / 100,
  };
}

/**
 * Close a completed FY and seed next year's opening balance.
 */
async function closeFinancialYear(fyKey, meta) {
  const db = admin.firestore();
  const parsed = parseFinancialYearKey(fyKey);
  if (!parsed) throw new Error(`Invalid FY key: ${fyKey}`);

  const prevKey = `${parsed.startYear - 1}-${pad2(parsed.startYear % 100)}`;
  const prevSnap = await db.collection("yearly_ledger").doc(prevKey).get();
  const curSnap = await db.collection("yearly_ledger").doc(fyKey).get();
  const curData = curSnap.exists ? curSnap.data() : {};

  if (curData.status === "closed" && Number.isFinite(Number(curData.closingBalance))) {
    return {
      ok: true,
      skipped: true,
      fyKey,
      message: "Already closed",
      closingBalance: Number(curData.closingBalance),
    };
  }

  let opening = Number(curData.openingBalance);
  if (!Number.isFinite(opening)) {
    opening = prevSnap.exists ? Number(prevSnap.data().closingBalance) || 0 : 0;
  }

  const activity = await computeFyActivity(db, fyKey);
  const closing = Math.round((opening + activity.fyCommission) * 100) / 100;
  const ts = admin.firestore.FieldValue.serverTimestamp();

  await db.collection("yearly_ledger").doc(fyKey).set(
    {
      fyKey,
      label: parsed.label,
      fromMonthKey: parsed.fromMonthKey,
      toMonthKey: parsed.toMonthKey,
      openingBalance: opening,
      commissionPool: activity.commissionPool,
      paidExpenses: activity.paidExpenses,
      fyCommission: activity.fyCommission,
      closingBalance: closing,
      status: "closed",
      closedAt: ts,
      closeSource: meta?.source || "schedule",
      updatedAt: ts,
    },
    { merge: true }
  );

  const nextKey = `${parsed.endYear}-${pad2((parsed.endYear + 1) % 100)}`;
  const nextParsed = parseFinancialYearKey(nextKey);
  await db.collection("yearly_ledger").doc(nextKey).set(
    {
      fyKey: nextKey,
      label: nextParsed.label,
      fromMonthKey: nextParsed.fromMonthKey,
      toMonthKey: nextParsed.toMonthKey,
      openingBalance: closing,
      status: "open",
      seededFrom: fyKey,
      updatedAt: ts,
      createdAt: ts,
    },
    { merge: true }
  );

  console.info("[yearly-ledger] Closed", fyKey, "closing=", closing, "→", nextKey);
  return {
    ok: true,
    skipped: false,
    fyKey,
    nextKey,
    openingBalance: opening,
    closingBalance: closing,
    ...activity,
  };
}

/**
 * On/after Apr 1: close the FY that just ended (previous Apr–Mar).
 */
async function runScheduledFyClose(nowInput) {
  const now = nowInput instanceof Date ? nowInput : new Date();
  const currentKey = getFinancialYearKey(now);
  const current = parseFinancialYearKey(currentKey);
  const prevKey = `${current.startYear - 1}-${pad2(current.startYear % 100)}`;
  const prev = parseFinancialYearKey(prevKey);

  // Only close once the previous FY has fully ended
  if (now <= prev.toDate) {
    return {
      ok: true,
      skipped: true,
      message: `Previous FY ${prevKey} has not ended yet`,
      fyKey: prevKey,
    };
  }

  return closeFinancialYear(prevKey, { source: "schedule" });
}

module.exports = {
  getFinancialYearKey,
  parseFinancialYearKey,
  closeFinancialYear,
  runScheduledFyClose,
  computeFyActivity,
};
