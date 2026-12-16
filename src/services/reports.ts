import { sql, type SQL } from "drizzle-orm";
import { db } from "@/db";
import { EXPENSE_CATEGORY_LABELS, LOAN_STATUS_LABELS, METHOD_LABELS } from "@/lib/format";
import { requirePermission, type Ctx } from "./context";
import { operatorWithCode } from "./operator-code";
import { WAIVER_REASON_LABELS, waivedDays, waivedFigures } from "./waivers";

export type Column = {
  key: string;
  label: string;
  kind: "text" | "date" | "number" | "naira";
  total?: boolean;
  labels?: Record<string, string>;
};

type Range = { from: string; to: string };

/** How a groupable report adds up its rows. Weeks run Monday to Sunday. */
export const GROUPINGS = ["day", "week", "month", "year"] as const;
export type Grouping = (typeof GROUPINGS)[number];
export const GROUPING_LABELS: Record<Grouping, string> = { day: "Day", week: "Week", month: "Month", year: "Year" };
/** For the quick choices above a groupable report. */
export const GROUPING_TABS: Record<Grouping, string> = { day: "Daily", week: "Weekly", month: "Monthly", year: "Yearly" };

/** Where a report starts when no date is chosen: enough periods to be useful. */
export function defaultFrom(today: string, group: Grouping): string {
  const year = Number(today.slice(0, 4));
  const month = Number(today.slice(5, 7));
  if (group === "year") return `${year - 4}-01-01`;
  if (group === "month") return `${year}-01-01`;
  if (group === "week") {
    const back = month > 2 ? `${year}-${String(month - 2).padStart(2, "0")}` : `${year - 1}-${String(month + 10).padStart(2, "0")}`;
    return `${back}-01`;
  }
  return `${today.slice(0, 8)}01`;
}
export const parseGrouping = (value: unknown): Grouping =>
  GROUPINGS.includes(value as Grouping) ? (value as Grouping) : "day";

type Report = {
  /** The name in the list of reports. */
  title: string;
  /** The heading once a grouping is chosen, when it differs from the title. */
  heading?: (group: Grouping) => string;
  ranged: boolean;
  /** Only reports that can be added up by week or month offer the choice. */
  groupable?: boolean;
  columns: Column[] | ((group: Grouping) => Column[]);
  /** Can be opened for one operator. */
  perOperator?: boolean;
  query: (range: Range, group: Grouping, operatorId?: string) => SQL;
};

const between = (column: SQL, { from, to }: Range) => sql`${column} BETWEEN ${from}::date AND ${to}::date`;

/**
 * Each operator's contribution weeks that end inside the dates. A waived week
 * is kept apart and is never due, the same as on the Contributions page.
 */
const contributionWeeksCte = (range: Range) => sql`
  weeks AS (
    SELECT cw.operator_id, cw.week_ending, v.charge_id IS NOT NULL AS waived, c.amount_kobo AS charged,
      COALESCE(vc.amount_kobo, 0) AS due,
      CASE WHEN vc.id IS NULL THEN 0 ELSE COALESCE(paid.total, 0) END AS paid, paid.last_day
    FROM contribution_weeks cw
    JOIN charges c ON c.id = cw.charge_id
    LEFT JOIN valid_charges vc ON vc.id = cw.charge_id
    LEFT JOIN charge_voids v ON v.charge_id = cw.charge_id
    LEFT JOIN LATERAL (
      SELECT SUM(e.amount_kobo) AS total, MAX(p.business_date)::text AS last_day
      FROM effective_allocations e JOIN payments p ON p.id = e.payment_id WHERE e.charge_id = cw.charge_id
    ) paid ON true
    WHERE ${between(sql`cw.week_ending`, range)}
  )`;

const CONTRIBUTION_FIGURES: Column[] = [
  { key: "due", label: "Due", kind: "naira", total: true },
  { key: "paid", label: "Paid", kind: "naira", total: true },
  { key: "owed", label: "Owed", kind: "naira", total: true },
  { key: "waived", label: "Waived", kind: "naira", total: true },
];

