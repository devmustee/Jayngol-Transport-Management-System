import Link from "next/link";
import { NAMED_RANGES, namedRanges, whichNamedRange, type DateRange } from "@/lib/periods";

const INPUT = "mt-1 min-h-11 w-full rounded-lg border border-line bg-card px-3 text-base";
const CHIP = "inline-flex min-h-11 shrink-0 items-center rounded-full border px-4 text-sm font-semibold";
const ON = "border-ink bg-ink text-gold-light";
const OFF = "border-line bg-card text-ink hover:border-line-strong";

/** The address of `href` with these values, leaving out the empty ones. */
function withQuery(href: string, values: Record<string, string | undefined>) {
  const query = new URLSearchParams(Object.entries(values).filter((entry): entry is [string, string] => Boolean(entry[1])));
  const text = query.toString();
  return text ? `${href}?${text}` : href;
}

/**
 * All, the named periods, and dates chosen by hand, as links and a plain form
 * so they work without JavaScript. `keep` carries the other filters through.
 */
export function RangeChips({
  href,
  range,
  today,
  keep = {},
  first = { label: "All", params: {} },
}: {
  href: string;
  /** The days shown, or null when the first choice is shown. */
  range: DateRange | null;
  today: string;
  keep?: Record<string, string | undefined>;
  /** The first chip: everything, and the address that asks for it. */
  first?: { label: string; params: Record<string, string> };
}) {
  const ranges = namedRanges(today);
  const chosen = range ? whichNamedRange(range, today) : null;
  const custom = range !== null && chosen === null;
  return (
    <div className="mb-4 space-y-3">
      {/* Wraps rather than scrolls, so the chosen period is always in sight on a phone. */}
      <nav aria-label="Choose the days" data-tour="range" className="flex flex-wrap gap-2">
        <Link
          href={withQuery(href, { ...first.params, ...keep })}
          aria-current={range ? undefined : "page"}
          className={`${CHIP} ${range ? OFF : ON}`}
        >
          {first.label}
        </Link>
        {NAMED_RANGES.map(({ key, label }) => (
          <Link
            key={key}
            href={withQuery(href, { ...ranges[key], ...keep })}
            aria-current={chosen === key ? "page" : undefined}
            className={`${CHIP} ${chosen === key ? ON : OFF}`}
          >
            {label}
          </Link>
        ))}
      </nav>
      <details className="group rounded-xl border border-line bg-card px-4 py-1" open={custom}>
        <summary
          className={`flex min-h-11 cursor-pointer items-center text-sm font-semibold ${custom ? "text-gold-deep" : "text-ink"}`}
        >
          Choose dates
        </summary>
        <form action={href} className="grid grid-cols-2 items-end gap-3 pb-3 sm:grid-cols-3">
          {Object.entries(keep).map(([name, value]) =>
            value ? <input key={name} type="hidden" name={name} value={value} /> : null,
          )}
          <label className="min-w-0 text-sm font-medium">
            From
            <input type="date" name="from" required defaultValue={range?.from} max={today} className={INPUT} />
          </label>
          <label className="min-w-0 text-sm font-medium">
            To
            <input type="date" name="to" required defaultValue={range?.to ?? today} className={INPUT} />
          </label>
          <button className="col-span-2 min-h-11 rounded-lg bg-ink px-4 font-semibold text-gold-light sm:col-span-1">
            Show
          </button>
        </form>
      </details>
    </div>
  );
}
