import { randomUUID } from "node:crypto";
import type { Metadata } from "next";
import Link from "next/link";
import { recordExpenseAction } from "@/app/actions";
import { ActionForm, Field, SelectField, SubmitButton, TextareaField } from "@/components/form";
import { PhotoInput } from "@/components/photo-input";
import { SpentOnFields } from "@/components/forms/spent-on-fields";
import { RangeChips } from "@/components/range-chips";
import { Badge, Card, Disclosure, Empty, LinkButton, PageHeader, StatTile } from "@/components/ui";
import { coverageDates } from "@/lib/cash-rhythm";
import { addDays, businessDate } from "@/lib/clock";
import { ADVANCE_STATUS_LABELS, EXPENSE_CATEGORY_LABELS, formatDate, queryValue } from "@/lib/format";
import { formatNaira } from "@/lib/money";
import { can } from "@/lib/permissions";
import { parseRange, whichNamedRange, type NamedRangeKey } from "@/lib/periods";
import { requirePage } from "@/lib/session";
import { helpForPage } from "@/guide";
import { EXPENSE_FREE_DAYS, expenseTotals, listAdvances } from "@/services/expenses";

export const metadata: Metadata = { title: "Expenses" };

type Row = Awaited<ReturnType<typeof listAdvances>>["submitted"][number];

function Advances({ rows }: { rows: Row[] }) {
  return (
    <ul className="divide-y divide-line">
      {rows.map((row) => (
        <li key={row.id}>
          <Link href={`/expenses/${row.id}`} className="flex items-start justify-between gap-3 py-2">
            <div className="min-w-0">
              <div className="font-semibold">{row.purpose}</div>
              <div className="text-sm text-muted">
                {formatDate(row.collectedOn)} · {row.recordedBy}
                {row.category ? ` · ${EXPENSE_CATEGORY_LABELS[row.category as keyof typeof EXPENSE_CATEGORY_LABELS] ?? row.category}` : ""}
              </div>
              {row.returnNote && row.status !== "cancelled" ? (
                <div className="text-sm font-medium text-danger">Sent back: {row.returnNote}</div>
              ) : null}
              {row.status === "cancelled" && row.cancelReason ? (
                <div className="text-sm text-muted [overflow-wrap:anywhere]">Why: {row.cancelReason}</div>
              ) : null}
              {row.backdateReason ? (
                <div className="text-sm text-muted [overflow-wrap:anywhere]">Recorded late: {row.backdateReason}</div>
              ) : null}
            </div>
            <div className="shrink-0 text-right">
              <div className={`font-semibold tabular-nums ${row.status === "cancelled" ? "text-muted line-through" : ""}`}>
                {formatNaira(row.amountKobo)}
              </div>
              {row.status === "cancelled" ? (
                <Badge tone={row.rejectedBy ? "bad" : "plain"}>{row.rejectedBy ? "Rejected" : "Removed"}</Badge>
              ) : row.status === "open" && !row.oneStep ? (
                <div className="text-sm text-muted">{formatNaira(row.amountKobo - row.accountedKobo)} left</div>
              ) : row.status === "countersigned" && row.countersignedBy === null ? (
                <Badge tone="good">No approval needed</Badge>
              ) : (
                <Badge tone={row.status === "countersigned" ? "good" : row.status === "open" ? "bad" : "gold"}>
                  {ADVANCE_STATUS_LABELS[row.status]}
                </Badge>
              )}
            </div>
          </Link>
        </li>
      ))}
    </ul>
  );
}

const PHRASES: Record<NamedRangeKey, string> = {
  today: "today",
  yesterday: "yesterday",
  week: "this week",
  "last-week": "last week",
  month: "this month",
  "last-month": "last month",
};

