# Expenses: Weekly and Grand Totals

Status: Built (`expenseTotals`, `expenseRange` and the range-based `listAdvances` in `src/services/expenses.ts`; the `first` chip option on `RangeChips`; `/expenses`). The section 6 decisions were taken as suggested: All time, This month as the default, older records shown in the split, and who can see the page is unchanged. The totals strip sits above Record an expense, so it is the first thing seen. All time counts up to today.

## 1. Goal

The Expenses page (`/expenses`) should show, at a glance:

- **This week**: what has been spent from Monday up to today.
- **This month**: what is shown now.
- **All time**: the grand total of every expense ever recorded.

It should also be possible to look at any one week, not only a whole month.

## 2. Review: what the page does today

| Part of the page | What it shows | Problem |
| --- | --- | --- |
| **Spent this month** card | Spent lines by category for one calendar month, chosen with a month picker. The Total row is the **month** total. | There is no week total and no all-time total. The only choice is a whole month. |
| **Approved this month** list | One-step expenses approved, filtered by the record's date (`collected_on`). | It does not add up to the Total (see below). |
| **Older records to finish** | Funds-collected records still open, from any month. | Their spent lines count in the Total, but they sit outside the month lists. |
| **Expense report** button | `/reports/expenses`. It can already group by **day, week, month or year**, with a total row. | It is a separate page, and the Expenses page doesn't link to it with the week view or the dates chosen. |

**The figures don't add up on screen.** In your screenshot the Total is ₦104,000, but the only approved expense is ₦96,000. The other ₦8,000 is an Office line spent on 17 Nov from the older record "Office supplies and transport" (collected 15 Nov, still open). It is counted in the Total, correctly, because the money was spent. But it shows only further down under "Older records to finish", with no amount for this month. Anyone checking the list against the Total will find ₦8,000 missing.

The rule that decides what counts is sound, and it is the same on this page, the expense report and the annual balance: **spent lines, by the day spent, leaving out voided lines and removed or rejected records** (`listAdvances` in `src/services/expenses.ts`, `expenses` in `src/services/reports.ts`). The plan keeps that rule everywhere.

## 3. What the page will look like

**Totals strip** at the top, under Record an expense, as three figures always in view:

| This week | This month | All time |
| --- | --- | --- |
| ₦8,000 | ₦104,000 | ₦1,240,000 |
| 23 to 27 Nov | November 2026 | since the first expense |

Each figure is a link that opens the period below. Weeks run Monday to Sunday, the same as everywhere else.

**Period chips** replace the month picker. They use the same `RangeChips` component as Unpaid balances:

`This month` (default) · `Today` · `This week` · `Last week` · `Last month` · `All time` · `Choose dates`

The breakdown card and the lists below follow the chosen period. The heading becomes "Spent this week", "Spent 1 Nov to 15 Nov 2026" and so on.

**The breakdown card adds up.** Under the categories, the total is split by where each part sits:

- Approved: ₦96,000
- Waiting for approval: ₦0
- From older records: ₦8,000 (with a link to that list)
- **Total: ₦104,000**

The lists are filtered by the day spent, the same as the Total, so each list's amount matches its line.

**Expense report link** carries the chosen dates and opens grouped by week: `/reports/expenses?from=…&to=…&group=week`.

## 4. Building it

1. **`src/services/expenses.ts`**
   - `expenseTotals(today)`: one query with `SUM … FILTER` for this week, this month and all time, using the existing spent rule.
   - `listAdvances(ctx, range | null)` takes a date range instead of a month. A `null` range means all time. The breakdown also returns `approvedKobo`, `waitingKobo` and `olderKobo`, which add up to `spentKobo`.
   - The approved and removed lists filter by the day spent: a record counts in a period if one of its spent lines does. For one-step expenses this is the same as today, because the record date is the day spent.
2. **`src/components/range-chips.tsx`**: let the page set what the first chip means. Add `allLabel` ("All time") and `allParams` (`{ all: "1" }`), so that on Expenses no dates means this month, not everything. Unpaid balances keeps its present behaviour.
3. **`src/app/(staff)/expenses/page.tsx`**: the totals strip, the chips, the split under the total, and new headings. An old address with `?month=2026-10` still opens that month.
4. **Expense report**: check that `/reports/[key]` reads `from`, `to` and `group` from the address. If it doesn't, add that so the link opens on the right view.
5. **Guide** (`src/guide/topics/money.ts`, the expenses topic): "The top of Expenses shows this week, this month and all time. Choose a week or your own dates to see what was spent."
6. **Tests** (`tests/expenses.test.ts`):
   - The week, month and all-time totals agree with the expense report for the same dates.
   - A removed or rejected expense and a voided line count nowhere.
   - Approved + waiting + older records = Total.
   - A line spent this week on an older record counts in this week and shows under From older records.
   - An old `?month=` address still opens that month.

## 5. What stays the same

- What counts as spent, and on which day.
- Waiting for approval and Sent back to correct are still listed whatever the period, since they need action.
- No database change and no migration.

## 6. Decisions to make

1. **Third figure.** "All time" (the grand total since the first expense), or "This year" (from 1 January)? Suggested: **All time**, as asked, with This year in the expense report.
2. **Default period.** Keep **This month** as the default (suggested), or open on This week?
3. **Older records.** Show their amount for the period in the split (suggested), or move them into the main lists?
4. **Who sees the totals.** Everyone who can open Expenses today (the Owner, the Manager and the Assistant Manager). Suggested: no change.
