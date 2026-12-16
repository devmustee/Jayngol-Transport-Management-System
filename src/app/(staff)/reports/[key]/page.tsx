import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { PrintButton } from "@/components/print-button";
import { Empty, PageHeader } from "@/components/ui";
import { businessDate } from "@/lib/clock";
import { isUuid } from "@/lib/fields";
import { formatDate, queryValue } from "@/lib/format";
import { readHistoryFilter } from "@/lib/history-filter";
import { formatNaira } from "@/lib/money";
import { requirePage } from "@/lib/session";
import { helpForPage } from "@/guide";
import { getOperator } from "@/services/operators";
import Link from "next/link";
import { defaultFrom, GROUPING_LABELS, GROUPING_TABS, GROUPINGS, isReportKey, parseGrouping, runReport, type Column } from "@/services/reports";

export const metadata: Metadata = { title: "Report" };

const INPUT = "mt-1 min-h-11 w-full rounded-lg border border-line bg-card px-3 text-base";

function money(kobo: number) {
  return `${kobo < 0 ? "-" : ""}${formatNaira(Math.abs(kobo))}`;
}

function show(column: Column, value: string | number | undefined) {
  if (value === undefined || value === null || value === "") return "—";
  if (column.kind === "naira") return money(Number(value));
  if (column.kind === "date") return formatDate(String(value));
  if (column.kind === "number") return Number(value).toLocaleString("en-NG");
  return column.labels?.[String(value)] ?? String(value);
}

const alignment = (column: Column) => (column.kind === "naira" || column.kind === "number" ? "text-right tabular-nums" : "text-left");

export default async function ReportPage({
  params,
  searchParams,
}: {
  params: Promise<{ key: string }>;
  searchParams: Promise<Record<string, unknown>>;
}) {
  const ctx = await requirePage("finance.view");
  const { key } = await params;
  if (!isReportKey(key)) notFound();
  const query = await searchParams;
  const filter = readHistoryFilter(query);
  const today = businessDate(ctx.clock());
  const requested = parseGrouping(queryValue(query.group));
  const [from, to] = [filter.from ?? defaultFrom(today, requested), filter.to ?? today].sort() as [string, string];
  const operatorId = queryValue(query.operator);
  const person = operatorId ? (isUuid(operatorId) ? await getOperator(ctx, operatorId) : null) : undefined;
  if (person === null) notFound();
  const report = await runReport(ctx, key, { from, to }, requested, operatorId);
  const forOperator = report.perOperator && person ? person.operator : null;
  const csvHref = `/api/reports/${key}?from=${from}&to=${to}${report.groupable ? `&group=${report.group}` : ""}${forOperator ? `&operator=${forOperator.id}` : ""}`;

  return (
    <>
      <PageHeader
        title={report.title}
        help={helpForPage(ctx.actor.role, "/reports/[key]")?.id}
        subtitle={(forOperator ? `${forOperator.name} · ` : "") + (report.ranged ? `${formatDate(from)} to ${formatDate(to)}` : `As of ${formatDate(today)}`)}
        back={forOperator ? { href: `/operators/${forOperator.id}/waivers`, label: "Waivers" } : { href: "/reports", label: "Reports" }}
      />
      <div className="mb-4 space-y-3 print:hidden">
        {report.groupable ? (
          <nav aria-label="Group by" className="flex flex-wrap gap-2">
            {GROUPINGS.map((group) => (
              <Link
                key={group}
                href={`/reports/${key}?group=${group}`}
                aria-current={report.group === group ? "page" : undefined}
                className={`inline-flex min-h-11 items-center rounded-full border px-4 text-sm font-semibold ${
                  report.group === group ? "border-ink bg-ink text-gold-light" : "border-line bg-card text-ink hover:border-line-strong"
                }`}
              >
                {GROUPING_TABS[group]}
              </Link>
            ))}
          </nav>
        ) : null}
        {report.ranged ? (
          <form className={`grid grid-cols-2 items-end gap-3 ${report.groupable ? "sm:grid-cols-4" : "sm:grid-cols-3"}`}>
            {forOperator ? <input type="hidden" name="operator" value={forOperator.id} /> : null}
            <label className="min-w-0 font-medium">
              From
              <input type="date" name="from" defaultValue={from} className={INPUT} />
            </label>
            <label className="min-w-0 font-medium">
              To
              <input type="date" name="to" defaultValue={to} className={INPUT} />
            </label>
            {report.groupable ? (
              <label className="col-span-2 min-w-0 font-medium sm:col-span-1">
                Group by
                <select name="group" defaultValue={report.group} className={INPUT}>
                  {GROUPINGS.map((group) => (
                    <option key={group} value={group}>
                      {GROUPING_LABELS[group]}
                    </option>
                  ))}
                </select>
              </label>
            ) : null}
            <button className="col-span-2 min-h-11 rounded-lg bg-ink px-4 font-semibold text-gold-light sm:col-span-1">Show</button>
          </form>
        ) : null}
        <div className="flex flex-wrap gap-2">
          <a href={csvHref} className="inline-flex min-h-11 items-center rounded-lg border border-line bg-card px-4 font-semibold">
            Download CSV
          </a>
          <PrintButton />
        </div>
      </div>
      {report.rows.length === 0 ? (
        <Empty>Nothing to show for these dates.</Empty>
      ) : (
        <div className="overflow-x-auto rounded-xl border border-line bg-card print:overflow-visible print:border-0">
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b border-line">
                {report.columns.map((column) => (
                  <th key={column.key} scope="col" className={`px-3 py-2 font-semibold whitespace-nowrap ${alignment(column)}`}>{column.label}</th>
                ))}
              </tr>
            </thead>
            <tbody className="divide-y divide-line">
              {report.rows.map((row, index) => (
                <tr key={index}>
                  {report.columns.map((column) => (
                    <td key={column.key} className={`px-3 py-2 whitespace-nowrap ${alignment(column)}`}>{show(column, row[column.key])}</td>
                  ))}
                </tr>
              ))}
            </tbody>
            {Object.keys(report.totals).length > 0 ? (
              <tfoot>
                <tr className="border-t-2 border-line font-bold">
                  {report.columns.map((column, index) => (
                    <td key={column.key} className={`px-3 py-2 whitespace-nowrap ${alignment(column)}`}>
                      {column.total ? show(column, report.totals[column.key]) : index === 0 ? "Total" : ""}
                    </td>
                  ))}
                </tr>
              </tfoot>
            ) : null}
          </table>
        </div>
      )}
    </>
  );
}
