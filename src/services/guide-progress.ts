import { sql } from "drizzle-orm";
import { db } from "@/db";
import { tourFor, toursFor, TOURS, updatesFor, UPDATES, type Update } from "@/guide";
import { businessDate } from "@/lib/clock";
import { DomainError } from "@/lib/errors";
import { isStaff, type Role } from "@/lib/permissions";
import { requirePermission, type Ctx } from "./context";

export type TourStatus = "done" | "skipped";

/** How an update is kept in guide_progress, beside the tours: `done` is read, `skipped` is put away from Home. */
const newsId = (updateId: string) => `news-${updateId}`;

/** Only someone whose login was there before an update sees it as new. */
const isNewsTo = (update: Update, createdAt: Date | string) => businessDate(new Date(createdAt)) < update.date;

/** `isNew` until read. `away` once put away from Home, which leaves it new on the What's new page. */
export type UpdateState = Update & { isNew: boolean; away: boolean };

/** This person's tours and updates, in one query because every page asks for it. */
export async function guideState(ctx: Ctx): Promise<{ progress: Record<string, TourStatus>; updates: UpdateState[] }> {
  if (!isStaff(ctx.actor.role)) return { progress: {}, updates: [] };
  const rows = (await db.execute(sql`
    SELECT u.created_at, g.tour_id, g.status
    FROM users u LEFT JOIN guide_progress g ON g.user_id = u.id
    WHERE u.id = ${ctx.actor.userId}
  `)) as unknown as { created_at: Date | string; tour_id: string | null; status: TourStatus | null }[];
  const progress: Record<string, TourStatus> = {};
  for (const row of rows) if (row.tour_id && row.status) progress[row.tour_id] = row.status;
  const createdAt = rows[0]?.created_at;
  const updates = updatesFor(ctx.actor.role).map((update) => {
    const status = progress[newsId(update.id)];
    return { ...update, isNew: createdAt !== undefined && isNewsTo(update, createdAt) && status !== "done", away: status === "skipped" };
  });
  return { progress, updates };
}

/** Marks updates as read, or puts them away from Home. One already read stays read. */
export async function saveUpdatesSeen(ctx: Ctx, updateIds: string[], status: TourStatus) {
  if (status !== "done" && status !== "skipped") throw new DomainError("Unknown update status.");
  const mine = new Set(isStaff(ctx.actor.role) ? updatesFor(ctx.actor.role).map((update) => update.id) : []);
  const ids = [...new Set(updateIds)];
  if (ids.some((id) => !mine.has(id))) throw new DomainError("That update is not one of yours.");
  if (ids.length === 0) return;
  const at = ctx.clock().toISOString();
  await db.execute(sql`
    INSERT INTO guide_progress (user_id, tour_id, status, updated_at)
    VALUES ${sql.join(
      ids.map((id) => sql`(${ctx.actor.userId}, ${newsId(id)}, ${status}, ${at}::timestamptz)`),
      sql`, `,
    )}
    ON CONFLICT (user_id, tour_id) DO UPDATE SET
      status = EXCLUDED.status,
      updated_at = EXCLUDED.updated_at
    WHERE guide_progress.status <> 'done'
  `);
}

/** Each tour this person has finished or skipped. */
export async function tourProgress(ctx: Ctx): Promise<Record<string, TourStatus>> {
  if (!isStaff(ctx.actor.role)) return {};
  const rows = (await db.execute(sql`
    SELECT tour_id, status FROM guide_progress WHERE user_id = ${ctx.actor.userId}
  `)) as unknown as { tour_id: string; status: TourStatus }[];
  return Object.fromEntries(rows.map((row) => [row.tour_id, row.status]));
}

/**
 * Remembers that this person finished or skipped a tour. Finishing it once
 * stands: skipping it on a later run does not undo that.
 */
export async function saveTourProgress(ctx: Ctx, tourId: string, status: TourStatus) {
  if (status !== "done" && status !== "skipped") throw new DomainError("Unknown tour status.");
  if (!isStaff(ctx.actor.role) || !tourFor(ctx.actor.role, tourId)) throw new DomainError("That tour is not one of yours.");
  await db.execute(sql`
    INSERT INTO guide_progress (user_id, tour_id, status, updated_at)
    VALUES (${ctx.actor.userId}, ${tourId}, ${status}, ${ctx.clock().toISOString()}::timestamptz)
    ON CONFLICT (user_id, tour_id) DO UPDATE SET
      status = CASE WHEN guide_progress.status = 'done' THEN 'done' ELSE EXCLUDED.status END,
      updated_at = EXCLUDED.updated_at
  `);
}

export type TourState = { status: TourStatus | "not_yet"; at: Date | null };

/**
 * For the Owner and Manager: each working member of staff, the tours their
 * role is offered, and whether they finished, skipped or have not taken each
 * one. Operators have no tours, so they are left out. Each update is counted
 * over the staff it was news to.
 */
export async function tourReport(ctx: Ctx) {
  requirePermission(ctx, "guide.progress");
  const rows = (await db.execute(sql`
    SELECT u.id, u.name, u.role, u.created_at, u.last_login_at, g.tour_id, g.status, g.updated_at
    FROM users u
    LEFT JOIN guide_progress g ON g.user_id = u.id
    WHERE u.status = 'active' AND u.role <> 'operator'
    ORDER BY u.name, u.id
  `)) as unknown as {
    id: string;
    name: string;
    role: Role;
    created_at: Date | string;
    last_login_at: Date | string | null;
    tour_id: string | null;
    status: TourStatus | null;
    updated_at: Date | string | null;
  }[];
  const asDate = (value: Date | string | null) => (value === null ? null : new Date(value));

  const people = new Map<string, { id: string; name: string; role: Role; createdAt: Date | string; lastLoginAt: Date | null; seen: Map<string, TourState> }>();
  for (const row of rows) {
    const person = people.get(row.id) ?? { id: row.id, name: row.name, role: row.role, createdAt: row.created_at, lastLoginAt: asDate(row.last_login_at), seen: new Map() };
    people.set(row.id, person);
    if (row.tour_id && row.status) person.seen.set(row.tour_id, { status: row.status, at: asDate(row.updated_at) });
  }

  const staff = [...people.values()].map((person) => ({
    id: person.id,
    name: person.name,
    role: person.role,
    lastLoginAt: person.lastLoginAt,
    tours: toursFor(person.role).map((tour) => ({
      id: tour.id,
      title: tour.title,
      ...(person.seen.get(tour.id) ?? { status: "not_yet" as const, at: null }),
    })),
  }));

  const tours = TOURS.map((tour) => {
    const offered = staff.flatMap((person) => person.tours.filter((one) => one.id === tour.id));
    return {
      id: tour.id,
      title: tour.title,
      offered: offered.length,
      done: offered.filter((one) => one.status === "done").length,
      skipped: offered.filter((one) => one.status === "skipped").length,
    };
  }).filter((tour) => tour.offered > 0);

  const updates = UPDATES.map((update) => {
    const told = [...people.values()].filter((person) => updatesFor(person.role).includes(update) && isNewsTo(update, person.createdAt));
    return {
      id: update.id,
      title: update.title,
      date: update.date,
      told: told.length,
      read: told.filter((person) => person.seen.get(newsId(update.id))?.status === "done").length,
    };
  }).filter((update) => update.told > 0);

  return { staff, tours, updates };
}
