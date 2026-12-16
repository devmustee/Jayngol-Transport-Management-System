import { z } from "zod";
import { businessDate, systemClock } from "@/lib/clock";
import { ForbiddenError } from "@/lib/errors";
import { isUuid } from "@/lib/fields";
import { getActor } from "@/lib/session";
import { isReportKey, parseGrouping, reportCsv, runReport } from "@/services/reports";

const dateOr = (value: string | null, fallback: string) => (z.iso.date().safeParse(value).success ? value! : fallback);

export async function GET(request: Request, { params }: { params: Promise<{ key: string }> }) {
  const actor = await getActor();
  if (!actor) return new Response(null, { status: 401 });
  const { key } = await params;
  if (!isReportKey(key)) return new Response(null, { status: 404 });
  const query = new URL(request.url).searchParams;
  const today = businessDate(systemClock());
  const [from, to] = [dateOr(query.get("from"), `${today.slice(0, 8)}01`), dateOr(query.get("to"), today)].sort() as [string, string];
  const operator = query.get("operator") ?? undefined;
  // A broken operator in the address must not download everyone's rows as if they were one person's.
  if (operator && !isUuid(operator)) return new Response(null, { status: 404 });
  try {
    const report = await runReport({ actor, clock: systemClock }, key, { from, to }, parseGrouping(query.get("group")), operator);
    const grouped = report.groupable ? `-by-${report.group}` : "";
    return new Response(reportCsv(report), {
      headers: {
        "Content-Type": "text/csv; charset=utf-8",
        "Content-Disposition": `attachment; filename="${key}${grouped}-${from}-to-${to}.csv"`,
        "Cache-Control": "private, no-store",
      },
    });
  } catch (error) {
    if (error instanceof ForbiddenError) return new Response(null, { status: 403 });
    throw error;
  }
}
