import type { Metadata } from "next";
import Link from "next/link";
import { Footprints } from "lucide-react";
import { Card, Empty, PageHeader } from "@/components/ui";
import { MarkUpdatesRead, NewBadge } from "@/components/updates-read";
import { topicFor } from "@/guide";
import { formatDate } from "@/lib/format";
import { requireStaffCtx } from "@/lib/session";
import { guideState } from "@/services/guide-progress";

export const metadata: Metadata = { title: "What's new" };

const LINK = "inline-flex min-h-11 items-center gap-2 rounded-xl px-4 text-sm font-semibold";

/** Changes to the app that matter to this person's work, newest first. */
export default async function WhatsNewPage() {
  const ctx = await requireStaffCtx();
  const { updates } = await guideState(ctx);
  const dates = [...new Set(updates.map((update) => update.date))];

  return (
    <>
      <PageHeader title="What's new" subtitle="Changes to the app that matter to your work" />
      <MarkUpdatesRead ids={updates.filter((update) => update.isNew).map((update) => update.id)} />
      {updates.length === 0 ? (
        <Empty>Nothing new for your work yet.</Empty>
      ) : (
        <div className="space-y-4">
          {dates.map((date) => (
            <Card key={date} title={formatDate(date)}>
              <ul className="divide-y divide-line">
                {updates
                  .filter((update) => update.date === date)
                  .map((update) => {
                    const topic = update.topic ? topicFor(ctx.actor.role, update.topic) : null;
                    return (
                      <li key={update.id} className="py-4 first:pt-0 last:pb-0">
                        <div className="flex items-start justify-between gap-3">
                          <h3 className="min-w-0 font-semibold text-ink">{update.title}</h3>
                          <NewBadge isNew={update.isNew} />
                        </div>
                        <p className="mt-1 text-sm leading-relaxed text-muted">{update.body}</p>
                        <div className="mt-3 flex flex-wrap items-center gap-2">
                          {update.tour ? (
                            <Link href={`${update.page}?tour=${update.tour}`} className={`${LINK} bg-ink text-gold-light`}>
                              <Footprints size={16} aria-hidden /> Show me
                              <span className="sr-only">: {update.title}</span>
                            </Link>
                          ) : null}
                          <Link href={update.page} className={`${LINK} border border-line text-ink hover:border-line-strong`}>
                            Open the page
                            <span className="sr-only">: {update.title}</span>
                          </Link>
                          {topic ? (
                            <Link href={`/guide/${topic.id}`} className={`${LINK} text-gold-deep hover:bg-gold-wash`}>
                              Read the Guide
                              <span className="sr-only">: {topic.title}</span>
                            </Link>
                          ) : null}
                        </div>
                      </li>
                    );
                  })}
              </ul>
            </Card>
          ))}
        </div>
      )}
    </>
  );
}