export default async function ExpensesPage({
  searchParams,
}: {
  searchParams: Promise<{ record?: string; collect?: string; month?: string; from?: string; to?: string; all?: string }>;
}) {
  const ctx = await requirePage("finance.view");
  const query = await searchParams;
  const record = query.record === "1" || query.collect === "1";
  const today = businessDate(ctx.clock());
  // All time, dates chosen, a month from an older link, or this month.
  const allTime = queryValue(query.all) === "1";
  const period = allTime ? null : (parseRange(query) ?? queryValue(query.month));
  const [data, totals] = await Promise.all([listAdvances(ctx, period), expenseTotals(ctx)]);
  const { range } = data;
  const named = range ? whichNamedRange(range, today) : null;
  /** "this week", "for 3 Nov 2026 to 9 Nov 2026", or null for all time. */
  const phrase = !range ? null : named ? PHRASES[named] : `for ${coverageDates(range.from, range.to)}`;
  /** "Spent this week", "Spent 3 Nov 2026 to 9 Nov 2026", "Spent, all time". */
  const titled = (what: string) => (phrase ? `${what} ${phrase.replace(/^for /, "")}` : `${what}, all time`);
  const reportRange = range ?? { from: totals.all.from, to: today };
  const reportHref = `/reports/expenses?from=${reportRange.from}&to=${reportRange.to}&group=${range ? "week" : "month"}`;
  const managerRecords = can(ctx.actor.role, "expense.countersign");
  return (
    <>
      <PageHeader
        title="Expenses"
        help={helpForPage(ctx.actor.role, "/expenses")?.id}
        subtitle="Money spent, taken off the company balance. Never paid back."
        back={{ href: "/money", label: "Money" }}
        action={
          <LinkButton href={reportHref} variant="secondary">
            Expense report
          </LinkButton>
        }
      />
      <div className="space-y-4">
        <section aria-label="Totals spent" className="grid grid-cols-1 gap-3 sm:grid-cols-3">
          <StatTile
            label="This week"
            value={formatNaira(totals.week.kobo)}
            href={`/expenses?from=${totals.week.from}&to=${totals.week.to}`}
            subtext={coverageDates(totals.week.from, totals.week.to)}
          />
          <StatTile
            label="This month"
            value={formatNaira(totals.month.kobo)}
            href="/expenses"
            subtext={coverageDates(totals.month.from, totals.month.to)}
          />
          <StatTile
            label="All time"
            value={formatNaira(totals.all.kobo)}
            href="/expenses?all=1"
            subtext={totals.all.kobo > 0 ? `Since ${formatDate(totals.all.from)}` : "Nothing spent yet"}
          />
        </section>
        {data.canRecord ? (
          <Disclosure label="Record an expense" open={record}>
            <ActionForm action={recordExpenseAction}>
              <TextareaField name="description" label="What it was for" />
              <SelectField name="category" label="Category" defaultValue="">
                <option value="" disabled>Choose…</option>
                {Object.entries(EXPENSE_CATEGORY_LABELS).map(([value, label]) => (
                  <option key={value} value={value}>{label}</option>
                ))}
              </SelectField>
              <Field name="amount" label="Amount (₦)" inputMode="decimal" autoComplete="off" />
              <input type="hidden" name="clientId" value={randomUUID()} />
              <SpentOnFields today={today} freeFrom={addDays(today, -EXPENSE_FREE_DAYS)} defaultValue={today} />
              <PhotoInput name="photo" label="Receipt photo (optional)" />
              <p className="text-sm text-muted">
                {managerRecords
                  ? "It comes off the company balance now. Yours needs no approval, and you can correct it until the end of today."
                  : "It comes off the company balance now and waits for the Manager's approval."}
              </p>
              <SubmitButton>Record expense</SubmitButton>
            </ActionForm>
          </Disclosure>
        ) : null}
        {data.sentBack.length > 0 ? (
          <Card title={`Sent back to correct (${data.sentBack.length})`}>
            <Advances rows={data.sentBack} />
          </Card>
        ) : null}
        <Card title={`Waiting for approval (${data.submitted.length})`}>
          {data.submitted.length === 0 ? <Empty>Nothing is waiting for approval.</Empty> : <Advances rows={data.submitted} />}
        </Card>
        <section aria-labelledby="period-heading" className="space-y-3">
          <h2 id="period-heading" className="text-lg font-bold">
            {titled("Spent")}
          </h2>
          <RangeChips href="/expenses" range={range} today={today} first={{ label: "All time", params: { all: "1" } }} />
          <Card subtitle="By the day the money was spent. Waiting and approved expenses count; removed and rejected ones do not.">
            <dl className="divide-y divide-line">
              {data.byCategory.length === 0 ? (
                <div className="py-2 text-sm text-muted">{phrase ? `Nothing spent ${phrase}.` : "Nothing spent yet."}</div>
              ) : (
                data.byCategory.map((row) => (
                  <div key={row.category ?? "none"} className="flex justify-between gap-3 py-2 text-sm">
                    <dt>
                      {row.category
                        ? (EXPENSE_CATEGORY_LABELS[row.category as keyof typeof EXPENSE_CATEGORY_LABELS] ?? row.category)
                        : "Not itemised"}
                    </dt>
                    <dd className="tabular-nums">{formatNaira(row.total)}</dd>
                  </div>
                ))
              )}
              <div className="flex justify-between gap-3 py-2 font-bold">
                <dt>Total</dt>
                <dd className="tabular-nums">{formatNaira(data.spentKobo)}</dd>
              </div>
            </dl>
            {data.spentKobo > 0 ? (
              <dl className="mt-2 space-y-1 border-t border-line pt-3 text-sm text-muted" aria-label="Where the total sits">
                <div className="flex justify-between gap-3">
                  <dt>Approved</dt>
                  <dd className="tabular-nums">{formatNaira(data.approvedKobo)}</dd>
                </div>
                <div className="flex justify-between gap-3">
                  <dt>Waiting for approval or sent back</dt>
                  <dd className="tabular-nums">{formatNaira(data.waitingKobo)}</dd>
                </div>
                {data.olderKobo > 0 ? (
                  <div className="flex justify-between gap-3">
                    <dt>
                      <a href="#older-records" className="underline underline-offset-2 hover:text-ink">
                        From older records still to finish
                      </a>
                    </dt>
                    <dd className="tabular-nums">{formatNaira(data.olderKobo)}</dd>
                  </div>
                ) : null}
              </dl>
            ) : null}
          </Card>
          <Card title={`${titled("Approved")} (${data.done.length})`}>
            {data.done.length === 0 ? (
              <Empty>{phrase ? `No expense approved ${phrase}.` : "No expense approved yet."}</Empty>
            ) : (
              <Advances rows={data.done} />
            )}
          </Card>
          {data.removed.length > 0 ? (
            <Card
              title={`${titled("Removed or rejected")} (${data.removed.length})`}
              subtitle="The money went back on the balance."
            >
              <Advances rows={data.removed} />
            </Card>
          ) : null}
        </section>
        {data.older.length > 0 ? (
          <div id="older-records" className="scroll-mt-24">
            <Card title={`Older records to finish (${data.older.length})`}>
              <p className="mb-2 text-sm text-muted">Funds collected before expenses were recorded in one step.</p>
              <Advances rows={data.older} />
            </Card>
          </div>
        ) : null}
      </div>
    </>
  );
}
