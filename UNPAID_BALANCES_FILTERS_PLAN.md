# Unpaid Balances: Filter by Period and Sort

Status: Built (`src/lib/periods.ts` named ranges, `src/lib/arrears-sort.ts`, `src/components/range-chips.tsx`, the `extra` slot on `SearchBar`, and `/arrears`). The section 6 decisions were taken as suggested: there is a 3 or 5 days filter, the default sort stays Most days unpaid, the page opens on All every time, and CSV download is left for later. On phones the chips wrap rather than scroll, so the chosen period always stays in sight.

## 1. Goal

On **Money → Unpaid balances** (`/arrears`), the Manager and Assistant Manager can:

- **Filter** to the balances owed for one day, one week, one month, or dates they choose.
- **Sort** the list: most days unpaid, most owed, oldest debt first, newest first, or by name.

## 2. What exists today

- The filtering already works on the server. `listArrears(ctx, range)` in `src/services/finance.ts` takes a `from`/`to` range and counts only the unpaid days inside it. The page reads `?from=…&to=…` with `parseRange` (`src/lib/periods.ts`).
- **But the page has no control to set it.** The only way to reach a filtered view is a link from the Home or Money cards (this week, this month, today, or overdue). Once a filter is on, there is only "Show every unpaid balance" to remove it.
- The order is fixed: most unpaid days first, then the oldest debt (`ORDER BY days DESC, oldest`).
- The search box (name, phone, tricycle, plate) already keeps `from`/`to` when searching.

So most of the work is on the page. The query hardly changes.

## 3. What the page will look like

Above the search box:

**Period chips**, one row that wraps on phones:

`All` · `Today` · `Yesterday` · `This week` · `Last week` · `This month` · `Last month` · `Choose dates`

- Weeks run Monday to Sunday, the same as everywhere else in the app (`weekStart`).
- "This week" and "This month" run from the first day up to today, the same as the Home cards. So a link from the Home card lights up the matching chip.
- `Choose dates` opens a From/To form, like the Workshop report's `PeriodPicker`. If the dates in the address match no chip, this one is shown as chosen with the dates filled in.
- The subtitle already says "₦X for 17 Nov 2026 to 23 Nov 2026". It stays.

**Sort** is a small select next to the search button, kept in the address as `?sort=`:

| Choice | Order |
| --- | --- |
| Most days unpaid (default) | days ↓, then oldest day ↑ (today's order) |
| Most owed | amount ↓ |
| Oldest debt first | oldest unpaid day ↑ |
| Newest first | newest unpaid day ↓ |
| Name A to Z | name ↑ |

The sort applies inside each group ("Working operators" and "No longer working"). The groups stay as they are.

All three controls keep each other in the address. Changing the period keeps `q` and `sort`, searching keeps `from`/`to`/`sort`, and "Clear search" keeps the period and sort.

## 4. Building it

1. **`src/lib/periods.ts`**: add `namedRanges(today)`, which returns the chips' ranges (today, yesterday, this week so far, last week, this month so far, last month), and `whichNamedRange(range, today)` to find the chip that matches an address.
2. **`src/components/range-chips.tsx`** (new): the chips and the Choose dates form. It is a server component made of links and a GET form, with no client JavaScript, the same as `PeriodPicker`. `PeriodPicker` is tied to report periods and has a Save as PDF button, so it is not reused directly.
3. **`src/lib/arrears-sort.ts`** (new): `ARREARS_SORTS` and `sortArrears(rows, sort)`. Sorting happens on the page, after the search. The list is at most one row per operator, so there is no need to change the SQL.
4. **`src/components/ui.tsx` → `SearchBar`**: add an optional `sort` select (or a `children` slot) so the sort sits in the same form and is sent with the search.
5. **`src/app/(staff)/arrears/page.tsx`**: read `sort`, show the chips, pass `keep={{ from, to, sort }}` to the search, keep the sort and period in the Clear search link, and replace "Show every unpaid balance" with the `All` chip.
6. **Guide**: in `src/guide/topics/money.ts`, add a line to the unpaid balances help: "Choose Today, a week, a month or your own dates to see only the balances owed for those days. Sort by most owed or oldest debt."
7. **Tests**:
   - `namedRanges` and `whichNamedRange` around a Monday, a Sunday, the 1st, and the end of a month and of a year.
   - `sortArrears` for each choice, including ties.
   - `listArrears` with a week range counts only that week's unpaid days, and leaves out operators with nothing unpaid in it.
   - An e2e check that a chip and a sort survive a search.

## 5. What a filtered figure means

With a period chosen, each operator shows **only the unpaid days inside that period**, and the total is only for those days. An operator who owes for 12 Nov but nothing this week does not appear under "This week". That is how the Home card links already behave. To say so, the page shows one line under the chips: "Only balances owed for these days. Older unpaid days are not counted."

"Take payment" still pays the operator's oldest unpaid days first, whatever period is shown. The page already says this, and it stays.

## 6. Decisions to make

1. **Days-unpaid filter.** Should there also be a "3 or more days" / "5 or more days" choice, to find the operators close to sacking? Suggested: yes, as a second select next to Sort (`?min=3`). It is cheap, since it is one more filter on rows already loaded.
2. **Default sort.** Keep "Most days unpaid" as the default (suggested), or start with "Most owed"?
3. **Remember the choice.** Should the page remember the last period and sort for each person, or start at All every time? Suggested: start at All. A link always opens the same view, and nobody misses old debt by mistake.
4. **CSV download.** Should the filtered list also be downloadable as CSV, like the collections report? Suggested: later, as a separate change.
