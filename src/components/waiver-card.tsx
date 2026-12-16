import Link from "next/link";
import { reverseWaiverAction } from "@/app/actions";
import { ActionForm, SubmitButton, TextareaField } from "@/components/form";
import { Badge, Card, Disclosure } from "@/components/ui";
import { formatDate, formatDateTime } from "@/lib/format";
import { formatNaira } from "@/lib/money";
import { formatPhone } from "@/lib/phone";
import { WAIVER_REASON_LABELS, type Waiver } from "@/services/waivers";

/** One waiver with its days. The operator is left out on their own history page. */
export function WaiverCard({ w, canReverse, showOperator = true }: { w: Waiver; canReverse: boolean; showOperator?: boolean }) {
  return (
    <Card>
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          {showOperator ? (
            <>
              <Link href={`/operators/${w.operatorId}/waivers`} className="font-bold leading-snug hover:text-gold-deep hover:underline">
                {w.operatorName}
              </Link>
              <div className="text-sm text-muted">
                <a href={`tel:${w.phone}`} className="hover:text-ink hover:underline">{formatPhone(w.phone)}</a>
                {" · "}
                {w.tricycle ? `${w.tricycle.code} (${w.tricycle.registration})` : "No tricycle now"}
              </div>
            </>
          ) : (
            <div className="font-bold leading-snug">{WAIVER_REASON_LABELS[w.reason]}</div>
          )}
        </div>
        <div className="shrink-0 text-right">
          <div className={`font-bold tabular-nums ${w.reversal ? "text-muted line-through" : ""}`}>{formatNaira(w.totalKobo)}</div>
          {w.reversal ? (
            <Badge tone="plain">Reversed</Badge>
          ) : showOperator ? (
            <Badge tone="gold">{WAIVER_REASON_LABELS[w.reason]}</Badge>
          ) : null}
        </div>
      </div>
      <ul className="mt-3 divide-y divide-line border-t border-line text-sm">
        {w.lines.map((line) => (
          <li key={line.date + (line.code ?? "")} className="flex justify-between gap-3 py-1.5">
            <span>
              {formatDate(line.date)}
              {line.code ? <span className="text-muted"> · {line.code}</span> : null}
            </span>
            <span className="tabular-nums">{formatNaira(line.amountKobo)}</span>
          </li>
        ))}
      </ul>
      <dl className="mt-2 space-y-1 text-sm">
        <div>
          <dt className="inline text-muted">Note: </dt>
          <dd className="inline">{w.note}</dd>
        </div>
        <div className="text-muted">
          By {w.waivedBy}, {formatDateTime(w.waivedAt)}
          {w.fineKobo > 0 ? ` · late fine of ${formatNaira(w.fineKobo)} waived too` : ""}
          {w.fleetDay ? ` · whole fleet, ${formatDate(w.fleetDay)}` : ""}
        </div>
        {w.reversal ? (
          <div className="text-muted">
            Reversed by {w.reversal.by}, {formatDateTime(w.reversal.at)}: {w.reversal.reason}
          </div>
        ) : null}
      </dl>
      {canReverse && !w.reversal ? (
        <div className="mt-3">
          <Disclosure label="Reverse this waiver">
            <ActionForm action={reverseWaiverAction.bind(null, w.id)}>
              <TextareaField
                name="reason"
                label="Reason"
                hint="The days become owed again. A late fine waived with it stays waived."
              />
              <SubmitButton tone="plain">Reverse waiver</SubmitButton>
            </ActionForm>
          </Disclosure>
        </div>
      ) : null}
    </Card>
  );
}

/** Newer and older pages of a list of waivers. `href` carries the filters. */
export function WaiverPages({ page, pages, href }: { page: number; pages: number; href: (page: number) => string }) {
  if (pages <= 1) return null;
  const link = "inline-flex min-h-11 items-center rounded-xl border border-line bg-card px-4 text-sm font-semibold hover:border-line-strong";
  return (
    <nav aria-label="Pages" className="flex items-center justify-between gap-2">
      {page > 1 ? <Link href={href(page - 1)} className={link}>Newer</Link> : <span />}
      <span className="text-sm text-muted">
        Page {page} of {pages}
      </span>
      {page < pages ? <Link href={href(page + 1)} className={link}>Older</Link> : <span />}
    </nav>
  );
}
