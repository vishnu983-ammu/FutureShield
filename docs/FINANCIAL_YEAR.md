# Financial Year & Company Commission Carry-Forward

## Rules

- **Financial Year** = 1 April → 31 March (India).
- Label example: `FY 2026-27` = 2026-04-01 through 2027-03-31.
- Document ID / key: `2026-27` in Firestore `yearly_ledger/{fyKey}`.

## Company Commission formulas

| Field | Formula |
|--------|---------|
| **FY Commission** (primary tile) | `sum(sale.totalCommission in FY) − sum(paid expenses in FY)` |
| **Opening Balance** | Previous FY `closingBalance` (from `yearly_ledger`) |
| **Lifetime Total** | `Opening Balance + FY Commission` |
| **Closing Balance** | Same as Lifetime Total at year end |

Sale attribution uses Closed `saleDate` → `approvedAt` (same as historical reports). Expenses use `paidAt`.

## Firestore: `yearly_ledger`

```js
{
  fyKey: "2026-27",
  label: "FY 2026-27",
  fromMonthKey: "2026-04",
  toMonthKey: "2027-03",
  openingBalance: 120000,
  commissionPool: 500000,
  paidExpenses: 80000,
  fyCommission: 420000,
  closingBalance: 540000,
  status: "open" | "closed",
  closedAt: Timestamp?,
  closeSource: "schedule" | "ensure" | "manual",
  seededFrom: "2025-26"?,
  updatedAt: Timestamp
}
```

## Automatic carry-forward

1. **Cloud Function** `scheduledFinancialYearClose` — daily **00:30 Asia/Kolkata**.
   - On/after 1 April, closes the previous FY and seeds next FY `openingBalance`.
2. **Client safety net** `ensureYearlyLedger` — when an admin loads the app (after sales + expenses caches are ready), closes any past FY still marked `open`.

## Admin UI

- **Reports** → Period filter → **Financial Year** (optional; default remains Month / Year).
- Selecting an FY aggregates Sales / Expenses / Commissions for Apr–Mar and loads that year’s opening balance on the Company Commission snapshot tile.
- **Dashboard** Company Commission tile shows FY Commission, Opening Balance, and Lifetime Total (current FY, or the selected FY when Reports is in FY mode).

## Deploy

```bash
cd functions
npm install
firebase deploy --only functions:scheduledFinancialYearClose
```

Firestore rules: admins need read/write on `yearly_ledger` (match your existing admin patterns for `expenses` / `backup_settings`).

## Related code

- `scripts/financial-year.js` — client helpers + ledger sync
- `scripts/dashboard-historical.js` — FY filter mode
- `functions/src/yearly-ledger.js` — scheduled close logic
- `functions/index.js` — `scheduledFinancialYearClose` export
