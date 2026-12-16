import { randomUUID } from "node:crypto";
import { beforeAll, describe, expect, it } from "vitest";
import { eq, sql } from "drizzle-orm";
import { db } from "@/db";
import { balanceWaiverLines, balanceWaivers, charges, dismissals, operators, violations } from "@/db/schema";
import { addDays } from "@/lib/clock";
import { issueTricycle } from "@/services/assignments";
import { balanceTotals } from "@/services/balance-periods";
import type { Ctx } from "@/services/context";
import { processDay } from "@/services/daily-job";
import { openCharges, unallocatedPayments, unpaidDaysAsOf } from "@/services/ledger";
import { recordPayment } from "@/services/payments";
import { reportCsv, runReport } from "@/services/reports";
import { listWaivers, reverseWaiver, waiveBalances, waiveFleetDay, waiversByOperator, waiverTotals } from "@/services/waivers";
import { makeOperator, makeTricycle, makeUser, nextReference, noticesFor } from "./helpers";

/** Waivers run in 2062, away from every other test's dates. */
const at = (date: string, time = "10:00") => () => new Date(`${date}T${time}:00+01:00`);
const on = (ctx: Ctx, date: string, time?: string): Ctx => ({ ...ctx, clock: at(date, time) });

async function ownerNotices(entityId: string) {
  const [row] = (await db.execute(sql`
    SELECT COUNT(*)::int AS n FROM notifications WHERE kind = 'balance_waiver' AND entity_id = ${entityId}
  `)) as unknown as { n: number }[];
  return row!.n;
}

