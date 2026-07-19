/**
 * FutureShield — Expense Management (Admin only)
 * Collections: expense_heads, expenses
 *
 * Workflow: create (pending) → approve → optional payment release
 * Paid expenses reduce Company Commission pool and feed Total Expenses tile.
 * Recurring flag is persisted for future monthly cron (not auto-run in MVP).
 */
(function (global) {
  "use strict";

  let _db = null;
  let _fs = null;
  let _ui = { esc: (s) => String(s ?? ""), showToast: () => {} };
  let _unsubHeads = null;
  let _unsubExpenses = null;

  global._expenseHeadsCache = global._expenseHeadsCache || [];
  global._expensesCache = global._expensesCache || [];

  function isAdmin() {
    return global._session?.role === "admin";
  }

  function requireAdmin() {
    if (!isAdmin()) {
      _ui.showToast("Expenses are available to admins only.", "error");
      return false;
    }
    return true;
  }

  function fmtMoney(n) {
    return "₹ " + Number(n || 0).toLocaleString("en-IN", { maximumFractionDigits: 0 });
  }

  function monthKeyFromDate(d) {
    const dt = d instanceof Date ? d : new Date();
    return `${dt.getFullYear()}-${String(dt.getMonth() + 1).padStart(2, "0")}`;
  }

  function toDateSafe(v) {
    if (!v) return null;
    if (typeof v.toDate === "function") return v.toDate();
    if (v instanceof Date) return Number.isNaN(v.getTime()) ? null : v;
    if (typeof v.seconds === "number") return new Date(v.seconds * 1000);
    const d = new Date(v);
    return Number.isNaN(d.getTime()) ? null : d;
  }

  /** Prefer paidAt for period attribution; fall back to monthKey / createdAt. */
  global.getExpensePaidDate = function getExpensePaidDate(exp) {
    return toDateSafe(exp?.paidAt) || toDateSafe(exp?.approvedAt) || toDateSafe(exp?.createdAt);
  };

  global.getExpenseMonthKey = function getExpenseMonthKey(exp) {
    const d = global.getExpensePaidDate(exp);
    if (d) return monthKeyFromDate(d);
    if (exp?.monthKey && /^\d{4}-\d{2}$/.test(String(exp.monthKey))) return String(exp.monthKey);
    return null;
  };

  global.expenseInMonthRange = function expenseInMonthRange(exp, fromKey, toKey) {
    if (!exp || exp.paymentStatus !== "paid") return false;
    const from = String(fromKey || "").trim();
    const to = String(toKey || from || "").trim();
    if (!from) return true;
    const mk = global.getExpenseMonthKey(exp);
    if (mk) return mk >= from && mk <= to;
    const d = global.getExpensePaidDate(exp);
    if (!d) return false;
    const start = new Date(Number(from.slice(0, 4)), Number(from.slice(5, 7)) - 1, 1);
    const endY = Number(to.slice(0, 4));
    const endM = Number(to.slice(5, 7));
    const end = new Date(endY, endM, 0, 23, 59, 59, 999);
    return d >= start && d <= end;
  };

  /** Paid expenses only count against the company commission pool (optionally period-scoped). */
  global.getPaidExpensesTotal = function getPaidExpensesTotal(fromKey, toKey) {
    const list = global._expensesCache || [];
    if (!fromKey) {
      return list.reduce((sum, e) => {
        if (e.paymentStatus === "paid") return sum + (Number(e.amount) || 0);
        return sum;
      }, 0);
    }
    const to = toKey || fromKey;
    return list.reduce((sum, e) => {
      if (global.expenseInMonthRange(e, fromKey, to)) return sum + (Number(e.amount) || 0);
      return sum;
    }, 0);
  };

  global.getPaidExpensesInRange = function getPaidExpensesInRange(fromKey, toKey) {
    const from = fromKey || null;
    const to = toKey || from;
    return (global._expensesCache || [])
      .filter((e) => (from ? global.expenseInMonthRange(e, from, to) : e.paymentStatus === "paid"))
      .sort((a, b) => {
        const da = global.getExpensePaidDate(a)?.getTime() || 0;
        const db = global.getExpensePaidDate(b)?.getTime() || 0;
        return db - da;
      });
  };

  global.getPendingExpensesTotal = function getPendingExpensesTotal() {
    return (global._expensesCache || []).reduce((sum, e) => {
      if (e.approvalStatus === "pending") return sum + (Number(e.amount) || 0);
      return sum;
    }, 0);
  };

  global.initExpenseManagement = function initExpenseManagement(db, fs, ui) {
    _db = db;
    _fs = fs;
    _ui = Object.assign(_ui, ui || {});
    if (typeof global.startExpenseListeners === "function") {
      global.startExpenseListeners();
    }
  };

  global.startExpenseListeners = function startExpenseListeners() {
    if (!_db || !_fs || !isAdmin()) return;
    const { collection, onSnapshot, query, orderBy } = _fs;
    if (_unsubHeads) { try { _unsubHeads(); } catch (_) {} }
    if (_unsubExpenses) { try { _unsubExpenses(); } catch (_) {} }

    try {
      _unsubHeads = onSnapshot(
        query(collection(_db, "expense_heads"), orderBy("name")),
        (snap) => {
          global._expenseHeadsCache = snap.docs.map((d) => ({ id: d.id, ...d.data() }));
          if (typeof global.renderExpenseHeadsList === "function") global.renderExpenseHeadsList();
          if (typeof global.populateExpenseHeadSelect === "function") global.populateExpenseHeadSelect();
        },
        (err) => console.error("[Expenses] heads listener:", err)
      );
    } catch (err) {
      // Fallback without orderBy if index missing
      console.warn("[Expenses] heads orderBy failed, using unordered snapshot", err);
      _unsubHeads = onSnapshot(collection(_db, "expense_heads"), (snap) => {
        global._expenseHeadsCache = snap.docs
          .map((d) => ({ id: d.id, ...d.data() }))
          .sort((a, b) => String(a.name || "").localeCompare(String(b.name || "")));
        if (typeof global.renderExpenseHeadsList === "function") global.renderExpenseHeadsList();
        if (typeof global.populateExpenseHeadSelect === "function") global.populateExpenseHeadSelect();
      });
    }

    try {
      _unsubExpenses = onSnapshot(
        query(collection(_db, "expenses"), orderBy("createdAt", "desc")),
        (snap) => {
          global._expensesCache = snap.docs.map((d) => ({ id: d.id, ...d.data() }));
          if (typeof global.renderExpensesTables === "function") global.renderExpensesTables();
          if (typeof global.refreshDashboardSummaryTiles === "function") {
            global.refreshDashboardSummaryTiles();
          }
          if (typeof global.scheduleEnsureYearlyLedger === "function" && global._fyDb) {
            global.scheduleEnsureYearlyLedger(global._fyDb, global._fyFs);
          }
        },
        (err) => {
          console.warn("[Expenses] ordered listener failed, falling back", err);
          _unsubExpenses = onSnapshot(collection(_db, "expenses"), (snap) => {
            global._expensesCache = snap.docs
              .map((d) => ({ id: d.id, ...d.data() }))
              .sort((a, b) => {
                const ta = a.createdAt?.toMillis?.() || a.createdAt?.seconds * 1000 || 0;
                const tb = b.createdAt?.toMillis?.() || b.createdAt?.seconds * 1000 || 0;
                return tb - ta;
              });
            if (typeof global.renderExpensesTables === "function") global.renderExpensesTables();
            if (typeof global.refreshDashboardSummaryTiles === "function") {
              global.refreshDashboardSummaryTiles();
            }
            if (typeof global.scheduleEnsureYearlyLedger === "function" && global._fyDb) {
              global.scheduleEnsureYearlyLedger(global._fyDb, global._fyFs);
            }
          });
        }
      );
    } catch (err) {
      console.error("[Expenses] expenses listener:", err);
    }
  };

  global.initExpensesPage = function initExpensesPage() {
    if (!requireAdmin()) return;
    global.startExpenseListeners();
    global.renderExpenseHeadsList();
    global.renderExpensesTables();
    global.populateExpenseHeadSelect();
    global.switchExpenseTab("list");
  };

  global.switchExpenseTab = function switchExpenseTab(tab) {
    const listPane = document.getElementById("expense-tab-list");
    const headsPane = document.getElementById("expense-tab-heads");
    const btnList = document.getElementById("btn-expense-tab-list");
    const btnHeads = document.getElementById("btn-expense-tab-heads");
    const showList = tab !== "heads";
    if (listPane) listPane.classList.toggle("hidden", !showList);
    if (headsPane) headsPane.classList.toggle("hidden", showList);
    if (btnList) {
      btnList.classList.toggle("bg-indigo-600", showList);
      btnList.classList.toggle("text-white", showList);
      btnList.classList.toggle("bg-white", !showList);
      btnList.classList.toggle("text-gray-600", !showList);
    }
    if (btnHeads) {
      btnHeads.classList.toggle("bg-indigo-600", !showList);
      btnHeads.classList.toggle("text-white", !showList);
      btnHeads.classList.toggle("bg-white", showList);
      btnHeads.classList.toggle("text-gray-600", showList);
    }
  };

  // ── Heads / Sub-heads ──────────────────────────────────────────
  global.openAddExpenseHeadModal = function openAddExpenseHeadModal() {
    if (!requireAdmin()) return;
    document.getElementById("expense-head-name").value = "";
    document.getElementById("expense-head-subheads").value = "";
    document.getElementById("modal-expense-head")?.classList.remove("hidden");
  };

  global.closeExpenseHeadModal = function closeExpenseHeadModal() {
    document.getElementById("modal-expense-head")?.classList.add("hidden");
  };

  global.submitExpenseHead = async function submitExpenseHead(e) {
    if (e) e.preventDefault();
    if (!requireAdmin() || !_db || !_fs) return;
    const { collection, addDoc, serverTimestamp } = _fs;
    const name = (document.getElementById("expense-head-name")?.value || "").trim();
    const rawSubs = document.getElementById("expense-head-subheads")?.value || "";
    if (!name) {
      _ui.showToast("Enter an expense head name.", "error");
      return;
    }
    const subHeads = rawSubs
      .split(/[\n,]/)
      .map((s) => s.trim())
      .filter(Boolean);
    const btn = document.getElementById("btn-save-expense-head");
    if (btn) btn.disabled = true;
    try {
      await addDoc(collection(_db, "expense_heads"), {
        name,
        subHeads,
        active: true,
        createdAt: serverTimestamp(),
        createdBy: global._session?.username || global._session?.uid || "admin",
      });
      _ui.showToast(`Expense head "${name}" created.`, "success");
      global.closeExpenseHeadModal();
    } catch (err) {
      console.error("[Expenses] submitExpenseHead:", err);
      _ui.showToast("Failed to save expense head.", "error");
    } finally {
      if (btn) btn.disabled = false;
    }
  };

  global.addExpenseSubHead = async function addExpenseSubHead(headId) {
    if (!requireAdmin() || !_db || !_fs) return;
    const head = (global._expenseHeadsCache || []).find((h) => h.id === headId);
    if (!head) return;
    const label = window.prompt("New sub-head name:");
    if (!label || !label.trim()) return;
    const { doc, updateDoc } = _fs;
    const next = Array.from(new Set([...(head.subHeads || []), label.trim()]));
    try {
      await updateDoc(doc(_db, "expense_heads", headId), { subHeads: next });
      _ui.showToast("Sub-head added.", "success");
    } catch (err) {
      console.error("[Expenses] addExpenseSubHead:", err);
      _ui.showToast("Failed to add sub-head.", "error");
    }
  };

  global.renderExpenseHeadsList = function renderExpenseHeadsList() {
    const el = document.getElementById("expense-heads-list");
    if (!el) return;
    const esc = _ui.esc;
    const heads = global._expenseHeadsCache || [];
    if (!heads.length) {
      el.innerHTML = `<p class="text-sm text-gray-400 py-8 text-center">No expense heads yet. Create one to start logging expenses.</p>`;
      return;
    }
    el.innerHTML = heads.map((h) => {
      const subs = (h.subHeads || []).map((s) =>
        `<span class="inline-flex px-2 py-0.5 rounded-full bg-gray-100 text-gray-600 text-xs">${esc(s)}</span>`
      ).join(" ");
      return `<div class="border border-gray-100 rounded-xl px-4 py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <p class="font-medium text-gray-800">${esc(h.name)}</p>
          <div class="flex flex-wrap gap-1.5 mt-2">${subs || `<span class="text-xs text-gray-400">No sub-heads</span>`}</div>
        </div>
        <button type="button" onclick="window.addExpenseSubHead('${esc(h.id)}')"
          class="text-xs font-medium text-indigo-600 hover:text-indigo-800 px-3 py-1.5 rounded-lg border border-indigo-200 bg-indigo-50">
          + Sub-head
        </button>
      </div>`;
    }).join("");
  };

  global.populateExpenseHeadSelect = function populateExpenseHeadSelect() {
    const sel = document.getElementById("expense-form-head");
    if (!sel) return;
    const current = sel.value;
    const heads = (global._expenseHeadsCache || []).filter((h) => h.active !== false);
    sel.innerHTML = `<option value="">Select head…</option>` +
      heads.map((h) => `<option value="${_ui.esc(h.id)}">${_ui.esc(h.name)}</option>`).join("");
    if (current && heads.some((h) => h.id === current)) sel.value = current;
    global.onExpenseHeadChange();
  };

  global.onExpenseHeadChange = function onExpenseHeadChange() {
    const headId = document.getElementById("expense-form-head")?.value || "";
    const head = (global._expenseHeadsCache || []).find((h) => h.id === headId);
    const subSel = document.getElementById("expense-form-subhead");
    const empWrap = document.getElementById("expense-form-employee-wrap");
    if (subSel) {
      const subs = head?.subHeads || [];
      subSel.innerHTML = `<option value="">Select sub-head…</option>` +
        subs.map((s) => `<option value="${_ui.esc(s)}">${_ui.esc(s)}</option>`).join("");
      subSel.disabled = !subs.length;
    }
    const isSalary = !!head && String(head.name).trim().toLowerCase() === "salary";
    if (empWrap) empWrap.classList.toggle("hidden", !isSalary);
    if (!isSalary) {
      const emp = document.getElementById("expense-form-employee");
      if (emp) emp.value = "";
    }
  };

  global.onExpenseRecurringToggle = function onExpenseRecurringToggle() {
    const on = document.getElementById("expense-form-recurring")?.checked === true;
    const dayWrap = document.getElementById("expense-form-recurring-day-wrap");
    if (dayWrap) dayWrap.classList.toggle("hidden", !on);
  };

  // ── Create expense ─────────────────────────────────────────────
  global.openAddExpenseModal = function openAddExpenseModal() {
    if (!requireAdmin()) return;
    global.populateExpenseHeadSelect();
    const form = document.getElementById("expense-create-form");
    if (form) form.reset();
    const day = document.getElementById("expense-form-recurring-day");
    if (day) day.value = String(new Date().getDate());
    global.onExpenseRecurringToggle();
    global.onExpenseHeadChange();
    document.getElementById("modal-expense-create")?.classList.remove("hidden");
  };

  global.closeAddExpenseModal = function closeAddExpenseModal() {
    document.getElementById("modal-expense-create")?.classList.add("hidden");
  };

  global.submitNewExpense = async function submitNewExpense(e) {
    if (e) e.preventDefault();
    if (!requireAdmin() || !_db || !_fs) return;
    const { collection, addDoc, serverTimestamp } = _fs;

    const headId = document.getElementById("expense-form-head")?.value || "";
    const head = (global._expenseHeadsCache || []).find((h) => h.id === headId);
    const subHead = (document.getElementById("expense-form-subhead")?.value || "").trim();
    const amount = Number(document.getElementById("expense-form-amount")?.value);
    const notes = (document.getElementById("expense-form-notes")?.value || "").trim();
    const isRecurring = document.getElementById("expense-form-recurring")?.checked === true;
    const recurringDay = Math.min(31, Math.max(1, parseInt(document.getElementById("expense-form-recurring-day")?.value, 10) || new Date().getDate()));
    const employeeName = (document.getElementById("expense-form-employee")?.value || "").trim();
    const isSalary = !!head && String(head.name).trim().toLowerCase() === "salary";

    if (!head) {
      _ui.showToast("Select an expense head.", "error");
      return;
    }
    if (!(amount > 0)) {
      _ui.showToast("Enter a valid amount.", "error");
      return;
    }
    if (isSalary && !employeeName) {
      _ui.showToast("Employee name is required for Salary expenses.", "error");
      return;
    }

    const btn = document.getElementById("btn-submit-expense");
    if (btn) btn.disabled = true;
    try {
      await addDoc(collection(_db, "expenses"), {
        headId: head.id,
        headName: head.name,
        subHead: subHead || "",
        employeeName: isSalary ? employeeName : "",
        amount: parseFloat(amount.toFixed(2)),
        notes,
        isRecurring,
        recurringDay: isRecurring ? recurringDay : null,
        approvalStatus: "pending",
        paymentStatus: "unpaid",
        paidAt: null,
        approvedAt: null,
        rejectedAt: null,
        adminRemark: "",
        monthKey: monthKeyFromDate(new Date()),
        createdAt: serverTimestamp(),
        createdBy: global._session?.username || global._session?.uid || "admin",
      });
      _ui.showToast("Expense submitted for approval.", "success");
      global.closeAddExpenseModal();
    } catch (err) {
      console.error("[Expenses] submitNewExpense:", err);
      _ui.showToast("Failed to create expense.", "error");
    } finally {
      if (btn) btn.disabled = false;
    }
  };

  // ── Tables / workflow ─────────────────────────────────────────
  global.renderExpensesTables = function renderExpensesTables() {
    if (!isAdmin()) return;
    const esc = _ui.esc;
    const all = global._expensesCache || [];
    const pending = all.filter((e) => e.approvalStatus === "pending");
    const approved = all.filter((e) => e.approvalStatus === "approved");
    const rejected = all.filter((e) => e.approvalStatus === "rejected");

    const setText = (id, v) => {
      const n = document.getElementById(id);
      if (n) n.textContent = v;
    };
    setText("expense-count-pending", String(pending.length));
    setText("expense-count-approved", String(approved.length));
    setText("expense-total-paid", fmtMoney(global.getPaidExpensesTotal()));
    setText("expense-total-pending-amt", fmtMoney(global.getPendingExpensesTotal()));

    const pendingBody = document.getElementById("expenses-pending-tbody");
    const allBody = document.getElementById("expenses-all-tbody");

    function rowMeta(e) {
      const emp = e.employeeName ? ` · ${esc(e.employeeName)}` : "";
      const recur = e.isRecurring ? `<span class="ml-1 text-[10px] uppercase tracking-wide text-amber-600 font-semibold">Recurring d${e.recurringDay || "?"}</span>` : "";
      const saleRef = e.relatedSaleId || e.saleId;
      const saleLine = saleRef
        ? `<p class="text-xs text-indigo-500 mt-0.5">Sale ID: <span class="font-mono">${esc(saleRef)}</span>${e.payoutRole ? ` · ${esc(e.payoutRole)}` : ""}</p>`
        : "";
      return `<p class="font-medium text-gray-800">${esc(e.headName)}${emp}${recur}</p>
        <p class="text-xs text-gray-400">${esc(e.subHead || "—")}${e.notes ? " · " + esc(e.notes) : ""}</p>
        ${saleLine}`;
    }

    if (pendingBody) {
      if (!pending.length) {
        pendingBody.innerHTML = `<tr><td colspan="4" class="text-center py-10 text-sm text-gray-400">No pending expenses</td></tr>`;
      } else {
        pendingBody.innerHTML = pending.map((e) => `<tr class="border-b border-gray-50">
          <td class="px-4 py-3">${rowMeta(e)}</td>
          <td class="px-4 py-3 font-semibold text-gray-800 whitespace-nowrap">${fmtMoney(e.amount)}</td>
          <td class="px-4 py-3"><span class="text-xs font-semibold px-2 py-1 rounded-full bg-amber-100 text-amber-800">Pending</span></td>
          <td class="px-4 py-3">
            <div class="flex flex-wrap gap-1.5">
              <button type="button" class="px-2.5 py-1 text-xs font-medium text-white bg-emerald-600 hover:bg-emerald-700 rounded-lg"
                onclick="window.openExpenseApproveModal('${esc(e.id)}')">Approve</button>
              <button type="button" class="px-2.5 py-1 text-xs font-medium text-red-700 bg-red-50 border border-red-200 hover:bg-red-100 rounded-lg"
                onclick="window.rejectExpense('${esc(e.id)}')">Reject</button>
            </div>
          </td>
        </tr>`).join("");
      }
    }

    if (allBody) {
      const list = all.slice(0, 200);
      if (!list.length) {
        allBody.innerHTML = `<tr><td colspan="5" class="text-center py-10 text-sm text-gray-400">No expenses yet</td></tr>`;
      } else {
        allBody.innerHTML = list.map((e) => {
          const aClass = e.approvalStatus === "approved"
            ? "bg-emerald-100 text-emerald-800"
            : e.approvalStatus === "rejected"
              ? "bg-red-100 text-red-800"
              : "bg-amber-100 text-amber-800";
          const pClass = e.paymentStatus === "paid"
            ? "bg-teal-100 text-teal-800"
            : "bg-gray-100 text-gray-600";
          const payBtn = e.approvalStatus === "approved" && e.paymentStatus !== "paid"
            ? `<button type="button" class="px-2.5 py-1 text-xs font-medium text-teal-700 bg-teal-50 border border-teal-200 hover:bg-teal-100 rounded-lg"
                onclick="window.markExpensePaid('${esc(e.id)}')">Mark Paid</button>`
            : "";
          return `<tr class="border-b border-gray-50 hover:bg-indigo-50/40 cursor-pointer transition-colors" onclick="window.openExpenseDetail('${esc(e.id)}')">
            <td class="px-4 py-3">${rowMeta(e)}</td>
            <td class="px-4 py-3 font-semibold whitespace-nowrap">${fmtMoney(e.amount)}</td>
            <td class="px-4 py-3"><span class="text-xs font-semibold px-2 py-1 rounded-full ${aClass}">${esc(e.approvalStatus || "—")}</span></td>
            <td class="px-4 py-3"><span class="text-xs font-semibold px-2 py-1 rounded-full ${pClass}">${esc(e.paymentStatus || "—")}</span></td>
            <td class="px-4 py-3" onclick="event.stopPropagation()">${payBtn}
              <button type="button" class="px-2.5 py-1 text-xs font-medium text-indigo-700 bg-indigo-50 border border-indigo-200 hover:bg-indigo-100 rounded-lg"
                onclick="window.openExpenseDetail('${esc(e.id)}')">Details</button>
            </td>
          </tr>`;
        }).join("");
      }
    }

    // silence unused
    void rejected;
  };

  global.openExpenseApproveModal = function openExpenseApproveModal(expenseId) {
    if (!requireAdmin()) return;
    const exp = (global._expensesCache || []).find((e) => e.id === expenseId);
    if (!exp) {
      _ui.showToast("Expense not found.", "error");
      return;
    }
    document.getElementById("expense-approve-id").value = expenseId;
    document.getElementById("expense-approve-summary").textContent =
      `${exp.headName}${exp.subHead ? " / " + exp.subHead : ""} — ${fmtMoney(exp.amount)}`;
    const payYes = document.getElementById("expense-approve-pay-yes");
    const payNo = document.getElementById("expense-approve-pay-no");
    if (payYes) payYes.checked = true;
    if (payNo) payNo.checked = false;
    document.getElementById("modal-expense-approve")?.classList.remove("hidden");
  };

  global.closeExpenseApproveModal = function closeExpenseApproveModal() {
    document.getElementById("modal-expense-approve")?.classList.add("hidden");
  };

  global.submitExpenseApproval = async function submitExpenseApproval(e) {
    if (e) e.preventDefault();
    if (!requireAdmin() || !_db || !_fs) return;
    const { doc, updateDoc, serverTimestamp } = _fs;
    const id = document.getElementById("expense-approve-id")?.value;
    if (!id) return;
    const releasePayment = document.getElementById("expense-approve-pay-yes")?.checked === true;
    const btn = document.getElementById("btn-confirm-expense-approve");
    if (btn) btn.disabled = true;
    try {
      const patch = {
        approvalStatus: "approved",
        approvedAt: serverTimestamp(),
        paymentStatus: releasePayment ? "paid" : "unpaid",
        paidAt: releasePayment ? serverTimestamp() : null,
      };
      await updateDoc(doc(_db, "expenses", id), patch);
      global.closeExpenseApproveModal();
      _ui.showToast(
        releasePayment
          ? "Expense approved and marked paid. Company Commission updated."
          : "Expense approved. Mark as paid later to deduct from Company Commission.",
        "success"
      );
      if (typeof global.refreshDashboardSummaryTiles === "function") {
        global.refreshDashboardSummaryTiles();
      }
    } catch (err) {
      console.error("[Expenses] submitExpenseApproval:", err);
      _ui.showToast("Approval failed.", "error");
    } finally {
      if (btn) btn.disabled = false;
    }
  };

  global.rejectExpense = async function rejectExpense(expenseId) {
    if (!requireAdmin() || !_db || !_fs) return;
    const remark = window.prompt("Rejection remark (optional):") || "";
    const { doc, updateDoc, serverTimestamp } = _fs;
    try {
      await updateDoc(doc(_db, "expenses", expenseId), {
        approvalStatus: "rejected",
        paymentStatus: "unpaid",
        rejectedAt: serverTimestamp(),
        adminRemark: remark.trim(),
        paidAt: null,
      });
      _ui.showToast("Expense rejected.", "success");
    } catch (err) {
      console.error("[Expenses] rejectExpense:", err);
      _ui.showToast("Rejection failed.", "error");
    }
  };

  global.logCommissionPayoutExpense = async function logCommissionPayoutExpense(opts = {}) {
    if (!requireAdmin() || !_db || !_fs) {
      throw new Error("Expense logging unavailable");
    }
    const { collection, addDoc, serverTimestamp } = _fs;
    const saleId = String(opts.saleId || "").trim();
    const role = opts.role === "manager" ? "manager" : "advisor";
    const amount = parseFloat(Number(opts.amount || 0).toFixed(2));
    const payeeName = String(opts.payeeName || "").trim();
    const customerName = String(opts.customerName || "").trim();
    const transactionId = String(opts.transactionId || "").trim();

    if (!saleId || !(amount > 0)) {
      throw new Error("Invalid commission payout expense payload");
    }

    // Prevent duplicate expense for same sale + role
    const existing = (global._expensesCache || []).find((e) =>
      e.source === "commission_payout" &&
      e.relatedSaleId === saleId &&
      e.payoutRole === role &&
      e.paymentStatus === "paid"
    );
    if (existing) {
      console.info("[Expenses] payout expense already exists", existing.id);
      return existing.id;
    }

    const description = `Payout for Sale ID: ${saleId} to ${payeeName || customerName || role}`;
    const ref = await addDoc(collection(_db, "expenses"), {
      headId: null,
      headName: "Commission Payout",
      subHead: role === "advisor" ? "Advisor Commission" : "Manager Commission",
      employeeName: payeeName || "",
      amount,
      notes: description,
      description,
      relatedSaleId: saleId,
      saleId,
      payoutRole: role,
      transactionId,
      customerName,
      isRecurring: false,
      recurringDay: null,
      approvalStatus: "approved",
      paymentStatus: "paid",
      paidAt: serverTimestamp(),
      approvedAt: serverTimestamp(),
      rejectedAt: null,
      adminRemark: "",
      monthKey: monthKeyFromDate(new Date()),
      source: "commission_payout",
      createdAt: serverTimestamp(),
      createdBy: global._session?.username || global._session?.uid || "admin",
    });
    return ref.id;
  };

  /** Log Customer Commission (Company + Agent) once per sale on first payment release. */
  global.logCustomerCommissionExpense = async function logCustomerCommissionExpense(opts = {}) {
    if (!requireAdmin() || !_db || !_fs) {
      throw new Error("Expense logging unavailable");
    }
    const { collection, addDoc, serverTimestamp } = _fs;
    const saleId = String(opts.saleId || "").trim();
    const companyAmount = parseFloat(Math.max(0, Number(opts.companyAmount) || 0).toFixed(2));
    const agentAmount = parseFloat(Math.max(0, Number(opts.agentAmount) || 0).toFixed(2));
    const amount = parseFloat((companyAmount + agentAmount).toFixed(2));
    const customerName = String(opts.customerName || "").trim();
    const transactionId = String(opts.transactionId || "").trim();

    if (!saleId || !(amount > 0)) {
      return null;
    }

    const existing = (global._expensesCache || []).find((e) =>
      e.source === "customer_commission" &&
      (e.relatedSaleId === saleId || e.saleId === saleId) &&
      e.paymentStatus === "paid"
    );
    if (existing) {
      console.info("[Expenses] customer commission expense already exists", existing.id);
      return existing.id;
    }

    const description =
      `Customer Commission for Sale ID: ${saleId} ` +
      `(Company: ₹${companyAmount.toLocaleString("en-IN")}, Agent: ₹${agentAmount.toLocaleString("en-IN")})`;

    const ref = await addDoc(collection(_db, "expenses"), {
      headId: null,
      headName: "Customer Commission",
      subHead: "Customer Commission Sharing",
      employeeName: "",
      amount,
      notes: description,
      description,
      relatedSaleId: saleId,
      saleId,
      payoutRole: null,
      transactionId,
      customerName,
      companyContribution: companyAmount,
      agentContribution: agentAmount,
      customerCompanyContribution: companyAmount,
      customerAgentContribution: agentAmount,
      isRecurring: false,
      recurringDay: null,
      approvalStatus: "approved",
      paymentStatus: "paid",
      paidAt: serverTimestamp(),
      approvedAt: serverTimestamp(),
      rejectedAt: null,
      adminRemark: "",
      monthKey: monthKeyFromDate(new Date()),
      source: "customer_commission",
      createdAt: serverTimestamp(),
      createdBy: global._session?.username || global._session?.uid || "admin",
    });
    return ref.id;
  };

  global.openExpenseDetail = function openExpenseDetail(expenseId) {
    if (!requireAdmin()) return;
    const exp = (global._expensesCache || []).find((e) => e.id === expenseId);
    if (!exp) {
      _ui.showToast("Expense not found.", "error");
      return;
    }
    const set = (id, v) => {
      const n = document.getElementById(id);
      if (n) n.textContent = v;
    };
    set("expense-detail-head", exp.headName || "—");
    set("expense-detail-subhead", exp.subHead || "—");
    set("expense-detail-amount", fmtMoney(exp.amount));
    set("expense-detail-description", exp.description || exp.notes || "—");
    set("expense-detail-employee", exp.employeeName || "—");
    set("expense-detail-approval", exp.approvalStatus || "—");
    set("expense-detail-payment", exp.paymentStatus || "—");
    set("expense-detail-txn", exp.transactionId || "—");
    set("expense-detail-sale", exp.relatedSaleId || exp.saleId || "—");
    set("expense-detail-customer", exp.customerName || "—");
    set("expense-detail-role", exp.payoutRole || "—");

    const ccWrap = document.getElementById("expense-detail-customer-commission");
    const companyAmt = Number(
      exp.companyContribution ?? exp.customerCompanyContribution
    );
    const agentAmt = Number(
      exp.agentContribution ?? exp.customerAgentContribution
    );
    const isCustomerCommission =
      exp.source === "customer_commission" ||
      String(exp.headName || "").toLowerCase() === "customer commission";
    if (ccWrap) {
      if (isCustomerCommission && (Number.isFinite(companyAmt) || Number.isFinite(agentAmt))) {
        const co = Number.isFinite(companyAmt) ? companyAmt : 0;
        const ag = Number.isFinite(agentAmt) ? agentAmt : 0;
        set("expense-detail-cc-company", fmtMoney(co));
        set("expense-detail-cc-agent", fmtMoney(ag));
        set("expense-detail-cc-total", fmtMoney(co + ag));
        ccWrap.classList.remove("hidden");
      } else {
        ccWrap.classList.add("hidden");
      }
    }

    const saleLink = document.getElementById("expense-detail-sale-link");
    const saleId = exp.relatedSaleId || exp.saleId;
    if (saleLink) {
      if (saleId) {
        saleLink.classList.remove("hidden");
        saleLink.onclick = () => {
          global.closeExpenseDetailModal();
          if (typeof global.showSection === "function") {
            global.showSection("closedsales");
          } else if (typeof global.navigateToSection === "function") {
            global.navigateToSection("closedsales");
          } else {
            window.location.href = "/closedsales";
          }
        };
      } else {
        saleLink.classList.add("hidden");
      }
    }
    document.getElementById("modal-expense-detail")?.classList.remove("hidden");
  };

  global.closeExpenseDetailModal = function closeExpenseDetailModal() {
    document.getElementById("modal-expense-detail")?.classList.add("hidden");
  };

  global.markExpensePaid = async function markExpensePaid(expenseId) {
    if (!requireAdmin() || !_db || !_fs) return;
    const exp = (global._expensesCache || []).find((e) => e.id === expenseId);
    if (!exp || exp.approvalStatus !== "approved") {
      _ui.showToast("Only approved expenses can be marked paid.", "error");
      return;
    }
    if (!window.confirm(`Mark expense of ${fmtMoney(exp.amount)} as paid?\nThis will reduce Company Commission.`)) {
      return;
    }
    const { doc, updateDoc, serverTimestamp } = _fs;
    try {
      await updateDoc(doc(_db, "expenses", expenseId), {
        paymentStatus: "paid",
        paidAt: serverTimestamp(),
      });
      _ui.showToast("Marked paid. Company Commission updated.", "success");
      if (typeof global.refreshDashboardSummaryTiles === "function") {
        global.refreshDashboardSummaryTiles();
      }
    } catch (err) {
      console.error("[Expenses] markExpensePaid:", err);
      _ui.showToast("Failed to mark paid.", "error");
    }
  };

})(typeof window !== "undefined" ? window : globalThis);
