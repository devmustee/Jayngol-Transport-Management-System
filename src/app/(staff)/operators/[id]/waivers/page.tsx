import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { RangeChips } from "@/components/range-chips";
import { Card, Empty, LinkButton, PageHeader } from "@/components/ui";
import { WaiverCard, WaiverPages } from "@/components/waiver-card";
import { helpForPage } from "@/guide";
import { coverageDates } from "@/lib/cash-rhythm";
import { businessDate } from "@/lib/clock";
import { isUuid } from "@/lib/fields";
import { countText, queryValue } from "@/lib/format";
import { formatNaira } from "@/lib/money";
import { parseRange } from "@/lib/periods";
import { can } from "@/lib/permissions";
import { requirePage } from "@/lib/session";
import { getOperator } from "@/services/operators";
import { listWaivers, WAIVER_REASON_LABELS, waiverTotals } from "@/services/waivers";

export const metadata: Metadata = { title: "Waiver history" };

/** Everything ever waived for one operator, with what is still in force added up. */
export default async function OperatorWaiversPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<Record<string, unknown>>;
}) {
  const ctx = await requirePage("finance.view");
  const { id } = await params;
  const detail = isUuid(id) ? await getOperator(ctx, id) : null;
  if (!detail) notFound();
  const query = await searchParams;
  const today = businessDate(ctx.clock());
  const range = parseRange({ from: queryValue(query.from), to: queryValue(query.to) });
  const filter = { operatorId: id, range };
  const [totals, list] = await Promise.all([
    waiverTotals(ctx, filter),
    listWaivers(ctx, filter, Number(queryValue(query.page) ?? 1)),
  ]);
  const href = `/operators/${id}/waivers`;
  const report = `waiver_history?from=${range?.from ?? totals.firstOn ?? today}&to=${range?.to ?? today}&operator=${id}`;
  const current = detail.history.find((h) => h.assignment.returnedOn === null) ?? detail.history[0];

  return (
    <>
      <PageHeader
        title={current ? `${detail.operator.name} · ${current.codeNumber}` : detail.operator.name}
        help={helpForPage(ctx.actor.role, "/operators/[id]/waivers")?.id}
        subtitle="Waiver history"
        back={{ href: `/operators/${id}`, label: "Operator" }}
      />
      <RangeChips href={href} range={range} today={today} first={{ label: "All time", params: {} }} />
      <div className="space-y-4">
        <Card
          title={range ? `Waived ${coverageDates(range.from, range.to)}` : "Waived, all time"}
          subtitle="By the day the Manager waived it. Reversed waivers are not counted."
        >
          <p className="text-3xl font-bold tabular-nums">{formatNaira(totals.waivedKobo)}</p>
          <p className="mt-1 text-sm text-muted">
            {countText(totals.times, "waiver")} · {countText(totals.days, "day")}
            {totals.finesKobo > 0 ? ` · late fines of ${formatNaira(totals.finesKobo)} waived too` : ""}
          </p>
          {totals.byReason.length > 0 ? (
            <dl className="mt-3 divide-y divide-line border-t border-line text-sm">
              {totals.byReason.map((row) => (
                <div key={row.reason} className="flex justify-between gap-3 py-2">
                  <dt>
                    {WAIVER_REASON_LABELS[row.reason]} <span className="text-muted">· {countText(row.times, "waiver")}</span>
                  </dt>
                  <dd className="font-semibold tabular-nums">{formatNaira(row.waivedKobo)}</dd>
                </div>
              ))}
            </dl>
          ) : null}
          {list.total > 0 ? (
            <div className="mt-3 flex flex-wrap gap-2">
              <a
                href={`/api/reports/${report}`}
                className="inline-flex min-h-11 items-center rounded-lg border border-line bg-card px-4 font-semibold"
              >
                Download CSV
              </a>
              <LinkButton href={`/reports/${report}`} variant="secondary">
                Open report for PDF
              </LinkButton>
            </div>
          ) : null}
        </Card>
        {list.items.length === 0 ? (
          <Empty>{range ? "Nothing was waived in these dates." : "Nothing has been waived for this operator."}</Empty>
        ) : (
          <div className="space-y-3">
            {list.items.map((w) => (
              <WaiverCard key={w.id} w={w} canReverse={can(ctx.actor.role, "balance.waive")} showOperator={false} />
            ))}
            <WaiverPages
              page={list.page}
              pages={list.pages}
              href={(page) => `${href}?${range ? `from=${range.from}&to=${range.to}&` : ""}page=${page}`}
            />
          </div>
        )}
      </div>
    </>
  );
}
