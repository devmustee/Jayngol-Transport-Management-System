import type { Metadata } from "next";
import Link from "next/link";
import { RangeChips } from "@/components/range-chips";
import { Badge, Card, Empty, LinkButton, PageHeader, SearchBar } from "@/components/ui";
import { coverageDates } from "@/lib/cash-rhythm";
import { formatDate, formatDateTime, METHOD_LABELS, OPERATOR_STATUS_LABELS, queryValue } from "@/lib/format";
import { formatNaira } from "@/lib/money";
import { namedRanges, parseRange, whichNamedRange, NAMED_RANGES } from "@/lib/periods";
import { can } from "@/lib/permissions";
import { requirePage } from "@/lib/session";
import { helpForPage, tourForPage } from "@/guide";
import { firstSavingDay, listDeposits, SAVING_STATES, type SavingFilter, type SavingState } from "@/services/deposits";
import { depositsToSettle, listSettlements, monthEnd, notSavingThisMonth } from "@/services/deposit-settlements";
import { moneySources } from "@/services/cash-book";
import { RefundAllForm } from "@/components/forms/refund-all-form";
import { businessDate } from "@/lib/clock";

export const metadata: Metadata = { title: "Operator savings" };

const METHOD_ORDER = ["cash", "pos", "transfer"] as const;
const METHOD_OPTIONS = Object.fromEntries(METHOD_ORDER.map((method) => [method, METHOD_LABELS[method]!]));
const SELECT =
  "min-h-12 flex-[1_1_9rem] cursor-pointer rounded-xl border border-line bg-card px-3.5 py-2.5 text-base text-ink transition-colors focus:border-gold";

/** The name with the code of the tricycle they hold, or last held. */
const withCode = (name: string, code: string | null) => (code ? `${name} · ${code}` : name);