describe("balance waivers", () => {
  let manager: Ctx;
  let assistant: Ctx;
  let owner: Ctx;

  /**
   * An operator owing ₦10,000 for each given day (due the next day). No
   * tricycle is issued, so the night job in other test files has no extra
   * operator to charge.
   */
  async function owing(days: string[]) {
    const operator = await makeOperator(manager);
    const ids: string[] = [];
    for (const day of days) {
      const [row] = await db
        .insert(charges)
        .values({
          type: "daily_balance",
          operatorId: operator.id,
          amountKobo: 1_000_000,
          businessDate: day,
          dueOn: addDays(day, 1),
        })
        .returning({ id: charges.id });
      ids.push(row!.id);
    }
    return { operatorId: operator.id, ids };
  }

  beforeAll(async () => {
    manager = on((await makeUser("manager")).ctx, "2062-02-10");
    assistant = on((await makeUser("assistant_manager")).ctx, "2062-02-10");
    owner = on((await makeUser("owner")).ctx, "2062-02-10");
  });

  it("only lets the Manager waive", async () => {
    const op = await owing(["2062-02-01"]);
    const raw = { operatorId: op.operatorId, reason: "illness", note: "Ill", waiveFine: false, lines: [{ chargeId: op.ids[0]! }] };
    await expect(waiveBalances(assistant, raw)).rejects.toThrow();
    await expect(waiveBalances(owner, raw)).rejects.toThrow();
    expect((await openCharges(db, op.operatorId, "daily_balance")).length).toBe(1);
  });

  it("waives whole days, tells the operator and the Owner, and closes a sacking alert", async () => {
    const days = ["2062-02-01", "2062-02-02", "2062-02-03", "2062-02-04", "2062-02-05"];
    const op = await owing(days);
    await db.insert(dismissals).values({
      operatorId: op.operatorId, status: "flagged", unpaidDays: 5, flaggedOn: "2062-02-06", createdAt: new Date(),
    });
    const cashBefore = (await db.execute(sql`SELECT COUNT(*)::int AS n FROM cash_movements`)) as unknown as { n: number }[];

    const { id } = await waiveBalances(manager, {
      operatorId: op.operatorId, reason: "illness", note: "In hospital", waiveFine: false,
      lines: [{ chargeId: op.ids[0]! }, { chargeId: op.ids[1]! }],
    });

    const open = await openCharges(db, op.operatorId, "daily_balance");
    expect(open.map((c) => c.businessDate)).toEqual(days.slice(2));
    expect((await unpaidDaysAsOf(db, "2062-02-10")).get(op.operatorId)?.days).toBe(3);
    const [alert] = await db.select().from(dismissals).where(eq(dismissals.operatorId, op.operatorId));
    expect(alert!.status).toBe("resolved");

    const notice = await noticesFor(op.operatorId, "balance_waived");
    expect(notice[0]!.body).toContain("₦20,000");
    expect(await ownerNotices(id)).toBe(1);

    const cashAfter = (await db.execute(sql`SELECT COUNT(*)::int AS n FROM cash_movements`)) as unknown as { n: number }[];
    expect(cashAfter[0]!.n).toBe(cashBefore[0]!.n);
    const [audit] = (await db.execute(sql`
      SELECT reason FROM audit_log WHERE action = 'balance.waive' AND entity_id = ${id}
    `)) as unknown as { reason: string }[];
    expect(audit?.reason).toBe("In hospital");
  });

  it("waives part of a day, never more than is unpaid, and leaves paid money alone", async () => {
    const op = await owing(["2062-02-01"]);
    const paid = await recordPayment(on(assistant, "2062-02-03"), {
      operatorId: op.operatorId, clientId: randomUUID(), amount: "3,000", method: "transfer", reference: nextReference(),
    });
    const base = { operatorId: op.operatorId, reason: "breakdown", note: "Engine", waiveFine: false };

    await expect(
      waiveBalances(manager, { ...base, lines: [{ chargeId: op.ids[0]!, amount: "8,000" }] }),
    ).rejects.toMatchObject({ fieldErrors: { [`amount_${op.ids[0]}`]: expect.stringMatching(/Only ₦7,000/) } });

    await waiveBalances(manager, { ...base, lines: [{ chargeId: op.ids[0]!, amount: "4,000" }] });
    expect((await openCharges(db, op.operatorId, "daily_balance"))[0]!.outstandingKobo).toBe(300_000);

    await waiveBalances(manager, { ...base, lines: [{ chargeId: op.ids[0]! }] });
    expect(await openCharges(db, op.operatorId, "daily_balance")).toEqual([]);
    const [alloc] = (await db.execute(sql`
      SELECT SUM(amount_kobo)::float8 AS total FROM payment_allocations WHERE payment_id = ${paid.id}
    `)) as unknown as { total: number }[];
    expect(alloc!.total).toBe(300_000);
    expect(await unallocatedPayments(db, op.operatorId)).toEqual([]);

    // A day already waived cannot be waived again.
    await expect(waiveBalances(manager, { ...base, lines: [{ chargeId: op.ids[0]! }] })).rejects.toThrow(/already paid or waived/);
  });

  it("reverses a waiver, bringing back exactly what was waived", async () => {
    const op = await owing(["2062-02-01", "2062-02-02"]);
    const { id } = await waiveBalances(manager, {
      operatorId: op.operatorId, reason: "police", note: "Impounded", waiveFine: false,
      lines: [{ chargeId: op.ids[0]! }, { chargeId: op.ids[1]!, amount: "2,500" }],
    });
    expect((await openCharges(db, op.operatorId, "daily_balance")).reduce((s, c) => s + c.outstandingKobo, 0)).toBe(750_000);
    await expect(reverseWaiver(assistant, id, { reason: "No" })).rejects.toThrow();
    await reverseWaiver(manager, id, { reason: "Released the same day" });
    expect((await openCharges(db, op.operatorId, "daily_balance")).reduce((s, c) => s + c.outstandingKobo, 0)).toBe(2_000_000);
    await expect(reverseWaiver(manager, id, { reason: "Again" })).rejects.toThrow(/already been reversed/);
    expect((await listWaivers(manager, { id })).items[0]?.reversal?.reason).toBe("Released the same day");
  });

  it("reports due, waived, paid and owed that add up", async () => {
    const op = await owing(["2062-02-01", "2062-02-02", "2062-02-03"]);
    await recordPayment(on(assistant, "2062-02-04"), {
      operatorId: op.operatorId, clientId: randomUUID(), amount: "5,000", method: "transfer", reference: nextReference(),
    });
    await waiveBalances(manager, {
      operatorId: op.operatorId, reason: "other", note: "Agreed", waiveFine: false,
      lines: [{ chargeId: op.ids[1]! }, { chargeId: op.ids[2]!, amount: "1,000" }],
    });
    const totals = await balanceTotals(db, { from: "2062-02-01", to: "2062-02-03" }, op.operatorId);
    expect(totals.dueKobo + totals.waivedKobo).toBe(3_000_000);
    expect(totals.waivedKobo).toBe(1_100_000);
    expect(totals.paidKobo).toBe(500_000);
    expect(totals.owedKobo).toBe(totals.dueKobo - totals.paidKobo);
    expect(totals.owedKobo).toBe(1_400_000);
  });

  it("keeps a late day late for awards, but a waiver before the deadline lowers what was due", async () => {
    const op = await owing(["2062-02-01", "2062-02-02", "2062-02-03"]);
    // Before day 1's deadline (end of 2 Feb): whole day 1 and half of day 2.
    await waiveBalances(on(manager, "2062-02-02"), {
      operatorId: op.operatorId, reason: "illness", note: "Ill", waiveFine: false,
      lines: [{ chargeId: op.ids[0]! }, { chargeId: op.ids[1]!, amount: "5,000" }],
    });
    // Long after day 3's deadline.
    await waiveBalances(on(manager, "2062-02-20"), {
      operatorId: op.operatorId, reason: "illness", note: "Late paperwork", waiveFine: false,
      lines: [{ chargeId: op.ids[2]! }],
    });
    const rows = (await db.execute(sql`
      SELECT id, amount_kobo::float8 AS amount FROM award_balance_days WHERE operator_id = ${op.operatorId}
    `)) as unknown as { id: string; amount: number }[];
    const due = Object.fromEntries(rows.map((r) => [r.id, r.amount]));
    expect(due[op.ids[0]!]).toBeUndefined();
    expect(due[op.ids[1]!]).toBe(500_000);
    expect(due[op.ids[2]!]).toBe(1_000_000);
  });

  it("waives the late fine when ticked, and keeps it when not", async () => {
    const makeFined = async () => {
      const operator = await makeOperator(manager);
      const tricycle = await makeTricycle(manager);
      await issueTricycle(on(manager, "2062-04-01"), { tricycleId: tricycle.id, operatorId: operator.id, issuedOn: "2062-04-01" });
      return operator.id;
    };
    const ticked = await makeFined();
    const unticked = await makeFined();
    // The job raises 2 April's balance; on 4 April it is judged late and fined.
    for (const day of ["2062-04-02", "2062-04-03", "2062-04-04"]) await processDay(day, at(day, "00:05"));
    for (const operatorId of [ticked, unticked]) {
      expect((await openCharges(db, operatorId, "penalty")).length).toBe(1);
    }
    const waive = async (operatorId: string, waiveFine: boolean) => {
      const [day] = await openCharges(db, operatorId, "daily_balance");
      expect(day!.businessDate).toBe("2062-04-02");
      await waiveBalances(on(manager, "2062-04-04"), {
        operatorId, reason: "accident", note: "Crash", waiveFine, lines: [{ chargeId: day!.id }],
      });
    };
    await waive(ticked, true);
    await waive(unticked, false);
    expect(await openCharges(db, ticked, "penalty")).toEqual([]);
    const [fine] = await db.select().from(violations).where(eq(violations.operatorId, ticked));
    expect(fine!.status).toBe("waived");
    expect((await openCharges(db, unticked, "penalty")).length).toBe(1);
  });

  it("waives a past day for the whole fleet once", async () => {
    const day = "2062-05-04";
    const a = await owing([day]);
    const b = await owing([day, addDays(day, 1)]);
    const first = await waiveFleetDay(on(manager, "2062-05-06"), { businessDate: day, note: "Flood" });
    expect(first.operators).toBeGreaterThanOrEqual(2);
    expect(await openCharges(db, a.operatorId, "daily_balance")).toEqual([]);
    expect((await openCharges(db, b.operatorId, "daily_balance")).map((c) => c.businessDate)).toEqual([addDays(day, 1)]);
    const again = await waiveFleetDay(on(manager, "2062-05-06"), { businessDate: day, note: "Flood" });
    expect(again.operators).toBe(0);
    expect(await ownerNotices(day)).toBe(1);
    await expect(waiveFleetDay(on(manager, "2062-05-06"), { businessDate: "2062-05-09", note: "Future" })).rejects.toThrow();
  });

  it("lets nobody but staff see waivers", async () => {
    const me: Ctx = {
      actor: { userId: (await makeUser("supervisor")).user.id, name: "Op", role: "operator", operatorId: null },
      clock: at("2062-05-06"),
    };
    await expect(listWaivers(me)).rejects.toThrow();
    await expect(waiverTotals(me)).rejects.toThrow();
    await expect(waiversByOperator(me)).rejects.toThrow();
    await expect(runReport(me, "waiver_history", { from: "2062-01-01", to: "2062-12-31" })).rejects.toThrow();
  });

  it("never lets a waiver line point at something other than a daily balance", async () => {
    const op = await owing([]);
    const [fine] = await db
      .insert(charges)
      .values({ type: "penalty", operatorId: op.operatorId, amountKobo: 300_000, businessDate: "2062-02-01" })
      .returning({ id: charges.id });
    await expect(
      waiveBalances(manager, { operatorId: op.operatorId, reason: "other", note: "x", waiveFine: false, lines: [{ chargeId: fine!.id }] }),
    ).rejects.toThrow(/already paid or waived/);
  });

  describe("history and reports", () => {
    const JULY = { from: "2062-07-01", to: "2062-07-31" };
    const JULY_5 = { from: "2062-07-05", to: "2062-07-05" };

    it("adds up by operator, leaving out reversed waivers and counting a split day once", async () => {
      const a = await owing(["2062-06-01", "2062-06-02", "2062-06-03"]);
      const b = await owing(["2062-06-01"]);
      const base = { note: "Agreed", waiveFine: false };
      const ctx = on(manager, "2062-07-10");
      // One day in two parts, then another whole day.
      await waiveBalances(ctx, { ...base, operatorId: a.operatorId, reason: "illness", lines: [{ chargeId: a.ids[0]!, amount: "4,000" }] });
      await waiveBalances(ctx, { ...base, operatorId: a.operatorId, reason: "illness", lines: [{ chargeId: a.ids[0]! }] });
      await waiveBalances(on(manager, "2062-07-12"), { ...base, operatorId: a.operatorId, reason: "breakdown", lines: [{ chargeId: a.ids[1]! }] });
      const undone = await waiveBalances(ctx, { ...base, operatorId: a.operatorId, reason: "police", lines: [{ chargeId: a.ids[2]! }] });
      await reverseWaiver(ctx, undone.id, { reason: "Mistake" });
      const onlyUndone = await waiveBalances(ctx, { ...base, operatorId: b.operatorId, reason: "other", lines: [{ chargeId: b.ids[0]! }] });
      await reverseWaiver(ctx, onlyUndone.id, { reason: "Mistake" });

      const people = await waiversByOperator(ctx, { range: JULY });
      expect(people.find((row) => row.operatorId === a.operatorId)).toMatchObject({
        times: 3, days: 2, waivedKobo: 2_000_000, lastOn: "2062-07-12",
      });
      expect(people.some((row) => row.operatorId === b.operatorId)).toBe(false);

      const totals = await waiverTotals(ctx, { range: JULY, operatorId: a.operatorId });
      expect(totals).toMatchObject({ times: 3, days: 2, waivedKobo: 2_000_000, firstOn: "2062-07-10" });
      expect(totals.byReason.map((row) => [row.reason, row.waivedKobo]).sort()).toEqual([
        ["breakdown", 1_000_000],
        ["illness", 1_000_000],
      ]);

      // The history keeps the reversed one, and the report keeps it out of Waived.
      expect((await listWaivers(ctx, { range: JULY, operatorId: a.operatorId })).total).toBe(4);
      const mine = await runReport(ctx, "waiver_history", JULY, "day", a.operatorId);
      expect(mine.rows).toHaveLength(4);
      expect(mine.totals).toEqual({ waived: 2_000_000, reversed: 1_000_000, fine: 0 });
      expect(reportCsv(mine)).toContain("Breakdown");

      const everyone = await waiverTotals(ctx, { range: JULY });
      const report = await runReport(ctx, "waivers_by_operator", JULY);
      expect(report.totals).toEqual({
        times: everyone.times, days: everyone.days, waived: everyone.waivedKobo, fines: everyone.finesKobo,
      });
      expect((await runReport(ctx, "waiver_history", JULY)).totals.waived).toBe(everyone.waivedKobo);
      expect(people.reduce((sum, row) => sum + row.waivedKobo, 0)).toBe(everyone.waivedKobo);
    });

    it("puts a waiver made just after midnight in Lagos on the new day", async () => {
      const op = await owing(["2062-06-01"]);
      // 00:30 in Lagos is still the day before in UTC.
      await waiveBalances(on(manager, "2062-07-05", "00:30"), {
        operatorId: op.operatorId, reason: "illness", note: "Ill", waiveFine: false, lines: [{ chargeId: op.ids[0]! }],
      });
      const operatorId = op.operatorId;
      expect((await waiverTotals(manager, { operatorId, range: JULY_5 })).times).toBe(1);
      expect((await waiverTotals(manager, { operatorId, range: { from: "2062-07-04", to: "2062-07-04" } })).times).toBe(0);
      expect((await runReport(manager, "waiver_history", JULY_5, "day", operatorId)).rows[0]).toMatchObject({ waived_on: "2062-07-05" });
    });

    it("shows the late fine waived with a day, even after the waiver is reversed", async () => {
      const operator = await makeOperator(manager);
      const tricycle = await makeTricycle(manager);
      await issueTricycle(on(manager, "2062-08-01"), { tricycleId: tricycle.id, operatorId: operator.id, issuedOn: "2062-08-01" });
      for (const day of ["2062-08-02", "2062-08-03", "2062-08-04"]) await processDay(day, at(day, "00:05"));
      const [fine] = await openCharges(db, operator.id, "penalty");
      const [day] = await openCharges(db, operator.id, "daily_balance");
      const ctx = on(manager, "2062-08-04");
      const { id } = await waiveBalances(ctx, {
        operatorId: operator.id, reason: "accident", note: "Crash", waiveFine: true, lines: [{ chargeId: day!.id }],
      });
      expect((await listWaivers(ctx, { id })).items[0]!.fineKobo).toBe(fine!.amountKobo);
      expect((await waiverTotals(ctx, { operatorId: operator.id })).finesKobo).toBe(fine!.amountKobo);
      await reverseWaiver(ctx, id, { reason: "Mistake" });
      // The fine stays waived, so it is still counted.
      expect(await waiverTotals(ctx, { operatorId: operator.id })).toMatchObject({
        times: 0, waivedKobo: 0, finesKobo: fine!.amountKobo,
      });
    });

    it("searches by name, phone, reason, note and code, ignoring spaces and commas", async () => {
      const op = await owing(["2062-06-01"]);
      const tricycle = await makeTricycle(manager);
      await issueTricycle(on(manager, "2062-09-01"), { tricycleId: tricycle.id, operatorId: op.operatorId, issuedOn: "2062-09-01" });
      const { id } = await waiveBalances(on(manager, "2062-09-02"), {
        operatorId: op.operatorId, reason: "staff_mistake", note: "Zebra crossing 50%", waiveFine: false, lines: [{ chargeId: op.ids[0]! }],
      });
      const [person] = await db.select().from(operators).where(eq(operators.id, op.operatorId));
      const [held] = (await db.execute(sql`SELECT code_number AS code FROM tricycles WHERE id = ${tricycle.id}`)) as unknown as { code: string }[];
      const range = { from: "2062-09-01", to: "2062-09-30" };
      const found = async (q: string) => (await listWaivers(manager, { range, q })).items.map((w) => w.id);
      for (const q of [
        person!.name, `0${person!.phone.slice(4)}`, "staff mis", "ZEBRA", "50%", held!.code.toLowerCase().replace(/[^a-z0-9]/g, " "),
      ]) {
        expect(await found(q), q).toEqual([id]);
      }
      expect(await found("giraffe")).toEqual([]);
      expect((await waiversByOperator(manager, { range, reason: "illness" })).length).toBe(0);
      expect((await waiversByOperator(manager, { range, reason: "staff_mistake" })).length).toBe(1);
    });

    it("counts and reaches every waiver past 500", async () => {
      const { operatorId } = await owing([]);
      const dates = Array.from({ length: 520 }, (_, i) => addDays("2063-01-01", i));
      const days = await db
        .insert(charges)
        .values(dates.map((date) => ({ type: "daily_balance" as const, operatorId, amountKobo: 100, businessDate: date, dueOn: addDays(date, 1) })))
        .returning({ id: charges.id });
      const waivers = await db
        .insert(balanceWaivers)
        .values(days.map(() => ({
          operatorId, reason: "other", note: "Many", fineWaived: false, waivedBy: manager.actor.userId, waivedAt: at("2062-10-10")(),
        })))
        .returning({ id: balanceWaivers.id });
      await db.insert(balanceWaiverLines).values(waivers.map((w, i) => ({ waiverId: w.id, chargeId: days[i]!.id, amountKobo: 100 })));

      expect(await waiverTotals(manager, { operatorId })).toMatchObject({ times: 520, days: 520, waivedKobo: 52_000 });
      const first = await listWaivers(manager, { operatorId });
      expect(first).toMatchObject({ total: 520, page: 1 });
      const seen = new Set<string>();
      for (let page = 1; page <= first.pages; page += 1) {
        for (const w of (await listWaivers(manager, { operatorId }, page)).items) seen.add(w.id);
      }
      expect(seen.size).toBe(520);
      // A page past the end shows the last one.
      expect((await listWaivers(manager, { operatorId }, 999)).page).toBe(first.pages);
      expect((await listWaivers(manager, { operatorId }, Number.NaN)).page).toBe(1);
    });
  });
});
