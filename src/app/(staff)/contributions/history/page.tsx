import type { Metadata } from "next";
import Link from "next/link";
import { ChevronRight } from "lucide-react";
import { RangeChips } from "@/components/range-chips";
import { Badge, Card, Empty, LinkButton, PageHeader } from "@/components/ui";
import { helpForPage, tourForPage } from "@/guide";
import { coverageDates } from "@/lib/cash-rhythm";
import { businessDate } from "@/lib/clock";
import { formatDate, queryValue } from "@/lib/format";
import { formatNaira } from "@/lib/money";
import { parseRange } from "@/lib/periods";
import { requirePage } from "@/lib/session";
import { db } from "@/db";
import { listContributionRates } from "@/services/contributions";
import { runReport } from "@/services/reports";

export const metadata: Metadata = { title: "Contribution history" };

/** Every week's contributions together, with the reports for the same dates. */
export default async function ContributionHistoryPage({ searchParams }: { searchParams: Promise<Record<string, unknown>> }) {
  const ctx = await requirePage("finance.view");
  const params = await searchParams;
  const today = businessDate(ctx.clock());
  const range = parseRange({ from: queryValue(params.from), to: queryValue(params.to) });
  const startsOn = (await listContributionRates(db))[0]?.effective_from ?? today;
  const dates = range ?? { from: startsOn < today ? startsOn : today, to: today };
  const { rows, totals } = await runReport(ctx, "contributions_by_week", dates);
  const query = `from=${dates.from}&to=${dates.to}`;

  return (
    <>
      <PageHeader
        title="Contribution history"
        tour={tourForPage(ctx.actor.role, "/contributions/history")?.id}
        help={helpForPage(ctx.actor.role, "/contributions/history")?.id}
        subtitle={range ? coverageDates(range.from, range.to) : "Every week since contributions started"}
        back={{ href: "/contributions", label: "Contributions" }}
      />
      <RangeChips href="/contributions/history" range={range} today={today} first={{ label: "All time", params: {} }} />
      <div className="space-y-4">
        <dl data-tour="contribution-figures" className="grid grid-cols-2 gap-3 lg:grid-cols-4">
          <Figure label="Paid" value={totals.paid!} />
          <Figure label="Still owed" value={totals.owed!} />
          <Figure label="Due" value={totals.due!} />
          <Figure label="Waived" value={totals.waived!} />
        </dl>
        <Card tour="contribution-reports" title="Reports for these dates" subtitle="Each one can be downloaded or saved as PDF.">
          <div className="flex flex-wrap gap-2">
            <LinkButton href={`/reports/contributions_by_operator?${query}`} variant="secondary">
              By operator
            </LinkButton>
            <LinkButton href={`/reports/contributions_by_week?${query}`} variant="secondary">
              By week
            </LinkButton>
            <LinkButton href={`/reports/contribution_history?${query}`} variant="secondary">
              Every operator, every week
            </LinkButton>
          </div>
        </Card>
        {rows.length === 0 ? (
          <Empty>No Sunday in these dates has been charged.</Empty>
        ) : (
          <Card tour="contribution-weeks" title={`Weeks (${rows.length})`} subtitle="Counted by the Sunday that ends the week. Money paid ahead is added when its Sunday comes. Tap a week to see who paid.">
            <ul className="divide-y divide-line">
              {rows.map((row) => (
                <li key={row.week}>
                  <Link
                    href={`/contributions?week=${row.week}`}
                    className="flex min-h-14 items-center justify-between gap-3 py-3 hover:text-gold-deep"
                  >
                    <span className="min-w-0">
                      <span className="block font-semibold">Sunday {formatDate(String(row.week))}</span>
                      <span className="text-sm text-muted">
                        {row.paid_count} paid · {row.unpaid_count} not paid
                        {Number(row.waived) > 0 ? ` · ${formatNaira(Number(row.waived))} waived` : ""}
                      </span>
                    </span>
                    <span className="flex shrink-0 items-center gap-2">
                      <span className="text-right">
                        <span className="block font-bold tabular-nums">{formatNaira(Number(row.paid))}</span>
                        {Number(row.owed) > 0 ? (
                          <Badge tone="bad">{formatNaira(Number(row.owed))} owed</Badge>
                        ) : Number(row.due) > 0 ? (
                          <Badge tone="good">All paid</Badge>
                        ) : (
                          <Badge tone="plain">Waived</Badge>
                        )}
                      </span>
                      <ChevronRight size={16} aria-hidden className="text-muted" />
                    </span>
                  </Link>
                </li>
              ))}
            </ul>
          </Card>
        )}
      </div>
    </>
  );
}

function Figure({ label, value }: { label: string; value: number }) {
  return (
    <div className="rounded-2xl border border-line bg-card p-4">
      <dt className="text-xs font-medium text-muted">{label}</dt>
      <dd className="mt-1 text-xl font-semibold tabular-nums">{formatNaira(value)}</dd>
    </div>
  );
}
