import type { Metadata } from "next";
import Link from "next/link";
import { RangeChips } from "@/components/range-chips";
import { Card, Empty, LinkButton, PageHeader, SearchBar } from "@/components/ui";
import { WaiverCard, WaiverPages } from "@/components/waiver-card";
import { coverageDates } from "@/lib/cash-rhythm";
import { businessDate } from "@/lib/clock";
import { isUuid } from "@/lib/fields";
import { countText, formatDate, queryValue } from "@/lib/format";
import { formatNaira } from "@/lib/money";
import { monthStart, parseRange, weekStart } from "@/lib/periods";
import { can } from "@/lib/permissions";
import { requirePage } from "@/lib/session";
import { listWaivers, WAIVER_REASON_LABELS, waiversByOperator, waiverTotals, type WaiverFilter, type WaiverReason } from "@/services/waivers";
import { helpForPage, tourForPage } from "@/guide";

export const metadata: Metadata = { title: "Waivers" };

const REASON_OPTIONS = Object.fromEntries(Object.entries(WAIVER_REASON_LABELS)) as Record<string, string>;

export default async function WaiversPage({ searchParams }: { searchParams: Promise<Record<string, unknown>> }) {
  const ctx = await requirePage("finance.view");
  const params = await searchParams;
  const q = queryValue(params.q)?.trim().slice(0, 60) ?? "";
  const reasonParam = queryValue(params.status);
  const reason = reasonParam && reasonParam in WAIVER_REASON_LABELS ? (reasonParam as WaiverReason) : undefined;
  const show = queryValue(params.show);
  const day = queryValue(params.day);
  const canWaive = can(ctx.actor.role, "balance.waive");
  const today = businessDate(ctx.clock());
  const byOperator = queryValue(params.view) === "operator";
  const range = parseRange({ from: queryValue(params.from), to: queryValue(params.to) });
  const filter: WaiverFilter = {
    range,
    reason,
    q: q || undefined,
    id: show && isUuid(show) ? show : undefined,
    fleetDay: day && parseRange({ from: day, to: day }) ? day : undefined,
  };
  const narrowed = Boolean(q || reason || filter.id || filter.fleetDay);

  const [week, month, all, totals, list, people] = await Promise.all([
    waiverTotals(ctx, { range: { from: weekStart(today), to: today } }),
    waiverTotals(ctx, { range: { from: monthStart(today), to: today } }),
    waiverTotals(ctx),
    waiverTotals(ctx, filter),
    byOperator ? null : listWaivers(ctx, filter, Number(queryValue(params.page) ?? 1)),
    byOperator ? waiversByOperator(ctx, filter) : null,
  ]);

  const dates: Record<string, string | undefined> = { from: range?.from, to: range?.to };
  const chosen = { q: q || undefined, status: reason };
  const link = (next: Record<string, string | undefined>) => {
    const query = new URLSearchParams(Object.entries(next).filter((entry): entry is [string, string] => Boolean(entry[1])));
    return query.size > 0 ? `/waivers?${query}` : "/waivers";
  };
  const view = byOperator ? "operator" : undefined;
  const reportDates = `from=${range?.from ?? all.firstOn ?? today}&to=${range?.to ?? today}`;

  return (
    <>
      <PageHeader
        help={helpForPage(ctx.actor.role, "/waivers")?.id}
        tour={tourForPage(ctx.actor.role, "/waivers")?.id}
        title="Waivers"
        subtitle="Daily balances forgiven by the Manager"
        back={{ href: "/money", label: "Money" }}
      />
      <div className="space-y-4">
        <div className="grid grid-cols-2 gap-3 lg:grid-cols-3">
          <Tile label="This week" value={formatNaira(week.waivedKobo)} />
          <Tile label="This month" value={formatNaira(month.waivedKobo)} />
          <Tile label="Waivers in force" value={String(all.times)} />
        </div>

        {canWaive ? (
          <p className="text-sm text-muted">
            To waive an operator&apos;s days, use <span className="font-semibold text-ink">Waive</span> on{" "}
            <Link href="/arrears" className="font-semibold text-gold-deep underline underline-offset-2">
              Unpaid balances
            </Link>
            . To waive a past day for the whole fleet, use{" "}
            <Link href="/no-balance-days" className="font-semibold text-gold-deep underline underline-offset-2">
              No-balance days
            </Link>
            .
          </p>
        ) : null}

        <nav aria-label="View" data-tour="waiver-views" className="flex gap-2">
          {[
            { label: "All waivers", value: undefined },
            { label: "By operator", value: "operator" },
          ].map((tab) => (
            <Link
              key={tab.label}
              href={link({ view: tab.value, ...dates, ...chosen })}
              aria-current={view === tab.value ? "page" : undefined}
              className="inline-flex min-h-11 flex-1 items-center justify-center rounded-xl border border-line bg-card px-4 text-sm font-semibold aria-[current=page]:border-ink aria-[current=page]:bg-ink aria-[current=page]:text-gold-light sm:flex-none"
            >
              {tab.label}
            </Link>
          ))}
        </nav>

        <div>
          <RangeChips href="/waivers" range={range} today={today} keep={{ view, ...chosen }} />
          <SearchBar
            q={q}
            status={reason}
            placeholder="Search operator, phone, tricycle, plate or note"
            options={REASON_OPTIONS}
            allLabel="All reasons"
            keep={{ view, ...dates }}
          />
          {narrowed ? (
            <p className="-mt-2 text-sm text-muted" aria-live="polite">
              Showing only waivers that match.{" "}
              <Link
                href={link({ view, ...dates })}
                className="inline-flex min-h-11 items-center font-semibold text-gold-deep underline underline-offset-2"
              >
                Show all
              </Link>
            </p>
          ) : null}
        </div>

        <Card
          tour="waiver-total"
          title={range ? `Waived ${coverageDates(range.from, range.to)}` : "Waived, all time"}
          subtitle="By the day the Manager waived it. Reversed waivers are not counted."
        >
          <p className="text-2xl font-bold tabular-nums">{formatNaira(totals.waivedKobo)}</p>
          <p className="mt-1 text-sm text-muted">
            {countText(totals.times, "waiver")} · {countText(totals.days, "day")}
            {totals.finesKobo > 0 ? ` · late fines of ${formatNaira(totals.finesKobo)} waived too` : ""}
          </p>
          <div data-tour="waiver-reports" className="mt-3 flex flex-wrap gap-2">
            <LinkButton href={`/reports/waivers_by_operator?${reportDates}`} variant="secondary">
              Report by operator
            </LinkButton>
            <LinkButton href={`/reports/waiver_history?${reportDates}`} variant="secondary">
              Waiver history
            </LinkButton>
          </div>
          {narrowed ? <p className="mt-2 text-sm text-muted">The reports cover every waiver in these dates, not only the search.</p> : null}
        </Card>

        {people ? (
          people.length === 0 ? (
            <Empty>{narrowed || range ? "No waiver matches." : "No balance has been waived yet."}</Empty>
          ) : (
            <Card title={`Operators (${people.length})`} subtitle="Largest amount first. Tap a name for the full history.">
              <ul className="divide-y divide-line">
                {people.map((row) => (
                  <li key={row.operatorId}>
                    <Link
                      href={`/operators/${row.operatorId}/waivers${range ? `?from=${range.from}&to=${range.to}` : ""}`}
                      className="flex min-h-14 items-center justify-between gap-3 py-3 hover:text-gold-deep"
                    >
                      <span className="min-w-0">
                        <span className="block font-semibold [overflow-wrap:anywhere]">
                          {row.code ? `${row.name} · ${row.code}` : row.name}
                        </span>
                        <span className="text-sm text-muted">
                          {countText(row.times, "waiver")} · {countText(row.days, "day")}
                          {row.lastOn ? ` · last on ${formatDate(row.lastOn)}` : ""}
                          {row.finesKobo > 0 ? ` · late fines ${formatNaira(row.finesKobo)}` : ""}
                        </span>
                      </span>
                      <span className="shrink-0 font-bold tabular-nums">{formatNaira(row.waivedKobo)}</span>
                    </Link>
                  </li>
                ))}
              </ul>
            </Card>
          )
        ) : list!.items.length === 0 ? (
          <Empty>{narrowed || range ? "No waiver matches." : "No balance has been waived yet."}</Empty>
        ) : (
          <div className="space-y-3">
            {list!.items.map((w) => (
              <WaiverCard key={w.id} w={w} canReverse={canWaive} />
            ))}
            <WaiverPages
              page={list!.page}
              pages={list!.pages}
              href={(page) => link({ ...dates, ...chosen, show: filter.id, day: filter.fleetDay, page: String(page) })}
            />
          </div>
        )}
      </div>
    </>
  );
}

function Tile({ label, value }: { label: string; value: string }) {
  return (
    <div className="rounded-2xl border border-line bg-card p-4">
      <div className="text-xs font-medium text-muted">{label}</div>
      <div className="mt-1 text-xl font-semibold tabular-nums text-ink">{value}</div>
    </div>
  );
}
