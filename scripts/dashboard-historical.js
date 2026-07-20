/**
 * FutureShield — Admin Dashboard Historical Reporting
 * Period filter (month/year + custom range) + tile drill-downs.
 * Admin-only; managers/advisors must never access these controls.
 */
(function (global) {
  "use strict";

  function isAdmin() {
    return global._session?.role === "admin";
  }

  function engine() {
    return global.CommissionEngine || null;
  }

  function defaultRange() {
    const eng = engine();
    if (eng?.defaultMonthRange) {
      const d = eng.defaultMonthRange();
      return {
        mode: "month",
        fromDate: d.fromDate || d.fromMonth,
        toDate: d.toDate || d.toMonth || d.fromDate || d.fromMonth,
      };
    }
    const now = new Date();
    const key = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}`;
    return { mode: "month", fromDate: key, toDate: key };
  }

  global._dashboardFilterState = global._dashboardFilterState || defaultRange();

  function monthKeyFromParts(month, year) {
    return `${year}-${String(month).padStart(2, "0")}`;
  }

  function parseMonthKey(key) {
    const eng = engine();
    if (eng?.parseMonthKey) return eng.parseMonthKey(key);
    const m = String(key || "").match(/^(\d{4})-(\d{2})$/);
    return m ? { year: +m[1], month: +m[2], key: `${m[1]}-${m[2]}` } : null;
  }

  function formatPeriodLabel(fromKey, toKey) {
    const eng = engine();
    if (eng?.resolveMonthRange) {
      return eng.resolveMonthRange(fromKey, toKey || fromKey).label;
    }
    return fromKey === toKey ? fromKey : `${fromKey} – ${toKey}`;
  }

  function fmtMoney(n) {
    return "₹ " + Number(n || 0).toLocaleString("en-IN", { maximumFractionDigits: 0 });
  }

  function fillYearSelect(sel, selectedYear) {
    if (!sel) return;
    const nowY = new Date().getFullYear();
    const years = [];
    for (let y = nowY; y >= nowY - 5; y--) years.push(y);
    sel.innerHTML = years
      .map((y) => `<option value="${y}"${y === selectedYear ? " selected" : ""}>${y}</option>`)
      .join("");
  }

  function fillMonthSelect(sel, selectedMonth) {
    if (!sel) return;
    const names = [
      "January", "February", "March", "April", "May", "June",
      "July", "August", "September", "October", "November", "December",
    ];
    sel.innerHTML = names
      .map((name, i) => {
        const m = i + 1;
        return `<option value="${m}"${m === selectedMonth ? " selected" : ""}>${name}</option>`;
      })
      .join("");
  }

  global.getDashboardPeriodRange = function getDashboardPeriodRange() {
    const st = global._dashboardFilterState || defaultRange();
    const from = st.fromDate;
    const to = st.toDate || st.fromDate;
    const mode = st.mode || "month";
    let label = formatPeriodLabel(from, to);
    if (mode === "fy" && typeof global.parseFinancialYearKey === "function") {
      const p = global.parseFinancialYearKey(st.fyKey || global.getFinancialYearKey?.());
      if (p) label = p.label;
    }
    return {
      fromDate: from,
      toDate: to,
      mode,
      fyKey: st.fyKey || null,
      label,
    };
  };

  /**
   * Company Commission display stats for tiles.
   * - preferPeriod + mode=fy → selected FY (opening + lifetime)
   * - preferPeriod + month/range → period activity only (no opening)
   * - else → current FY (Dashboard default)
   */
  global.getCompanyCommissionTileStats = function getCompanyCommissionTileStats(opts) {
    const preferPeriod = opts?.preferPeriod === true;
    const period = global.getDashboardPeriodRange();
    const useFyMode = !preferPeriod || period.mode === "fy";

    if (useFyMode && typeof global.computeFinancialYearCommission === "function") {
      const fyKey = preferPeriod && period.mode === "fy"
        ? (period.fyKey || (typeof global.getFinancialYearKey === "function" ? global.getFinancialYearKey() : null))
        : (typeof global.getFinancialYearKey === "function" ? global.getFinancialYearKey() : null);
      if (fyKey) {
        const stats = global.computeFinancialYearCommission(fyKey);
        return {
          mode: "fy",
          fyKey: stats.fyKey,
          label: stats.label,
          primary: stats.fyCommission,
          openingBalance: stats.openingBalance,
          lifetimeTotal: stats.lifetimeTotal,
          commissionPool: stats.commissionPool,
          paidExpenses: stats.paidExpenses,
        };
      }
    }

    // Month / custom range (Reports snapshot): activity-only, no opening
    const sales = global.getDashboardPeriodSales();
    const expenses = global.getDashboardPeriodExpenses();
    const pool = sales.reduce((a, s) => {
      const t = Number(s.totalCommission);
      if (t > 0) return a + t;
      const adv = Number(s.advisorCommission) || 0;
      const mgr = Number(s.managerCommission) || 0;
      const co = Number(s.companyCommission) || 0;
      if (adv || mgr || co) return a + adv + mgr + co;
      if (typeof global.getSaleCommissionValues === "function") {
        const v = global.getSaleCommissionValues(s);
        return a + (Number(v.total) || 0) + (Number(s.companyCommission) || 0);
      }
      return a;
    }, 0);
    const paid = expenses.reduce((a, e) => a + (Number(e.amount) || 0), 0);
    const net = pool - paid;
    return {
      mode: period.mode || "month",
      fyKey: null,
      label: period.label,
      primary: parseFloat(net.toFixed(2)),
      openingBalance: 0,
      lifetimeTotal: parseFloat(net.toFixed(2)),
      commissionPool: parseFloat(pool.toFixed(2)),
      paidExpenses: parseFloat(paid.toFixed(2)),
    };
  };

  /** Approved sales attributed to the selected dashboard period (saleDate → approvedAt). */
  global.getDashboardPeriodSales = function getDashboardPeriodSales() {
    const { fromDate, toDate } = global.getDashboardPeriodRange();
    const scoped = typeof global.getScopedClosedSales === "function"
      ? global.getScopedClosedSales()
      : (global._closedSalesCache || []);
    const eng = engine();
    if (eng?.saleInMonthRange) {
      return scoped.filter((s) => eng.saleInMonthRange(s, fromDate, toDate));
    }
    return scoped.filter((s) => s.approvalStatus === "approved");
  };

  global.getDashboardPeriodExpenses = function getDashboardPeriodExpenses() {
    const { fromDate, toDate } = global.getDashboardPeriodRange();
    if (typeof global.getPaidExpensesInRange === "function") {
      return global.getPaidExpensesInRange(fromDate, toDate);
    }
    return (global._expensesCache || []).filter((e) => e.paymentStatus === "paid");
  };

  /**
   * This Month / selected-period "Total Generated Commission" (gross):
   * Σ (Company + Advisor + Manager + Customer Commission)
   * Expenses are excluded.
   */
  global.computeMonthlyGeneratedCommission = function computeMonthlyGeneratedCommission(opts) {
    const period = typeof global.getDashboardPeriodRange === "function"
      ? global.getDashboardPeriodRange()
      : { label: "Current month", fromDate: null, toDate: null };

    let sales;
    if (opts?.sales) {
      sales = opts.sales;
    } else if (typeof global.getDashboardPeriodSales === "function") {
      sales = global.getDashboardPeriodSales();
    } else {
      sales = (global._closedSalesCache || []).filter((s) => s.approvalStatus === "approved");
    }
    if (!Array.isArray(sales)) sales = [];

    const commFn = typeof global.getSaleCommissionValues === "function"
      ? global.getSaleCommissionValues
      : (s) => ({
          advisor: Number(s.advisorCommission) || 0,
          manager: Number(s.managerCommission) || 0,
          total: (Number(s.advisorCommission) || 0) + (Number(s.managerCommission) || 0),
        });

    let companyCommission = 0;
    let advisorCommission = 0;
    let managerCommission = 0;
    let customerCommission = 0;

    sales.forEach((s) => {
      const vals = commFn(s);
      const advisor = Number(vals.advisor) || Number(s.advisorCommission) || 0;
      const manager = Number(vals.manager) || Number(s.managerCommission) || 0;

      let company = Number(s.companyCommission);
      if (!Number.isFinite(company)) {
        const total = Number(s.totalCommission);
        company = Number.isFinite(total) ? (total - advisor - manager) : 0;
      }

      let customer = Number(s.customerCommissionTotal);
      if (!Number.isFinite(customer) || customer < 0) {
        customer = (Number(s.customerCompanyContribution) || 0)
          + (Number(s.customerAgentContribution) || 0);
      }

      companyCommission += company;
      advisorCommission += advisor;
      managerCommission += manager;
      customerCommission += customer;
    });

    const total = companyCommission + advisorCommission + managerCommission + customerCommission;

    return {
      label: opts?.label || period.label || "Current month",
      companyCommission: parseFloat(companyCommission.toFixed(2)),
      advisorCommission: parseFloat(advisorCommission.toFixed(2)),
      managerCommission: parseFloat(managerCommission.toFixed(2)),
      customerCommission: parseFloat(customerCommission.toFixed(2)),
      advisorAgencyCommission: parseFloat((advisorCommission + managerCommission).toFixed(2)),
      total: parseFloat(total.toFixed(2)),
      salesCount: sales.length,
    };
  };

  /** @deprecated use computeMonthlyGeneratedCommission */
  global.computeMonthlyCreatedProfit = function computeMonthlyCreatedProfit(opts) {
    return global.computeMonthlyGeneratedCommission(opts);
  };

  global.syncDashboardPeriodFilterUI = function syncDashboardPeriodFilterUI() {
    if (!isAdmin()) return;
    const st = global._dashboardFilterState || defaultRange();
    const from = parseMonthKey(st.fromDate) || parseMonthKey(defaultRange().fromDate);
    const to = parseMonthKey(st.toDate || st.fromDate) || from;
    if (!from || !to) return;

    fillYearSelect(document.getElementById("dash-filter-year"), from.year);
    fillMonthSelect(document.getElementById("dash-filter-month"), from.month);
    fillYearSelect(document.getElementById("dash-filter-from-year"), from.year);
    fillMonthSelect(document.getElementById("dash-filter-from-month"), from.month);
    fillYearSelect(document.getElementById("dash-filter-to-year"), to.year);
    fillMonthSelect(document.getElementById("dash-filter-to-month"), to.month);

    const fySel = document.getElementById("dash-filter-fy");
    if (fySel && typeof global.listFinancialYearOptions === "function") {
      const opts = global.listFinancialYearOptions(new Date(), 8);
      const selectedFy = st.fyKey
        || (typeof global.getFinancialYearKey === "function" ? global.getFinancialYearKey() : opts[0]?.key);
      fySel.innerHTML = opts
        .map((o) => `<option value="${o.key}"${o.key === selectedFy ? " selected" : ""}>${o.label}</option>`)
        .join("");
    }

    const modeMonth = document.getElementById("dash-filter-mode-month");
    const modeRange = document.getElementById("dash-filter-mode-range");
    const modeFy = document.getElementById("dash-filter-mode-fy");
    if (modeMonth) modeMonth.checked = st.mode === "month" || (!st.mode);
    if (modeRange) modeRange.checked = st.mode === "range";
    if (modeFy) modeFy.checked = st.mode === "fy";
    // Prefer explicit modes over defaulting month when range/fy
    if (st.mode === "range" && modeMonth) modeMonth.checked = false;
    if (st.mode === "fy" && modeMonth) modeMonth.checked = false;
    if (st.mode === "fy" && modeRange) modeRange.checked = false;

    const monthWrap = document.getElementById("dash-filter-month-wrap");
    const rangeWrap = document.getElementById("dash-filter-range-wrap");
    const fyWrap = document.getElementById("dash-filter-fy-wrap");
    if (monthWrap) monthWrap.classList.toggle("hidden", st.mode === "range" || st.mode === "fy");
    if (rangeWrap) rangeWrap.classList.toggle("hidden", st.mode !== "range");
    if (fyWrap) fyWrap.classList.toggle("hidden", st.mode !== "fy");

    const period = global.getDashboardPeriodRange();
    const labelEl = document.getElementById("dash-filter-period-label");
    if (labelEl) labelEl.textContent = period.label;
    const dashHint = document.getElementById("dash-active-period-label");
    if (dashHint) dashHint.textContent = period.label;
  };

  global.readDashboardPeriodFilterFromUI = function readDashboardPeriodFilterFromUI() {
    const modeFy = document.getElementById("dash-filter-mode-fy")?.checked === true;
    const modeRange = document.getElementById("dash-filter-mode-range")?.checked === true;
    if (modeFy && typeof global.getFyMonthRange === "function") {
      const fyKey = document.getElementById("dash-filter-fy")?.value
        || (typeof global.getFinancialYearKey === "function" ? global.getFinancialYearKey() : null);
      const range = global.getFyMonthRange(fyKey);
      if (range) {
        return {
          mode: "fy",
          fyKey: range.fyKey,
          fromDate: range.fromDate,
          toDate: range.toDate,
        };
      }
    }
    if (modeRange) {
      const fromM = parseInt(document.getElementById("dash-filter-from-month")?.value || "1", 10);
      const fromY = parseInt(document.getElementById("dash-filter-from-year")?.value || String(new Date().getFullYear()), 10);
      const toM = parseInt(document.getElementById("dash-filter-to-month")?.value || "1", 10);
      const toY = parseInt(document.getElementById("dash-filter-to-year")?.value || String(new Date().getFullYear()), 10);
      let fromDate = monthKeyFromParts(fromM, fromY);
      let toDate = monthKeyFromParts(toM, toY);
      if (fromDate > toDate) {
        const tmp = fromDate;
        fromDate = toDate;
        toDate = tmp;
      }
      return { mode: "range", fromDate, toDate, fyKey: null };
    }
    const m = parseInt(document.getElementById("dash-filter-month")?.value || "1", 10);
    const y = parseInt(document.getElementById("dash-filter-year")?.value || String(new Date().getFullYear()), 10);
    const key = monthKeyFromParts(m, y);
    return { mode: "month", fromDate: key, toDate: key, fyKey: null };
  };

  global.applyDashboardPeriodFilter = function applyDashboardPeriodFilter() {
    if (!isAdmin()) {
      if (typeof global.showToast === "function") {
        global.showToast("Historical filters are available to admins only.", "error");
      }
      return;
    }
    global._dashboardFilterState = global.readDashboardPeriodFilterFromUI();
    global.syncDashboardPeriodFilterUI();
    if (typeof global.refreshDashboardSummaryTiles === "function") {
      global.refreshDashboardSummaryTiles();
    }
    if (typeof global.updatePerformanceTiles === "function") {
      try { global.updatePerformanceTiles(); } catch (_) { /* optional */ }
    }
    global.refreshReportsPageBreakdown?.();
  };

  global.resetDashboardPeriodToCurrentMonth = function resetDashboardPeriodToCurrentMonth() {
    if (!isAdmin()) return;
    global._dashboardFilterState = defaultRange();
    global.syncDashboardPeriodFilterUI();
    global.applyDashboardPeriodFilter();
  };

  global.onDashboardFilterModeChange = function onDashboardFilterModeChange() {
    const st = global.readDashboardPeriodFilterFromUI();
    global._dashboardFilterState = st;
    global.syncDashboardPeriodFilterUI();
  };

  function esc(s) {
    return (global._esc || ((x) => String(x ?? "")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")))(s);
  }

  function saleDateLabel(sale) {
    const eng = engine();
    const d = eng?.saleAttributionDate
      ? eng.saleAttributionDate(sale)
      : null;
    if (!d) return "—";
    return d.toLocaleDateString("en-IN", { day: "2-digit", month: "short", year: "numeric" });
  }

  function expenseDateLabel(exp) {
    const d = typeof global.getExpensePaidDate === "function"
      ? global.getExpensePaidDate(exp)
      : null;
    if (!d) return "—";
    return d.toLocaleDateString("en-IN", { day: "2-digit", month: "short", year: "numeric" });
  }

  function buildSalesRows(sales, type) {
    const commFn = typeof global.getSaleCommissionValues === "function"
      ? global.getSaleCommissionValues
      : (s) => ({
          advisor: Number(s.advisorCommission) || 0,
          manager: Number(s.managerCommission) || 0,
          total: (Number(s.advisorCommission) || 0) + (Number(s.managerCommission) || 0),
        });

    if (!sales.length) {
      return `<tr><td colspan="6" class="text-center py-10 text-gray-400 text-sm">No items in this period</td></tr>`;
    }

    return sales.map((s) => {
      const vals = commFn(s);
      const premium = Number(s.premiumAmount) || 0;
      const totalComm = Number(s.totalCommission) > 0
        ? Number(s.totalCommission)
        : (vals.total + (Number(s.companyCommission) || 0));
      const agentShare = vals.total;
      const companyShare = Number(s.companyCommission);
      const company = Number.isFinite(companyShare) && companyShare >= 0
        ? companyShare
        : Math.max(0, totalComm - agentShare);

      let amountCol = premium;
      let amountLabel = "Premium";
      if (type === "commission") {
        amountCol = agentShare;
        amountLabel = "Agent commission";
      } else if (type === "company") {
        amountCol = Number(s.totalCommission) > 0 ? Number(s.totalCommission) : (agentShare + company);
        amountLabel = "Sale pool";
      }

      return `<tr class="border-b border-gray-50 hover:bg-gray-50/80">
        <td class="px-4 py-2.5 text-sm font-medium text-gray-800">${esc(s.customerName || "—")}</td>
        <td class="px-4 py-2.5 text-sm text-gray-600">${esc(s.productCategory || "—")}</td>
        <td class="px-4 py-2.5 text-xs text-gray-500 whitespace-nowrap">${esc(saleDateLabel(s))}</td>
        <td class="px-4 py-2.5 text-sm text-gray-600">${esc(s.advisorName || (s.isManagerDirectSale ? "Direct" : "—"))}</td>
        <td class="px-4 py-2.5 text-sm text-gray-600">${esc(s.managerName || "—")}</td>
        <td class="px-4 py-2.5 text-sm font-semibold text-right text-gray-800 whitespace-nowrap"
          title="${amountLabel}">${fmtMoney(amountCol)}</td>
      </tr>`;
    }).join("");
  }

  function buildExpenseRows(expenses) {
    if (!expenses.length) {
      return `<tr><td colspan="5" class="text-center py-10 text-gray-400 text-sm">No paid expenses in this period</td></tr>`;
    }
    return expenses.map((e) => `<tr class="border-b border-gray-50 hover:bg-gray-50/80">
      <td class="px-4 py-2.5 text-sm font-medium text-gray-800">${esc(e.headName || "—")}</td>
      <td class="px-4 py-2.5 text-sm text-gray-600">${esc(e.subHead || e.description || e.notes || "—")}</td>
      <td class="px-4 py-2.5 text-xs text-gray-500 whitespace-nowrap">${esc(expenseDateLabel(e))}</td>
      <td class="px-4 py-2.5 text-sm text-gray-600">${esc(e.employeeName || e.customerName || "—")}</td>
      <td class="px-4 py-2.5 text-sm font-semibold text-right text-rose-600 whitespace-nowrap">${fmtMoney(e.amount)}</td>
    </tr>`).join("");
  }

  function monthlyBreakdownRows(sales, expenses) {
    const eng = engine();
    const map = {};
    const add = (key, field, amt) => {
      if (!key) return;
      if (!map[key]) map[key] = { key, revenue: 0, commission: 0, companyPool: 0, expenses: 0, sales: 0 };
      map[key][field] += amt;
    };
    const commFn = typeof global.getSaleCommissionValues === "function"
      ? global.getSaleCommissionValues
      : (s) => ({ total: (Number(s.advisorCommission) || 0) + (Number(s.managerCommission) || 0) });

    (sales || []).forEach((s) => {
      const mk = eng?.saleMonthKey ? eng.saleMonthKey(s) : null;
      const vals = commFn(s);
      const premium = Number(s.premiumAmount) || 0;
      const pool = Number(s.totalCommission) > 0
        ? Number(s.totalCommission)
        : (vals.total + (Number(s.companyCommission) || 0));
      add(mk, "revenue", premium);
      add(mk, "commission", vals.total || 0);
      add(mk, "companyPool", pool);
      if (map[mk]) map[mk].sales += 1;
    });
    (expenses || []).forEach((e) => {
      const mk = typeof global.getExpenseMonthKey === "function" ? global.getExpenseMonthKey(e) : null;
      add(mk, "expenses", Number(e.amount) || 0);
    });

    const rows = Object.values(map).sort((a, b) => (a.key < b.key ? 1 : -1));
    if (!rows.length) {
      return `<tr><td colspan="6" class="text-center py-10 text-gray-400 text-sm">No monthly data</td></tr>`;
    }
    return rows.map((r) => {
      const label = eng?.formatMonthLabel ? eng.formatMonthLabel(r.key) : r.key;
      const net = Math.max(0, r.companyPool - r.expenses);
      return `<tr class="border-b border-gray-50">
        <td class="px-4 py-2.5 text-sm font-medium text-gray-800">${esc(label)}</td>
        <td class="px-4 py-2.5 text-sm text-right">${r.sales}</td>
        <td class="px-4 py-2.5 text-sm text-right font-medium text-emerald-700">${fmtMoney(r.revenue)}</td>
        <td class="px-4 py-2.5 text-sm text-right font-medium text-violet-700">${fmtMoney(r.commission)}</td>
        <td class="px-4 py-2.5 text-sm text-right font-medium text-rose-600">${fmtMoney(r.expenses)}</td>
        <td class="px-4 py-2.5 text-sm text-right font-semibold text-teal-700">${fmtMoney(net)}</td>
      </tr>`;
    }).join("");
  }

  global.openDashboardTileDrilldown = function openDashboardTileDrilldown(tileType) {
    if (!isAdmin()) {
      if (typeof global.showToast === "function") {
        global.showToast("Financial reports are available to admins only.", "error");
      }
      return;
    }
    const period = global.getDashboardPeriodRange();
    const sales = global.getDashboardPeriodSales();
    const expenses = global.getDashboardPeriodExpenses();
    const titleEl = document.getElementById("dash-drilldown-title");
    const subEl = document.getElementById("dash-drilldown-subtitle");
    const thead = document.getElementById("dash-drilldown-thead");
    const tbody = document.getElementById("dash-drilldown-tbody");
    const summary = document.getElementById("dash-drilldown-summary");
    if (!tbody) return;

    const titles = {
      revenue: "Approved Revenue",
      commission: "Total Commissions",
      company: "Company Commission Pool",
      expenses: "Paid Expenses",
      breakdown: "Monthly Breakdown",
    };
    if (titleEl) titleEl.textContent = titles[tileType] || "Period Details";
    if (subEl) subEl.textContent = period.label;

    let total = 0;
    if (tileType === "expenses") {
      if (thead) {
        thead.innerHTML = `<tr class="text-left text-xs uppercase tracking-wide text-gray-400">
          <th class="px-4 py-2">Head</th><th class="px-4 py-2">Description</th>
          <th class="px-4 py-2">Paid</th><th class="px-4 py-2">Payee</th>
          <th class="px-4 py-2 text-right">Amount</th></tr>`;
      }
      total = expenses.reduce((a, e) => a + (Number(e.amount) || 0), 0);
      tbody.innerHTML = buildExpenseRows(expenses);
    } else if (tileType === "breakdown") {
      if (thead) {
        thead.innerHTML = `<tr class="text-left text-xs uppercase tracking-wide text-gray-400">
          <th class="px-4 py-2">Month</th><th class="px-4 py-2 text-right">Sales</th>
          <th class="px-4 py-2 text-right">Revenue</th><th class="px-4 py-2 text-right">Commissions</th>
          <th class="px-4 py-2 text-right">Expenses</th><th class="px-4 py-2 text-right">Net Company</th></tr>`;
      }
      tbody.innerHTML = monthlyBreakdownRows(sales, expenses);
      total = sales.reduce((a, s) => a + (Number(s.premiumAmount) || 0), 0);
    } else {
      if (thead) {
        thead.innerHTML = `<tr class="text-left text-xs uppercase tracking-wide text-gray-400">
          <th class="px-4 py-2">Customer</th><th class="px-4 py-2">Product</th>
          <th class="px-4 py-2">Closed</th><th class="px-4 py-2">Advisor</th>
          <th class="px-4 py-2">Manager</th><th class="px-4 py-2 text-right">Amount</th></tr>`;
      }
      const commFn = typeof global.getSaleCommissionValues === "function"
        ? global.getSaleCommissionValues
        : (s) => ({ total: (Number(s.advisorCommission) || 0) + (Number(s.managerCommission) || 0) });
      if (tileType === "revenue") {
        total = sales.reduce((a, s) => a + (Number(s.premiumAmount) || 0), 0);
      } else if (tileType === "commission") {
        total = sales.reduce((a, s) => a + (commFn(s).total || 0), 0);
      } else {
        total = sales.reduce((a, s) => {
          const t = Number(s.totalCommission);
          if (t > 0) return a + t;
          const v = commFn(s);
          return a + (v.total || 0) + (Number(s.companyCommission) || 0);
        }, 0);
      }
      tbody.innerHTML = buildSalesRows(sales, tileType);
    }

    if (summary) {
      const count = tileType === "expenses" ? expenses.length : sales.length;
      if (tileType === "company" && typeof global.getCompanyCommissionTileStats === "function") {
        const preferPeriod = period.mode === "fy";
        const st = global.getCompanyCommissionTileStats({ preferPeriod });
        summary.textContent = st.mode === "fy"
          ? `${st.label} · FY Commission ${fmtMoney(st.primary)} · Opening ${fmtMoney(st.openingBalance)} · Lifetime ${fmtMoney(st.lifetimeTotal)}`
          : `${count} sale${count === 1 ? "" : "s"} · Net ${fmtMoney(st.primary)} · ${period.label}`;
      } else {
        summary.textContent = tileType === "breakdown"
          ? `Period ${period.label} · Revenue total ${fmtMoney(total)}`
          : `${count} item${count === 1 ? "" : "s"} · Total ${fmtMoney(total)} · ${period.label}`;
      }
    }

    document.getElementById("modal-dash-drilldown")?.classList.remove("hidden");
  };

  global.closeDashboardTileDrilldown = function closeDashboardTileDrilldown() {
    document.getElementById("modal-dash-drilldown")?.classList.add("hidden");
  };

  global.initDashboardHistoricalReporting = function initDashboardHistoricalReporting() {
    if (!isAdmin()) return;
    if (!global._dashboardFilterState?.fromDate) {
      global._dashboardFilterState = defaultRange();
    }
    global.syncDashboardPeriodFilterUI();
    const modal = document.getElementById("modal-dash-drilldown");
    if (modal && !modal.dataset.bound) {
      modal.dataset.bound = "1";
      modal.addEventListener("click", (e) => {
        if (e.target === modal) global.closeDashboardTileDrilldown();
      });
    }
  };

  /** Refresh Reports page snapshot tiles + inline monthly breakdown. */
  global.refreshReportsPageBreakdown = function refreshReportsPageBreakdown() {
    if (!isAdmin()) return;
    const sales = global.getDashboardPeriodSales();
    const expenses = global.getDashboardPeriodExpenses();
    const period = global.getDashboardPeriodRange();
    const commFn = typeof global.getSaleCommissionValues === "function"
      ? global.getSaleCommissionValues
      : (s) => ({
          total: (Number(s.advisorCommission) || 0) + (Number(s.managerCommission) || 0),
        });

    const revenue = sales.reduce((a, s) => a + (Number(s.premiumAmount) || 0), 0);
    const commission = sales.reduce((a, s) => a + (commFn(s).total || 0), 0);
    const companyStats = typeof global.getCompanyCommissionTileStats === "function"
      ? global.getCompanyCommissionTileStats({ preferPeriod: true })
      : null;
    const companyPool = companyStats
      ? companyStats.commissionPool
      : sales.reduce((a, s) => {
          const t = Number(s.totalCommission);
          if (t > 0) return a + t;
          const v = commFn(s);
          return a + (v.total || 0) + (Number(s.companyCommission) || 0);
        }, 0);
    const paidExp = expenses.reduce((a, e) => a + (Number(e.amount) || 0), 0);
    const companyNet = companyStats ? companyStats.primary : Math.max(0, companyPool - paidExp);

    const set = (id, v) => {
      const el = document.getElementById(id);
      if (!el) return;
      if (typeof global.animateDashboardMetric === "function") {
        global.animateDashboardMetric(el, fmtMoney(v));
      } else {
        el.textContent = fmtMoney(v);
      }
    };
    set("reports-count-revenue", revenue);
    set("reports-count-commission", commission);
    set("reports-count-company", companyNet);
    set("reports-count-expenses", paidExp);

    const openEl = document.getElementById("reports-company-opening");
    const lifeEl = document.getElementById("reports-company-lifetime");
    const showFy = companyStats && companyStats.mode === "fy";
    if (openEl) {
      openEl.classList.toggle("hidden", !showFy);
      if (showFy) {
        openEl.textContent = `Opening Balance ${fmtMoney(companyStats.openingBalance)}`;
      }
    }
    if (lifeEl) {
      lifeEl.classList.toggle("hidden", !showFy);
      if (showFy) {
        lifeEl.textContent = `Lifetime Total ${fmtMoney(companyStats.lifetimeTotal)}`;
      }
    }

    const tbody = document.getElementById("reports-breakdown-tbody");
    if (tbody) {
      tbody.innerHTML = monthlyBreakdownRows(sales, expenses);
    }

    const labelEl = document.getElementById("dash-filter-period-label");
    if (labelEl) labelEl.textContent = period.label;
    const dashHint = document.getElementById("dash-active-period-label");
    if (dashHint) dashHint.textContent = period.label;
  };

  /** Page entry for Admin → Reports (/reports). */
  global.initHistoricalReportsPage = function initHistoricalReportsPage() {
    if (!isAdmin()) {
      if (typeof global.showToast === "function") {
        global.showToast("Historical reports are available to admins only.", "error");
      }
      return;
    }
    global.initDashboardHistoricalReporting();
    global.refreshReportsPageBreakdown();
  };
})(typeof window !== "undefined" ? window : globalThis);
