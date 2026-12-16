# Waivers: History and Report for Every Operator

Status: Built, 16 December 2026, with the four suggested choices in section 7.

## 1. Goal

The Manager can answer, for any dates:

- **Who** have I waived, how many times, how many days and how much?
- **For one operator**, what is the full history: each day, the reason, the note, who waived it and when, and whether it was reversed?
- Can I **download or print** it?

## 2. What exists today

| Part | What it does | What is missing |
| --- | --- | --- |
| **Waivers page** (`/waivers`) | One card per waiver, newest first, with a search and a reason filter. Tiles for This week, This month and Waivers in force. | No total per operator and no date filter. An operator waived five times is five separate cards. |
| **Operator page** (`/operators/[id]`) | Details, balance, loan, savings, tricycle history. | Nothing about waivers. |
| **Statement** | Shows the waived amount on each day. | Not the reason, the note or who waived it. |
| **Reports** (`/reports`) | CSV and Save as PDF for collections, expenses, offences and more. | No waiver report. |

**One limit to fix.** `listWaivers` loads only the newest 500 waivers, and the tiles are added up from that list. Past 500, older waivers disappear from the page and "Waivers in force" stops at 500 or below, with no warning. A whole-fleet day writes one waiver per operator, so the limit can arrive quickly.

**No new data is needed.** The operator, days, amounts, reason, note, person, time and reversal of every waiver are already saved and never deleted. The history will go back to the first waiver.

## 3. What will be added

### A. Waivers page: a "By operator" view

Two tabs at the top: **All waivers** (today's list) and **By operator**.

By operator shows one row per person, largest amount first:

| Operator | Times | Days | Waived | Last waived |
| --- | --- | --- | --- | --- |
| Operator A · tricycle code | 3 | 7 | ₦84,000 | 14 Dec 2026 |
| Operator B · tricycle code | 1 | 2 | ₦24,000 | 2 Dec 2026 |
| **Total** | **4** | **9** | **₦108,000** | |

(Example figures.) Tapping a row opens that operator's history.

Both tabs get the **period chips** already used on Unpaid balances and Expenses (All, Today, Yesterday, This week, Last week, This month, Last month, Choose dates). The search and the reason filter work in both, and all the choices stay when switching tab.

### B. One operator's waiver history

A new page, `/operators/[id]/waivers`, reached from the By operator list and from the operator's own page:

- **Summary:** total waived, times, days, and a split by reason (for example Illness ₦28,200 · Breakdown ₦24,000).
- **History:** every waiver, newest first, with its days and amounts, reason, note, who and when, and any late fine waived with it.
- **Reversed waivers** stay in the history, crossed out, with who reversed them and why. They are not counted in the totals.
- The same period chips, plus **Download CSV** and **Save as PDF**.

The operator page gets a small **Waivers** card, such as "3 waivers · 7 days · ₦84,000", with a link. It is hidden when there are none.

### C. Two reports under Reports

Both use the existing report engine, so dates, totals, CSV and Save as PDF come with it.

1. **Waivers by operator:** operator, phone, times, days, amount waived, late fines waived, last waived.
2. **Waiver history:** one row per day waived, with date waived, operator, tricycle, balance day, amount, reason, note, waived by, and status (In force or Reversed). The total counts only those in force.

## 4. Rules for the figures

- **Names carry the code number.** Every operator is shown as "Name · JMT,4055" on the page, in the CSV and in the PDF: the tricycle they hold now, or the last one they held. This uses `operatorWithCode` in `src/services/operator-code.ts`, the same as the Unpaid balances, Offences by operator and Loan book reports. In the Waiver history, the tricycle column still shows the one used on that day.
- **In force only.** Reversed waivers are shown but never added up, the same as everywhere else in the app (`effective_waivers`).
- **Dates mean the day the Manager waived it**, in Lagos time, the same as the This week and This month tiles now. The Annual balance uses the day the balance was for, so the two can differ when an older day is waived later. The report will say which date it uses.
- **Times** counts waivers. **Days** counts different balance days, so a day waived in two parts counts once.
- **Late fines** are shown in their own column and never mixed into the balance amount. A late fine stays waived when its waiver is reversed, so it is still counted.
- **Whole-fleet days** are included, with the reason No-balance day, and can be left out with the reason filter.

## 5. Building it

1. **`src/services/waivers.ts`**
   - `listWaivers(ctx, { range, operatorId, reason, page })`: filter in the database and page the results instead of stopping at 500.
   - `waiverTotals(ctx)`: the tiles, added up in the database over every waiver.
   - `waiversByOperator(ctx, { range, reason })`: one row per operator.
   - Late fines waived are found from the fines linked to the waived days, decided at the same moment as the waiver.
2. **`src/app/(staff)/waivers/page.tsx`**: tabs, `RangeChips`, the By operator list and paging. Move `WaiverCard` to `src/components/waiver-card.tsx` so both pages share it. Links from notices (`?show=`, `?day=`) keep working.
3. **`src/app/(staff)/operators/[id]/waivers/page.tsx`** (new), and the card on the operator page.
4. **`src/services/reports.ts`**: `waivers_by_operator` and `waiver_history`. The second needs a total that skips reversed rows, so its amount is split into two columns: Waived (in force) and Reversed.
5. **CSV for one operator:** an optional `operator` filter on the Waiver history report and its download link.
6. **Help text** in `src/guide/topics/money.ts`, and links from the Waivers page to both reports.
7. **Tests** in `tests/waivers.test.ts`:
   - By operator totals equal the tiles and the report for the same dates.
   - A reversed waiver is listed but not counted.
   - A waiver saved just after midnight in Lagos falls on the right day.
   - A day waived in two parts counts as one day.
   - More than 500 waivers are all counted and can all be reached.
   - Only the Owner, Manager and Assistant Manager can open the pages and the CSV.

No database change and no migration.

## 6. What stays the same

- Only the Manager can waive or reverse, and the Owner is told every time.
- Operators do not see this report. Their own portal and statement are unchanged.
- Weekly contribution waivers and fines waived on their own (from Offences) are separate records and are not included.

## 7. Decisions to confirm

1. **Who can see it.** Suggested: the Owner, Manager and Assistant Manager, the same people who can open Waivers now. Or only the Owner and Manager?
2. **Which date the periods use.** Suggested: the day you waived it. Or the day the balance was for?
3. **Whole-fleet days.** Suggested: include them, marked No-balance day. Or leave them out, so the report shows only operators you chose to waive?
4. **Opening view.** Suggested: Waivers still opens on All waivers, with By operator one tap away. Or open on By operator?

## 8. Order of work

1. Service functions, the 500 limit and tests.
2. By operator tab and period chips.
3. Operator history page and card.
4. The two reports, CSV and help text.

Each step works on its own, so it can be released in parts.