export default async function DepositsPage({ searchParams }: { searchParams: Promise<Record<string, unknown>> }) {
  const ctx = await requirePage("finance.view");
  const today = businessDate(ctx.clock());
  const params = await searchParams;
  const text = (key: string) => queryValue(params[key]);
  // All time, dates chosen, one day from an older link, or this month.
  const oldDay = text("date");
  const range =
    text("all") === "1"
      ? null
      : (parseRange({ from: text("from"), to: text("to") }) ??
        parseRange({ from: oldDay, to: oldDay }) ??
        namedRanges(today).month);
  const named = range ? whichNamedRange(range, today) : null;
  const namedLabel = NAMED_RANGES.find(({ key }) => key === named)?.label.toLowerCase();
  const when = range ? (namedLabel ?? coverageDates(range.from, range.to)) : "all time";
  const q = text("q")?.trim().slice(0, 60) ?? "";
  const method = METHOD_ORDER.find((value) => value === text("status"));
  const stateText = text("state");
  const state = stateText && Object.hasOwn(SAVING_STATES, stateText) ? (stateText as SavingState) : undefined;
  const filter: SavingFilter = { q: q || undefined, method, state };
  const filtered = Boolean(q || method || state);
  const dates: Record<string, string> = range ? { from: range.from, to: range.to } : { all: "1" };
  const canSettle = can(ctx.actor.role, "deposit.settle");
  const [day, toSettle, settled, notSaving, sources, reportFrom] = await Promise.all([
    listDeposits(ctx, range, filter),
    depositsToSettle(undefined, today),
    listSettlements(ctx),
    notSavingThisMonth(undefined, today),
    canSettle ? moneySources(ctx) : [],
    range ? range.from : firstSavingDay(ctx),
  ]);
  const reportDates = `from=${reportFrom}&to=${range?.to ?? today}`;
  const refundDay = monthEnd(today) === today;
  const month = new Date(`${today}T00:00:00Z`).toLocaleString("en-GB", { month: "long", timeZone: "UTC" });

  return (
    <>
      <PageHeader
        title="Operator savings"
        tour={tourForPage(ctx.actor.role, "/deposits")?.id}
        help={helpForPage(ctx.actor.role, "/deposits")?.id}
        subtitle="Saved by operators through the month and given back at the month end. It is not income."
        back={{ href: "/money", label: "Money" }}
        action={can(ctx.actor.role, "payment.record") ? <LinkButton href="/deposits/new">Record saving</LinkButton> : undefined}
      />
      <div className="space-y-4">
        <Card tour="savings-held">
          <p className="text-sm font-semibold text-muted">Total held</p>
          <p className="mt-1 text-3xl font-bold tabular-nums">{formatNaira(day.heldKobo)}</p>
          <p className="mt-1 text-sm text-muted">Savings not yet given back.</p>
        </Card>
        {toSettle.length > 0 ? (
          <Card
            title={refundDay ? `To give back for ${month}` : "To give back"}
            subtitle={
              canSettle
                ? "Every debt is cleared from each person's savings and the rest given back. Untick anyone with damage and give back on their own page."
                : "The Manager gives savings back at the month end."
            }
          >
            {canSettle ? (
              <RefundAllForm
                label={refundDay ? `Give back all for ${month}` : "Give back all ticked"}
                sources={sources}
                rows={toSettle.map((row) => ({
                  operatorId: row.operator_id,
                  name: withCode(row.name, row.code),
                  heldKobo: row.held,
                  owedKobo: row.owed,
                  workshop: row.workshop_this_month,
                  blocked:
                    row.status !== "active" && row.has_tricycle
                      ? `${OPERATOR_STATUS_LABELS[row.status as keyof typeof OPERATOR_STATUS_LABELS] ?? row.status}: tricycle not returned yet`
                      : null,
                }))}
              />
            ) : (
              <ul className="divide-y divide-line">
                {toSettle.map((row) => (
                  <li key={row.operator_id} className="flex min-h-12 items-center justify-between gap-3 py-2">
                    <span className="min-w-0 font-semibold [overflow-wrap:anywhere]">{withCode(row.name, row.code)}</span>
                    <span className="shrink-0 font-bold tabular-nums">{formatNaira(row.held)}</span>
                  </li>
                ))}
              </ul>
            )}
          </Card>
        ) : (
          <p className="text-sm text-muted">Savings are given back on {formatDate(monthEnd(today))}.</p>
        )}
        {notSaving.length > 0 ? (
          <Card title={`Not saving this month (${notSaving.length})`} subtitle={`Working operators with nothing saved since the 1st. A reminder ${Number(today.slice(8)) >= 5 ? "went out" : "goes out"} on the 5th.`}>
            <p className="text-sm [overflow-wrap:anywhere]">
              {notSaving.map((row, i) => (
                <span key={row.operator_id}>
                  {i > 0 ? "; " : ""}
                  <Link href={`/operators/${row.operator_id}`} className="hover:text-gold-deep">
                    {withCode(row.name, row.code)}
                  </Link>
                </span>
              ))}
            </p>
          </Card>
        ) : null}
        {settled.length > 0 ? (
          <Card title="Given back">
            <ul className="divide-y divide-line">
              {settled.map((s) => (
                <li key={s.id}>
                  <Link
                    href={`/operators/${s.operatorId}#deposit`}
                    className="flex min-h-12 items-center justify-between gap-3 py-2 hover:text-gold-deep"
                  >
                    <span className="min-w-0">
                      <span className="block font-semibold [overflow-wrap:anywhere]">{withCode(s.operatorName, s.operatorCode)}</span>
                      <span className="text-sm text-muted">
                        {formatDate(s.businessDate)} · cleared {formatNaira(s.clearedKobo)} · given back {formatNaira(s.givenBackKobo)}
                        {s.keptKobo > 0 ? ` · damage ${formatNaira(s.keptKobo)}` : ""}
                      </span>
                    </span>
                    <span className="shrink-0 font-bold tabular-nums">{formatNaira(s.heldKobo)}</span>
                  </Link>
                </li>
              ))}
            </ul>
          </Card>
        ) : null}
        <section aria-labelledby="saved-day" className="space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 id="saved-day" className="text-lg font-bold">
              {range ? `Saved ${when}` : "Saved, all time"}
            </h2>
            <div data-tour="savings-reports" className="flex flex-wrap gap-2">
              <LinkButton href={`/reports/savings_by_operator?${reportDates}`} variant="secondary">
                Report by operator
              </LinkButton>
              <LinkButton href={`/reports/savings_history?${reportDates}`} variant="secondary">
                Savings history
              </LinkButton>
            </div>
          </div>
          <RangeChips
            href="/deposits"
            range={range}
            today={today}
            first={{ label: "All time", params: { all: "1" } }}
            keep={{ q: q || undefined, status: method, state }}
          />
          <SearchBar
            q={q}
            status={method}
            placeholder="Search operator, phone, code or receipt"
            options={METHOD_OPTIONS}
            allLabel="All methods"
            keep={dates}
            extra={
              <select name="state" defaultValue={state ?? ""} aria-label="Held or given back" className={SELECT}>
                <option value="">Held or given back</option>
                {Object.entries(SAVING_STATES).map(([value, label]) => (
                  <option key={value} value={value}>
                    {label}
                  </option>
                ))}
              </select>
            }
          />
          {filtered ? (
            <p className="text-sm text-muted" aria-live="polite">
              The total and list show only savings that match.{" "}
              <Link
                href={`/deposits?${new URLSearchParams(dates)}`}
                className="inline-flex min-h-11 items-center font-semibold text-gold-deep underline underline-offset-2"
              >
                Clear search
              </Link>
            </p>
          ) : null}
          <Card tour="savings-totals" title="Totals" subtitle="By the day the saving was taken. Reversed savings are left out of the total.">
            <dl className="divide-y divide-line">
              {METHOD_ORDER.map((method) => (
                <div key={method} className="flex justify-between gap-3 py-2 text-sm">
                  <dt>{METHOD_LABELS[method]}</dt>
                  <dd className="tabular-nums">{formatNaira(day.byMethod[method] ?? 0)}</dd>
                </div>
              ))}
              <div className="flex justify-between gap-3 py-2 font-bold">
                <dt>
                  Total · {day.takenCount} saving{day.takenCount === 1 ? "" : "s"}
                </dt>
                <dd className="tabular-nums">{formatNaira(day.takenKobo)}</dd>
              </div>
              {day.reversedCount > 0 ? (
                <div className="flex justify-between gap-3 py-2 text-sm text-danger">
                  <dt>
                    Reversed · {day.reversedCount} saving{day.reversedCount === 1 ? "" : "s"}
                  </dt>
                  <dd className="tabular-nums">{formatNaira(day.reversedKobo)}</dd>
                </div>
              ) : null}
            </dl>
          </Card>
          {day.truncated ? <p className="text-sm text-muted">Showing the latest 200 savings. The totals cover all of them; the Savings history report lists every one.</p> : null}
          {day.items.length === 0 ? (
            <Empty>{filtered ? "No saving matches." : range ? `No savings recorded ${namedLabel ?? `for ${when}`}.` : "No savings recorded yet."}</Empty>
          ) : (
            <ul className="divide-y divide-line overflow-hidden rounded-xl border border-line bg-card">
              {day.items.map((deposit) => (
                <li key={deposit.id}>
                  <Link href={`/deposits/${deposit.id}`} className="flex min-h-14 items-center justify-between gap-3 px-4 py-3 transition-colors hover:bg-gold-wash">
                    <div className="min-w-0">
                      <div className="font-bold leading-snug [overflow-wrap:anywhere]">{withCode(deposit.operatorName, deposit.operatorCode)}</div>
                      <div className="text-sm text-muted">
                        {deposit.receiptNumber} · {METHOD_LABELS[deposit.method]} · {formatDateTime(deposit.receivedAt)}
                      </div>
                    </div>
                    <div className="shrink-0 text-right">
                      <div className={`font-bold tabular-nums ${deposit.reversedAt ? "text-muted line-through" : ""}`}>
                        {formatNaira(deposit.amountKobo)}
                      </div>
                      {deposit.reversedAt ? (
                        <Badge tone="bad">Reversed</Badge>
                      ) : deposit.settlementId ? (
                        <Badge tone="plain">Given back</Badge>
                      ) : null}
                    </div>
                  </Link>
                </li>
              ))}
            </ul>
          )}
        </section>
      </div>
    </>
  );
}