const COLLECTION_FIGURES: Column[] = [
  { key: "due", label: "Balances due", kind: "naira", total: true },
  { key: "paid", label: "Paid", kind: "naira", total: true },
  { key: "owed", label: "Owed", kind: "naira", total: true },
  { key: "cash", label: "Cash", kind: "naira", total: true },
  { key: "transfer", label: "Transfer", kind: "naira", total: true },
  { key: "pos", label: "POS", kind: "naira", total: true },
  { key: "fromDeposit", label: "From savings", kind: "naira", total: true },
  { key: "collected", label: "Total received", kind: "naira", total: true },
];

const STEP: Record<Grouping, SQL> = {
  day: sql`interval '1 day'`,
  week: sql`interval '7 days'`,
  month: sql`interval '1 month'`,
  year: sql`interval '1 year'`,
};

/** Each day, week, month or year from `from` to `to`, newest last; partial periods cut to the range. */
const periodsCte = ({ from, to }: Range, group: Grouping) => sql`
  periods AS (
    SELECT GREATEST(g::date, ${from}::date) AS lo,
           LEAST((g + ${STEP[group]} - interval '1 day')::date, ${to}::date) AS hi
    FROM generate_series(
      date_trunc(${group}, ${from}::date::timestamp),
      ${to}::date::timestamp,
      ${STEP[group]}
    ) g
  )`;

const periodColumns = (group: Grouping): Column[] =>
  group === "day"
    ? [{ key: "day", label: "Date", kind: "date" }]
    : [
        { key: "day", label: "From", kind: "date" },
        { key: "to", label: "To", kind: "date" },
      ];

const EXPENSE_CATEGORIES = Object.keys(EXPENSE_CATEGORY_LABELS) as (keyof typeof EXPENSE_CATEGORY_LABELS)[];

export const REPORTS = {
  collections: {
    title: "Collections by day, week or month",
    heading: (group) =>
      ({ day: "Daily collections", week: "Weekly collections", month: "Monthly collections", year: "Yearly collections" })[group],
    ranged: true,
    groupable: true,
    columns: (group) =>
      group === "day"
        ? [{ key: "day", label: "Date", kind: "date" }, ...COLLECTION_FIGURES]
        : [{ key: "day", label: "From", kind: "date" }, { key: "to", label: "To", kind: "date" }, ...COLLECTION_FIGURES],
    // Same rules as src/services/balance-periods.ts, so the report and the screens agree.
    // A week or month that runs past the chosen dates is cut to them, so the totals add up to the range.
    query: ({ from, to }, group) => sql`
      WITH periods AS (
        SELECT GREATEST(g::date, ${from}::date) AS lo,
               LEAST((g + ${STEP[group]} - interval '1 day')::date, ${to}::date) AS hi
        FROM generate_series(
          date_trunc(${group}, ${from}::date::timestamp),
          ${to}::date::timestamp,
          ${STEP[group]}
        ) g
      )
      SELECT periods.lo::text AS day, periods.hi::text AS "to",
        b.due, b.paid, b.due - b.paid AS owed,
        m.cash, m.transfer, m.pos, m.from_deposit AS "fromDeposit", m.collected
      FROM periods
      CROSS JOIN LATERAL (
        SELECT COALESCE(SUM(c.amount_kobo), 0)::float8 AS due,
               COALESCE(SUM(LEAST(c.amount_kobo, COALESCE((SELECT SUM(e.amount_kobo) FROM effective_allocations e
                                                            WHERE e.charge_id = c.id), 0))), 0)::float8 AS paid
        FROM valid_charges c
        WHERE c.type = 'daily_balance' AND c.business_date BETWEEN periods.lo AND periods.hi
      ) b
      CROSS JOIN LATERAL (
        SELECT COALESCE(SUM(p.amount_kobo) FILTER (WHERE p.method = 'cash'), 0)::float8 AS cash,
               COALESCE(SUM(p.amount_kobo) FILTER (WHERE p.method = 'transfer'), 0)::float8 AS transfer,
               COALESCE(SUM(p.amount_kobo) FILTER (WHERE p.method = 'pos'), 0)::float8 AS pos,
               COALESCE(SUM(p.amount_kobo) FILTER (WHERE p.method = 'deposit'), 0)::float8 AS from_deposit,
               COALESCE(SUM(p.amount_kobo), 0)::float8 AS collected
        FROM payments p
        WHERE p.business_date BETWEEN periods.lo AND periods.hi
          AND NOT EXISTS (SELECT 1 FROM payment_reversals r WHERE r.payment_id = p.id)
      ) m
      ORDER BY periods.lo DESC`,
  },
  arrears: {
    title: "Unpaid balances",
    ranged: false,
    columns: [
      { key: "name", label: "Operator", kind: "text" },
      { key: "status", label: "Status", kind: "text" },
      { key: "days", label: "Unpaid days", kind: "number", total: true },
      { key: "oldest", label: "Oldest unpaid", kind: "date" },
      { key: "owed", label: "Owed", kind: "naira", total: true },
    ],
    query: () => sql`
      WITH open AS (
        SELECT c.operator_id, c.business_date,
          c.amount_kobo - COALESCE((SELECT SUM(e.amount_kobo) FROM effective_allocations e WHERE e.charge_id = c.id), 0) AS owed
        FROM valid_charges c WHERE c.type = 'daily_balance'
      )
      SELECT ${operatorWithCode} AS name, o.status::text AS status, COUNT(*)::int AS days, MIN(open.business_date)::text AS oldest, SUM(open.owed)::float8 AS owed
      FROM open JOIN operators o ON o.id = open.operator_id
      WHERE open.owed > 0 GROUP BY o.id ORDER BY days DESC, o.name`,
  },
  tricycle_income: {
    title: "Income and repair cost per tricycle",
    ranged: true,
    columns: [
      { key: "code", label: "Tricycle", kind: "text" },
      { key: "income", label: "Balances received", kind: "naira", total: true },
      { key: "parts", label: "Parts", kind: "naira", total: true },
      { key: "labour", label: "Labour", kind: "naira", total: true },
      { key: "net", label: "Net", kind: "naira", total: true },
    ],
    query: (range) => sql`
      SELECT code, income, parts, labour, income - parts - labour AS net FROM (
        SELECT t.code_number AS code,
          COALESCE((SELECT SUM(e.amount_kobo) FROM effective_allocations e
            JOIN valid_charges c ON c.id = e.charge_id JOIN payments p ON p.id = e.payment_id
            WHERE c.tricycle_id = t.id AND c.type = 'daily_balance' AND ${between(sql`p.business_date`, range)}), 0)::float8 AS income,
          COALESCE((SELECT -SUM(m.cost_kobo) FROM stock_movements m
            WHERE m.tricycle_id = t.id AND m.kind IN ('issued', 'returned') AND ${between(sql`m.business_date`, range)}), 0)::float8 AS parts,
          COALESCE((SELECT SUM(w.labour_cost_kobo) FROM work_orders w
            WHERE w.tricycle_id = t.id AND w.status = 'completed'
              AND ${between(sql`(w.completed_at AT TIME ZONE 'Africa/Lagos')::date`, range)}), 0)::float8 AS labour
        FROM tricycles t
      ) x ORDER BY code`,
  },
  offences_by_rule: {
    title: "Offences by rule",
    ranged: true,
    columns: [
      { key: "name", label: "Rule", kind: "text" },
      { key: "confirmed", label: "Confirmed", kind: "number", total: true },
      { key: "waived", label: "Waived", kind: "number", total: true },
      { key: "rejected", label: "Rejected", kind: "number", total: true },
      { key: "fines", label: "Fines", kind: "naira", total: true },
    ],
    query: (range) => sql`
      SELECT (SELECT r.name FROM rules r WHERE r.code = v.rule_code ORDER BY r.effective_from DESC LIMIT 1) AS name,
        COUNT(*) FILTER (WHERE v.status = 'confirmed')::int AS confirmed,
        COUNT(*) FILTER (WHERE v.status = 'waived')::int AS waived,
        COUNT(*) FILTER (WHERE v.status = 'rejected')::int AS rejected,
        COALESCE(SUM(v.amount_kobo) FILTER (WHERE v.status = 'confirmed'), 0)::float8 AS fines
      FROM violations v WHERE ${between(sql`v.occurred_on`, range)}
      GROUP BY v.rule_code ORDER BY v.rule_code`,
  },
  offences_by_operator: {
    title: "Offences by operator",
    ranged: true,
    columns: [
      { key: "name", label: "Operator", kind: "text" },
      { key: "confirmed", label: "Confirmed", kind: "number", total: true },
      { key: "fines", label: "Fines", kind: "naira", total: true },
    ],
    query: (range) => sql`
      SELECT ${operatorWithCode} AS name, COUNT(*)::int AS confirmed, SUM(v.amount_kobo)::float8 AS fines
      FROM violations v JOIN operators o ON o.id = v.operator_id
      WHERE v.status = 'confirmed' AND ${between(sql`v.occurred_on`, range)}
      GROUP BY o.id ORDER BY confirmed DESC, o.name`,
  },
  inspection_coverage: {
    title: "Inspections by supervisor",
    ranged: true,
    columns: [
      { key: "name", label: "Supervisor", kind: "text" },
      { key: "days", label: "Days worked", kind: "number" },
      { key: "total", label: "Inspections", kind: "number", total: true },
      { key: "problems", label: "Problems found", kind: "number", total: true },
    ],
    query: (range) => sql`
      SELECT u.name, COUNT(DISTINCT i.business_date)::int AS days, COUNT(*)::int AS total,
        COUNT(*) FILTER (WHERE NOT i.washed OR NOT i.sticker_intact)::int AS problems
      FROM inspections i JOIN users u ON u.id = i.inspected_by
      WHERE ${between(sql`i.business_date`, range)}
      GROUP BY u.id ORDER BY total DESC`,
  },
  stock_usage: {
    title: "Store usage",
    ranged: true,
    columns: [
      { key: "name", label: "Item", kind: "text" },
      { key: "unit", label: "Unit", kind: "text" },
      { key: "quantity", label: "Quantity", kind: "number" },
      { key: "cost", label: "Cost", kind: "naira", total: true },
    ],
    query: (range) => sql`
      SELECT i.name, i.unit, (-SUM(m.quantity_milli) / 1000.0)::float8 AS quantity, (-SUM(m.cost_kobo))::float8 AS cost
      FROM stock_movements m JOIN stock_items i ON i.id = m.item_id
      WHERE m.kind = 'issued' AND NOT EXISTS (SELECT 1 FROM stock_movements r WHERE r.reverses_id = m.id)
        AND ${between(sql`m.business_date`, range)}
      GROUP BY i.id ORDER BY i.name`,
  },
  expenses_by_category: {
    title: "Expenses by category",
    ranged: true,
    columns: [
      { key: "category", label: "Category", kind: "text", labels: EXPENSE_CATEGORY_LABELS },
      { key: "entries", label: "Entries", kind: "number", total: true },
      { key: "total", label: "Spent", kind: "naira", total: true },
    ],
    query: (range) => sql`
      SELECT l.category::text AS category, COUNT(*)::int AS entries, SUM(l.amount_kobo)::float8 AS total
      FROM expense_lines l
      JOIN expense_advances a ON a.id = l.advance_id AND a.status <> 'cancelled'
      WHERE l.kind = 'spent' AND ${between(sql`l.spent_on`, range)}
        AND NOT EXISTS (SELECT 1 FROM expense_line_voids v WHERE v.line_id = l.id)
      GROUP BY l.category ORDER BY total DESC`,
  },
  expenses: {
    title: "Expenses by day, week, month or year",
    heading: (group) =>
      ({ day: "Daily expenses", week: "Weekly expenses", month: "Monthly expenses", year: "Yearly expenses" })[group],
    ranged: true,
    groupable: true,
    columns: (group) => [
      ...periodColumns(group),
      { key: "spent", label: "Spent", kind: "naira", total: true },
      ...EXPENSE_CATEGORIES.map((category) => ({
        key: category,
        label: EXPENSE_CATEGORY_LABELS[category],
        kind: "naira" as const,
        total: true,
      })),
    ],
    // Same rule as the annual balance: spent lines by the day spent, voided lines and removed records left out.
    // A day with nothing spent is left out; weeks, months and years always show.
    query: (range, group) => sql`
      WITH ${periodsCte(range, group)}
      SELECT * FROM (
        SELECT periods.lo::text AS day, periods.hi::text AS "to", l.spent, ${sql.join(
            EXPENSE_CATEGORIES.map((category) => sql`${sql.identifier(`c_${category}`)} AS ${sql.identifier(category)}`),
            sql`, `,
          )}
        FROM periods
        CROSS JOIN LATERAL (
          SELECT COALESCE(SUM(x.amount_kobo) FILTER (WHERE x.kind = 'spent'), 0)::float8 AS spent,
                 ${sql.join(
                   EXPENSE_CATEGORIES.map(
                     (category) =>
                       sql`COALESCE(SUM(x.amount_kobo) FILTER (WHERE x.kind = 'spent' AND x.category = ${category}), 0)::float8 AS ${sql.identifier(`c_${category}`)}`,
                   ),
                   sql`, `,
                 )}
          FROM expense_lines x
          JOIN expense_advances a ON a.id = x.advance_id AND a.status <> 'cancelled'
          WHERE x.spent_on BETWEEN periods.lo AND periods.hi
            AND NOT EXISTS (SELECT 1 FROM expense_line_voids v WHERE v.line_id = x.id)
        ) l
      ) r
      WHERE ${group !== "day"}::boolean OR r.spent > 0
      ORDER BY r.day DESC`,
  },
  loan_book: {
    title: "Loan book",
    ranged: false,
    columns: [
      { key: "name", label: "Operator", kind: "text" },
      { key: "status", label: "Status", kind: "text", labels: LOAN_STATUS_LABELS },
      { key: "given_on", label: "Given", kind: "date" },
      { key: "principal", label: "Loan", kind: "naira", total: true },
      { key: "repaid", label: "Repaid", kind: "naira", total: true },
      { key: "owed", label: "Still owed", kind: "naira", total: true },
    ],
    query: () => sql`
      SELECT name, status, given_on, principal, repaid, principal - repaid AS owed FROM (
        SELECT ${operatorWithCode} AS name, l.status::text AS status, l.disbursed_on::text AS given_on, l.principal_kobo::float8 AS principal,
          COALESCE((SELECT SUM(e.amount_kobo) FROM effective_allocations e WHERE e.charge_id = l.charge_id), 0)::float8 AS repaid
        FROM loans l JOIN operators o ON o.id = l.operator_id WHERE l.status <> 'cancelled'
      ) x ORDER BY status, given_on DESC`,
  },
  contributions_by_week: {
    title: "Contributions by week",
    ranged: true,
    columns: [
      { key: "week", label: "Week ending", kind: "date" },
      { key: "paid_count", label: "Paid in full", kind: "number" },
      { key: "unpaid_count", label: "Not paid", kind: "number" },
      ...CONTRIBUTION_FIGURES,
    ],
    query: (range) => sql`
      WITH ${contributionWeeksCte(range)}
      SELECT week_ending::text AS week,
        COUNT(*) FILTER (WHERE NOT waived AND paid >= due)::int AS paid_count,
        COUNT(*) FILTER (WHERE NOT waived AND paid < due)::int AS unpaid_count,
        SUM(due)::float8 AS due, SUM(paid)::float8 AS paid, SUM(due - paid)::float8 AS owed,
        COALESCE(SUM(charged) FILTER (WHERE waived), 0)::float8 AS waived
      FROM weeks GROUP BY week_ending ORDER BY week_ending DESC`,
  },
  contributions_by_operator: {
    title: "Contributions by operator",
    ranged: true,
    columns: [
      { key: "name", label: "Operator", kind: "text" },
      { key: "weeks_paid", label: "Weeks paid", kind: "number", total: true },
      { key: "weeks_unpaid", label: "Weeks not paid", kind: "number", total: true },
      ...CONTRIBUTION_FIGURES,
    ],
    query: (range) => sql`
      WITH ${contributionWeeksCte(range)}
      SELECT ${operatorWithCode} AS name,
        COUNT(*) FILTER (WHERE NOT w.waived AND w.paid >= w.due)::int AS weeks_paid,
        COUNT(*) FILTER (WHERE NOT w.waived AND w.paid < w.due)::int AS weeks_unpaid,
        SUM(w.due)::float8 AS due, SUM(w.paid)::float8 AS paid, SUM(w.due - w.paid)::float8 AS owed,
        COALESCE(SUM(w.charged) FILTER (WHERE w.waived), 0)::float8 AS waived
      FROM weeks w JOIN operators o ON o.id = w.operator_id
      GROUP BY o.id, o.name ORDER BY SUM(w.due - w.paid) DESC, o.name`,
  },
  contribution_history: {
    title: "Contribution history",
    ranged: true,
    columns: [
      { key: "week", label: "Week ending", kind: "date" },
      { key: "name", label: "Operator", kind: "text" },
      { key: "status", label: "Status", kind: "text" },
      ...CONTRIBUTION_FIGURES,
      { key: "paid_on", label: "Paid on", kind: "date" },
    ],
    query: (range) => sql`
      WITH ${contributionWeeksCte(range)}
      SELECT w.week_ending::text AS week, ${operatorWithCode} AS name,
        CASE WHEN w.waived THEN 'Waived' WHEN w.paid >= w.due THEN 'Paid' WHEN w.paid > 0 THEN 'Part paid' ELSE 'Not paid' END AS status,
        w.due::float8 AS due, w.paid::float8 AS paid, (w.due - w.paid)::float8 AS owed,
        (CASE WHEN w.waived THEN w.charged ELSE 0 END)::float8 AS waived, w.last_day AS paid_on
      FROM weeks w JOIN operators o ON o.id = w.operator_id
      ORDER BY w.week_ending DESC, o.name`,
  },
  savings_by_operator: {
    title: "Savings by operator",
    ranged: true,
    columns: [
      { key: "name", label: "Operator", kind: "text" },
      { key: "times", label: "Savings", kind: "number", total: true },
      { key: "saved", label: "Saved", kind: "naira", total: true },
      { key: "cleared", label: "Cleared debts", kind: "naira", total: true },
      { key: "given_back", label: "Given back", kind: "naira", total: true },
      { key: "damage", label: "Kept for damage", kind: "naira", total: true },
      { key: "held", label: "Held now", kind: "naira", total: true },
    ],
    // Saved, cleared, given back and damage are for the dates. Held now is every
    // saving not yet given back, whatever the dates, so it matches Total held.
    query: (range) => sql`
      WITH live AS (
        SELECT d.* FROM operator_deposits d
        WHERE NOT EXISTS (SELECT 1 FROM operator_deposit_reversals r WHERE r.deposit_id = d.id)
      ), saved AS (
        SELECT operator_id, COUNT(*)::int AS times, SUM(amount_kobo) AS total
        FROM live WHERE ${between(sql`business_date`, range)} GROUP BY operator_id
      ), settled AS (
        SELECT operator_id, SUM(cleared_kobo) AS cleared, SUM(given_back_kobo) AS given_back, SUM(kept_kobo) AS damage
        FROM deposit_settlements WHERE undone_at IS NULL AND ${between(sql`business_date`, range)} GROUP BY operator_id
      ), held AS (
        SELECT operator_id, SUM(amount_kobo) AS total FROM live
        WHERE NOT EXISTS (SELECT 1 FROM deposit_settlement_items i WHERE i.deposit_id = live.id) GROUP BY operator_id
      )
      SELECT ${operatorWithCode} AS name, COALESCE(saved.times, 0)::int AS times, COALESCE(saved.total, 0)::float8 AS saved,
        COALESCE(settled.cleared, 0)::float8 AS cleared, COALESCE(settled.given_back, 0)::float8 AS given_back,
        COALESCE(settled.damage, 0)::float8 AS damage, COALESCE(held.total, 0)::float8 AS held
      FROM operators o
      LEFT JOIN saved ON saved.operator_id = o.id
      LEFT JOIN settled ON settled.operator_id = o.id
      LEFT JOIN held ON held.operator_id = o.id
      WHERE saved.operator_id IS NOT NULL OR settled.operator_id IS NOT NULL OR held.operator_id IS NOT NULL
      ORDER BY saved DESC, o.name`,
  },
  savings_history: {
    title: "Savings history",
    ranged: true,
    columns: [
      { key: "day", label: "Date", kind: "date" },
      { key: "name", label: "Operator", kind: "text" },
      { key: "receipt", label: "Receipt", kind: "text" },
      { key: "method", label: "Method", kind: "text", labels: METHOD_LABELS },
      { key: "saved", label: "Saved", kind: "naira", total: true },
      { key: "reversed", label: "Reversed", kind: "naira", total: true },
      { key: "status", label: "Status", kind: "text" },
      { key: "taken_by", label: "Taken by", kind: "text" },
    ],
    // A reversed saving stays listed, in its own column, so it never adds to Saved.
    query: (range) => sql`
      SELECT d.business_date::text AS day, ${operatorWithCode} AS name, d.receipt_number AS receipt, d.method::text AS method,
        (CASE WHEN r.deposit_id IS NULL THEN d.amount_kobo ELSE 0 END)::float8 AS saved,
        (CASE WHEN r.deposit_id IS NULL THEN 0 ELSE d.amount_kobo END)::float8 AS reversed,
        CASE WHEN r.deposit_id IS NOT NULL THEN 'Reversed' WHEN i.deposit_id IS NOT NULL THEN 'Given back' ELSE 'Held' END AS status,
        u.name AS taken_by
      FROM operator_deposits d
      JOIN operators o ON o.id = d.operator_id
      JOIN users u ON u.id = d.received_by
      LEFT JOIN operator_deposit_reversals r ON r.deposit_id = d.id
      LEFT JOIN deposit_settlement_items i ON i.deposit_id = d.id
      WHERE ${between(sql`d.business_date`, range)}
      ORDER BY d.received_at DESC`,
  },
  waivers_by_operator: {
    title: "Waivers by operator",
    ranged: true,
    columns: [
      { key: "name", label: "Operator", kind: "text" },
      { key: "phone", label: "Phone", kind: "text" },
      { key: "times", label: "Times", kind: "number", total: true },
      { key: "days", label: "Days", kind: "number", total: true },
      { key: "waived", label: "Waived", kind: "naira", total: true },
      { key: "fines", label: "Late fines waived", kind: "naira", total: true },
      { key: "last_on", label: "Last waived", kind: "date" },
    ],
    // Dates are the day the Manager waived it. Reversed waivers are left out.
    query: (range) => sql`
      SELECT ${operatorWithCode} AS name, regexp_replace(o.phone, '^[+]234', '0') AS phone, ${waivedFigures},
        MAX(d.waived_on) FILTER (WHERE NOT d.reversed)::text AS last_on
      FROM (${waivedDays({ range })}) d JOIN operators o ON o.id = d.operator_id
      GROUP BY o.id, o.name, o.phone
      HAVING bool_or(NOT d.reversed) OR SUM(d.fine) > 0
      ORDER BY waived DESC, o.name`,
  },
  waiver_history: {
    title: "Waiver history",
    ranged: true,
    perOperator: true,
    columns: [
      { key: "waived_on", label: "Date waived", kind: "date" },
      { key: "name", label: "Operator", kind: "text" },
      { key: "tricycle", label: "Tricycle that day", kind: "text" },
      { key: "day", label: "Balance day", kind: "date" },
      { key: "waived", label: "Waived", kind: "naira", total: true },
      { key: "reversed", label: "Reversed", kind: "naira", total: true },
      { key: "fine", label: "Late fine waived", kind: "naira", total: true },
      { key: "reason", label: "Reason", kind: "text", labels: WAIVER_REASON_LABELS },
      { key: "note", label: "Note", kind: "text" },
      { key: "waived_by", label: "Waived by", kind: "text" },
      { key: "status", label: "Status", kind: "text" },
    ],
    // A reversed waiver stays listed, in its own column, so it never adds to Waived.
    query: (range, _group, operatorId) => sql`
      SELECT d.waived_on::text AS waived_on, ${operatorWithCode} AS name, t.code_number AS tricycle, d.business_date::text AS day,
        (CASE WHEN d.reversed THEN 0 ELSE d.amount END)::float8 AS waived,
        (CASE WHEN d.reversed THEN d.amount ELSE 0 END)::float8 AS reversed,
        d.fine::float8 AS fine, d.reason, d.note, u.name AS waived_by,
        CASE WHEN d.reversed THEN 'Reversed' ELSE 'In force' END AS status
      FROM (${waivedDays({ range, operatorId })}) d
      JOIN operators o ON o.id = d.operator_id
      JOIN users u ON u.id = d.waived_by
      LEFT JOIN tricycles t ON t.id = d.tricycle_id
      ORDER BY d.waived_at DESC, o.name, d.business_date`,
  },
  cash_closes: {
    title: "Cash close history",
    ranged: true,
    columns: [
      { key: "day", label: "Date", kind: "date" },
      { key: "name", label: "Held by", kind: "text" },
      { key: "expected", label: "Expected", kind: "naira", total: true },
      { key: "counted", label: "Counted", kind: "naira", total: true },
      { key: "difference", label: "Difference", kind: "naira", total: true },
      { key: "explanation", label: "Explanation", kind: "text" },
      { key: "checked", label: "Checked by", kind: "text" },
    ],
    query: (range) => sql`
      SELECT c.business_date::text AS day, u.name, c.expected_kobo::float8 AS expected,
        COALESCE(x.counted_kobo, c.counted_kobo)::float8 AS counted,
        (COALESCE(x.counted_kobo, c.counted_kobo) - c.expected_kobo)::float8 AS difference,
        CONCAT_WS(' ', NULLIF(c.explanation, ''), CASE WHEN x.close_id IS NOT NULL
          THEN 'Corrected from ' || to_char(c.counted_kobo / 100.0, 'FM999,999,999') || ': ' || x.reason END) AS explanation,
        COALESCE(ck.name, '') AS checked
      FROM cash_closes c JOIN users u ON u.id = c.custodian_id
      LEFT JOIN cash_close_checks k ON k.close_id = c.id
      LEFT JOIN cash_close_corrections x ON x.close_id = c.id
      LEFT JOIN users ck ON ck.id = k.checked_by
      WHERE ${between(sql`c.business_date`, range)}
      ORDER BY c.business_date DESC, u.name`,
  },
} satisfies Record<string, Report>;

export type ReportKey = keyof typeof REPORTS;
export const isReportKey = (key: string): key is ReportKey => Object.hasOwn(REPORTS, key);

export async function runReport(ctx: Ctx, key: ReportKey, range: Range, requested: Grouping = "day", operatorId?: string) {
  requirePermission(ctx, "finance.view");
  const report: Report = REPORTS[key];
  const group = report.groupable ? requested : "day";
  const columns = typeof report.columns === "function" ? report.columns(group) : report.columns;
  const title = report.heading ? report.heading(group) : report.title;
  const rows = (await db.execute(report.query(range, group, operatorId))) as unknown as Record<string, string | number>[];
  const totals = Object.fromEntries(
    columns
      .filter((column) => column.total)
      .map((column) => [column.key, rows.reduce((sum, row) => sum + Number(row[column.key] ?? 0), 0)]),
  );
  return { title, ranged: report.ranged, groupable: !!report.groupable, perOperator: !!report.perOperator, group, columns, rows, totals };
}

/** A spreadsheet runs a cell starting with these as a formula, so names are neutralised. */
const neutralise = (text: string) => (/^[=+\-@\t\r]/.test(text) ? `'${text}` : text);
const quote = (text: string) => (/[",\n\r]/.test(text) ? `"${text.replaceAll('"', '""')}"` : text);

export function reportCsv(report: Pick<Awaited<ReturnType<typeof runReport>>, "columns" | "rows">): string {
  const cell = (column: Column, value: string | number | undefined) => {
    if (value === undefined || value === null) return "";
    if (column.kind === "naira") return (Number(value) / 100).toFixed(2);
    if (column.kind === "number") return String(value);
    return quote(neutralise(column.labels?.[String(value)] ?? String(value)));
  };
  const lines = [
    report.columns.map((column) => quote(column.label)).join(","),
    ...report.rows.map((row) => report.columns.map((column) => cell(column, row[column.key])).join(",")),
  ];
  return `﻿${lines.join("\r\n")}\r\n`;
}
