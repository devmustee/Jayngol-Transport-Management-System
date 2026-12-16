import { randomUUID } from "node:crypto";
import { beforeAll, describe, expect, it } from "vitest";
import { and, eq, sql } from "drizzle-orm";
import { db } from "@/db";
import { bankMovements, cashMovements, operators, tricycles } from "@/db/schema";
import { ForbiddenError } from "@/lib/errors";
import { bankPosition, confirmBankDeposit } from "@/services/bank";
import { cashBook, expectedCash } from "@/services/cash-book";
import type { Ctx } from "@/services/context";
import { getDeposit, getMyDeposits, listDeposits, operatorDepositsFor, recordDeposit, reverseDeposit } from "@/services/deposits";
import { cashDay, closeCash, collectionsFor, getStatement } from "@/services/finance";
import { getMyNotices } from "@/services/notices";
import { recordPayment } from "@/services/payments";
import { settleDeposit } from "@/services/deposit-settlements";
import { issueTricycle, returnTricycle } from "@/services/assignments";
import { runReport } from "@/services/reports";
import { createTransfer } from "@/services/transfers";
import { makeOperator, makeTricycle, makeUser, nextReference } from "./helpers";

const wat = (date: string, time = "12:00") => new Date(`${date}T${time}:00+01:00`);
const on = (ctx: Ctx, date: string, time?: string): Ctx => ({ ...ctx, clock: () => wat(date, time) });

const DAY = "2036-05-12";

let manager: Ctx;
let assistant: Ctx;
beforeAll(async () => {
  manager = on((await makeUser("manager")).ctx, DAY);
  assistant = on((await makeUser("assistant_manager")).ctx, DAY);
});

const form = (operatorId: string, method: string, reference?: string, amount = "20,000") => ({
  operatorId,
  clientId: randomUUID(),
  amount,
  method,
  reference,
});
const movements = (table: typeof cashMovements | typeof bankMovements, id: string) =>
  db.select().from(table).where(eq(table.sourceId, id));
const operatorCtx = (operatorId: string): Ctx => ({
  actor: { userId: randomUUID(), name: "Operator", role: "operator", operatorId },
  clock: () => wat(DAY),
});

describe("recording a deposit", () => {
  it("puts cash with the person who received it", async () => {
    const collector = on((await makeUser("assistant_manager")).ctx, DAY);
    const operator = await makeOperator(manager);
    const { id } = await recordDeposit(collector, form(operator.id, "cash"));
    expect(await movements(cashMovements, id)).toMatchObject([
      { custodianId: collector.actor.userId, amountKobo: 2_000_000, businessDate: DAY, sourceType: "deposit" },
    ]);
    expect(await movements(bankMovements, id)).toEqual([]);
    expect(await expectedCash(db, collector.actor.userId, DAY)).toBe(2_000_000);
    const receipt = await getDeposit(manager, id);
    expect(receipt!.deposit.receiptNumber).toMatch(/^DEP-\d{6}$/);
    expect(receipt!.reference).toBeNull();
  });

  it.each(["pos", "transfer"])("puts %s money in the bank with its reference", async (method) => {
    const operator = await makeOperator(manager);
    const reference = nextReference();
    const { id } = await recordDeposit(assistant, form(operator.id, method, reference));
    expect(await movements(bankMovements, id)).toMatchObject([
      { account: "bank", amountKobo: 2_000_000, businessDate: DAY, sourceType: "deposit" },
    ]);
    expect(await movements(cashMovements, id)).toEqual([]);
    expect((await getDeposit(manager, id))!.reference).toBe(reference);
  });

  it("requires a reference for POS and transfer", async () => {
    const operator = await makeOperator(manager);
    await expect(recordDeposit(manager, form(operator.id, "pos"))).rejects.toMatchObject({
      fieldErrors: { reference: expect.anything() },
    });
  });

  it("saves one deposit when the same form is sent twice", async () => {
    const operator = await makeOperator(manager);
    const input = form(operator.id, "cash");
    const [first, second] = await Promise.all([recordDeposit(manager, input), recordDeposit(manager, input)]);
    expect(second.id).toBe(first.id);
    expect((await operatorDepositsFor(manager, operator.id)).items).toHaveLength(1);
    expect(await movements(cashMovements, first.id)).toHaveLength(1);
  });

  it("refuses an operator who is no longer active", async () => {
    const operator = await makeOperator(manager);
    await db.update(operators).set({ status: "left" }).where(eq(operators.id, operator.id));
    await expect(recordDeposit(manager, form(operator.id, "cash"))).rejects.toThrow(/active operator/);
  });
});

describe("bank references", () => {
  const usedError = { fieldErrors: { reference: expect.stringMatching(/already been used/) } };

  it("cannot be used on two deposits", async () => {
    const reference = nextReference();
    await recordDeposit(manager, form((await makeOperator(manager)).id, "pos", reference));
    await expect(recordDeposit(manager, form((await makeOperator(manager)).id, "transfer", reference))).rejects.toMatchObject(usedError);
  });

  it("cannot be shared between a payment and a deposit, in either order", async () => {
    const first = nextReference();
    await recordPayment(manager, form((await makeOperator(manager)).id, "transfer", first));
    await expect(recordDeposit(manager, form((await makeOperator(manager)).id, "transfer", first))).rejects.toMatchObject(usedError);

    const second = nextReference();
    await recordDeposit(manager, form((await makeOperator(manager)).id, "transfer", second));
    await expect(recordPayment(manager, form((await makeOperator(manager)).id, "transfer", second))).rejects.toMatchObject(usedError);
  });

  it("is freed by a reversal", async () => {
    const reference = nextReference();
    const operator = await makeOperator(manager);
    const { id } = await recordDeposit(manager, form(operator.id, "pos", reference));
    await reverseDeposit(manager, id, { reason: "Wrong operator" });
    await expect(recordDeposit(manager, form(operator.id, "pos", reference))).resolves.toBeTruthy();
  });

  it("goes on the bank check and only another person can confirm it", async () => {
    const operator = await makeOperator(manager);
    // The list shows the oldest first, so this date keeps it inside the first page.
    const { id } = await recordDeposit(on(manager, "2020-01-02"), form(operator.id, "transfer", nextReference()));
    const waiting = (await bankPosition(manager)).toConfirm.find((row) => row.id === id);
    expect(waiting).toMatchObject({ kind: "deposit", amount: 2_000_000 });
    await expect(confirmBankDeposit(manager, id)).rejects.toThrow(/different person/);
    await confirmBankDeposit(assistant, id);
    expect((await getDeposit(manager, id))!.confirmedAt).not.toBeNull();
    await expect(confirmBankDeposit(assistant, id)).rejects.toThrow(/already been confirmed/);
  });
});

describe("reversing a deposit", () => {
  it("keeps the receipt, takes the cash back out and removes it from what is held", async () => {
    const collector = on((await makeUser("assistant_manager")).ctx, DAY);
    const operator = await makeOperator(manager);
    const { id } = await recordDeposit(collector, form(operator.id, "cash"));
    await reverseDeposit(manager, id, { reason: "Entered twice" });

    expect(await expectedCash(db, collector.actor.userId, DAY)).toBe(0);
    const receipt = await getDeposit(manager, id);
    expect(receipt).toMatchObject({ reversalReason: "Entered twice" });
    expect(receipt!.deposit.amountKobo).toBe(2_000_000);
    expect((await operatorDepositsFor(manager, operator.id)).heldKobo).toBe(0);
    await expect(reverseDeposit(manager, id, { reason: "Again" })).rejects.toThrow(/already been reversed/);
  });

  it("takes bank money back out", async () => {
    const operator = await makeOperator(manager);
    const { id } = await recordDeposit(manager, form(operator.id, "pos", nextReference()));
    await reverseDeposit(manager, id, { reason: "Slip was void" });
    const rows = await db
      .select()
      .from(bankMovements)
      .where(and(eq(bankMovements.sourceId, id), eq(bankMovements.sourceType, "deposit_reversal")));
    expect(rows).toMatchObject([{ amountKobo: -2_000_000 }]);
  });

  it("cannot be edited or deleted in the database", async () => {
    const operator = await makeOperator(manager);
    const { id } = await recordDeposit(manager, form(operator.id, "cash"));
    await expect(db.execute(sql`UPDATE operator_deposits SET amount_kobo = 1 WHERE id = ${id}`)).rejects.toThrow();
    await expect(db.execute(sql`DELETE FROM operator_deposits WHERE id = ${id}`)).rejects.toThrow();
  });
});

describe("where deposits count", () => {
  it("balances the cash close with the cash received", async () => {
    const date = "2036-05-14";
    const collector = on((await makeUser("assistant_manager")).ctx, date);
    const operator = await makeOperator(manager);
    await recordDeposit(collector, form(operator.id, "cash"));
    const row = (await cashDay(on(manager, date), date)).find((person) => person.id === collector.actor.userId);
    expect(row).toMatchObject({ expectedKobo: 2_000_000 });
    await expect(
      closeCash(collector, { custodianId: collector.actor.userId, businessDate: date, counted: "20,000" }),
    ).resolves.toMatchObject({ countedKobo: 2_000_000, expectedKobo: 2_000_000 });
  });

  it("is named in the cash book", async () => {
    const date = "2036-05-15";
    const operator = await makeOperator(manager);
    const { id } = await recordDeposit(on(manager, date), form(operator.id, "cash"));
    const book = await cashBook(on(manager, date), { from: date, to: date });
    expect(book.rows.find((row) => row.deposit_id === id)).toMatchObject({
      source_type: "deposit",
      operator: expect.stringMatching(/\S/),
      receipt: expect.stringMatching(/^DEP-/),
    });
  });

  it("is not a collection and pays nothing the operator owes", async () => {
    const date = "2036-05-16";
    const before = await collectionsFor(on(manager, date), date);
    const operator = await makeOperator(manager);
    await recordDeposit(on(manager, date), form(operator.id, "cash"));
    await recordDeposit(on(manager, date), form(operator.id, "transfer", nextReference()));
    expect(await collectionsFor(on(manager, date), date)).toEqual(before);
    const statement = await getStatement(manager, operator.id);
    expect(statement.payments).toEqual([]);
    expect(statement.creditKobo).toBe(0);
  });

  it("totals only what is still held", async () => {
    const before = (await listDeposits(manager)).heldKobo;
    const operator = await makeOperator(manager);
    await recordDeposit(manager, form(operator.id, "cash", undefined, "5,000"));
    const { id } = await recordDeposit(manager, form(operator.id, "cash", undefined, "7,000"));
    await reverseDeposit(manager, id, { reason: "Mistake" });
    expect((await listDeposits(manager)).heldKobo).toBe(before + 500_000);
  });
});

describe("who can do what", () => {
  it("lets the office record, only the Manager reverse, and the owner watch", async () => {
    const owner = on((await makeUser("owner")).ctx, DAY);
    const supervisor = on((await makeUser("supervisor")).ctx, DAY);
    const operator = await makeOperator(manager);
    const input = () => form(operator.id, "cash");

    await expect(recordDeposit(owner, input())).rejects.toBeInstanceOf(ForbiddenError);
    await expect(recordDeposit(supervisor, input())).rejects.toBeInstanceOf(ForbiddenError);
    const { id } = await recordDeposit(assistant, input());
    await expect(reverseDeposit(assistant, id, { reason: "x" })).rejects.toBeInstanceOf(ForbiddenError);
    await expect(listDeposits(owner)).resolves.toBeTruthy();
    await expect(listDeposits(supervisor)).rejects.toBeInstanceOf(ForbiddenError);
    await expect(operatorDepositsFor(supervisor, operator.id)).rejects.toBeInstanceOf(ForbiddenError);
  });

  it("shows an operator only their own deposits", async () => {
    const mine = await makeOperator(manager);
    const other = await makeOperator(manager);
    await recordDeposit(manager, form(mine.id, "cash"));
    await recordDeposit(manager, form(other.id, "cash", undefined, "9,000"));
    const seen = await getMyDeposits(operatorCtx(mine.id));
    expect(seen.heldKobo).toBe(2_000_000);
    expect(seen.items.map((item) => item.operatorId)).toEqual([mine.id]);
    await expect(listDeposits(operatorCtx(mine.id))).rejects.toBeInstanceOf(ForbiddenError);
    await expect(recordDeposit(operatorCtx(mine.id), form(mine.id, "cash"))).rejects.toBeInstanceOf(ForbiddenError);
  });
});

describe("savings fixes", () => {
  it("will not reverse cash the collector no longer holds, unless another source is chosen", async () => {
    const date = "2036-07-08";
    const collector = on((await makeUser("assistant_manager")).ctx, date);
    const operator = await makeOperator(manager);
    const { id } = await recordDeposit(collector, form(operator.id, "cash", undefined, "5,000"));
    await createTransfer(collector, { from: collector.actor.userId, to: "owner", amount: "5,000" });
    const boss = on(manager, date);
    await expect(reverseDeposit(boss, id, { reason: "Wrong operator" })).rejects.toMatchObject({
      fieldErrors: { source: expect.stringMatching(/Only ₦0/) },
    });
    await reverseDeposit(boss, id, { reason: "Wrong operator", source: "owner" });
    expect(await expectedCash(db, collector.actor.userId, date)).toBe(0);
    const receipt = await getDeposit(boss, id);
    expect(receipt!.takenBackFrom).toBe("Owner");
  });

  it("tells the operator a saving was reversed", async () => {
    const operator = await makeOperator(manager);
    const { id } = await recordDeposit(manager, form(operator.id, "cash", undefined, "1,500"));
    await reverseDeposit(manager, id, { reason: "Entered twice", source: "" });
    const { items } = await getMyNotices(operatorCtx(operator.id));
    expect(items.some((item) => /was reversed: Entered twice/.test(item.body))).toBe(true);
  });

  it("shows on the receipt that a saving was given back", async () => {
    const date = "2036-07-31";
    const boss = on(manager, date);
    const operator = await makeOperator(manager);
    const { id } = await recordDeposit(boss, form(operator.id, "cash", undefined, "2,000"));
    await settleDeposit(boss, { operatorId: operator.id, clear: [], source: boss.actor.userId });
    const receipt = await getDeposit(boss, id);
    expect(receipt!.settledOn).toBe(date);
    expect(receipt!.settlementGivenBackKobo).toBe(200_000);
    await expect(reverseDeposit(boss, id, { reason: "x" })).rejects.toThrow(/given back/);
  });

  it("totals a day by method and keeps reversed savings apart", async () => {
    const date = "2036-08-04";
    const boss = on(manager, date);
    const operator = await makeOperator(manager);
    const cash = await recordDeposit(boss, form(operator.id, "cash", undefined, "3,000"));
    const pos = await recordDeposit(boss, form(operator.id, "pos", nextReference(), "4,000"));
    const gone = await recordDeposit(boss, form(operator.id, "cash", undefined, "1,000"));
    await reverseDeposit(boss, gone.id, { reason: "Mistake" });
    const other = await recordDeposit(on(manager, "2036-08-05"), form(operator.id, "cash", undefined, "9,000"));

    const day = await listDeposits(boss, date);
    const ids = day.items.map((row) => row.id);
    expect(ids).toEqual(expect.arrayContaining([cash.id, pos.id, gone.id]));
    expect(ids).not.toContain(other.id);
    expect(day.byMethod.pos).toBeGreaterThanOrEqual(400_000);
    expect(day.reversedKobo).toBeGreaterThanOrEqual(100_000);
    expect(day.takenKobo).toBeGreaterThanOrEqual(700_000);
  });
});

describe("filters and reports", () => {
  const DATE = "2036-09-10";
  const range = { from: "2036-09-01", to: "2036-09-30" };

  it("filters by dates, operator, code, method and state, and the reports agree", async () => {
    const boss = on(manager, DATE);
    const named = async (id: string) => (await db.query.operators.findFirst({ where: eq(operators.id, id) }))!;
    const operator = await named((await makeOperator(manager)).id);
    const other = await named((await makeOperator(manager)).id);
    const { id: tricycleId } = await makeTricycle(manager);
    const tricycle = (await db.query.tricycles.findFirst({ where: eq(tricycles.id, tricycleId) }))!;
    const issued = await issueTricycle(on(manager, "2036-09-01"), {
      tricycleId: tricycle.id, operatorId: operator.id, issuedOn: "2036-09-01",
    });
    const pos = await recordDeposit(boss, form(operator.id, "pos", nextReference(), "4,000"));
    const gone = await recordDeposit(boss, form(operator.id, "cash", undefined, "1,000"));
    await reverseDeposit(boss, gone.id, { reason: "Mistake" });
    const cash = await recordDeposit(on(manager, "2036-09-12"), form(operator.id, "cash", undefined, "3,000"));
    const theirs = await recordDeposit(boss, form(other.id, "cash", undefined, "9,000"));
    const ids = async (filter: Parameters<typeof listDeposits>[2], period: Parameters<typeof listDeposits>[1] = range) =>
      (await listDeposits(boss, period, filter)).items.map((row) => row.id);

    expect(new Set(await ids({}))).toEqual(new Set([pos.id, gone.id, cash.id, theirs.id]));
    // Spaces, commas and case in the code do not matter.
    const loose = tricycle.codeNumber.toLowerCase().replace(/[^a-z0-9]/g, " ");
    expect(new Set(await ids({ q: loose }))).toEqual(new Set([pos.id, gone.id, cash.id]));
    expect(await ids({ q: other.name })).toContain(theirs.id);
    expect(await ids({ q: "no such person" })).toEqual([]);
    expect(await ids({ method: "pos" })).toEqual([pos.id]);
    expect(await ids({ state: "reversed" })).toEqual([gone.id]);
    expect(new Set(await ids({ state: "held" }))).toEqual(new Set([pos.id, cash.id, theirs.id]));
    expect(await ids({}, "2036-09-12")).toEqual([cash.id]);
    expect(await ids({ q: tricycle.codeNumber }, null)).toHaveLength(3);

    const mine = await listDeposits(boss, range, { q: tricycle.codeNumber });
    expect(mine).toMatchObject({
      takenKobo: 700_000, takenCount: 2, reversedKobo: 100_000, reversedCount: 1, byMethod: { cash: 300_000, pos: 400_000 },
    });

    await settleDeposit(on(manager, "2036-09-30"), { operatorId: operator.id, clear: [], source: "bank" });
    expect(new Set(await ids({ state: "given_back" }))).toEqual(new Set([pos.id, cash.id]));

    const people = await runReport(boss, "savings_by_operator", range);
    const label = `${operator.name} · ${tricycle.codeNumber}`;
    expect(people.rows.find((row) => row.name === label)).toMatchObject({
      times: 2, saved: 700_000, cleared: 0, given_back: 700_000, damage: 0, held: 0,
    });
    // Never had a tricycle, so the name alone.
    expect(people.rows.find((row) => row.name === other.name)).toMatchObject({ saved: 900_000, held: 900_000 });
    const page = await listDeposits(boss, range);
    expect(people.totals.saved).toBe(page.takenKobo);
    expect(people.totals.held).toBe(page.heldKobo);

    const history = await runReport(boss, "savings_history", range);
    expect(history.totals).toEqual({ saved: page.takenKobo, reversed: page.reversedKobo });
    expect(history.rows).toHaveLength(page.takenCount + page.reversedCount);
    expect(history.rows.filter((row) => row.name === label).map((row) => row.status).sort()).toEqual([
      "Given back", "Given back", "Reversed",
    ]);

    // After a return the last code still shows on the reports.
    await returnTricycle(on(manager, "2036-10-01"), issued.id, { returnedOn: "2036-10-01", reason: "reassigned" });
    expect((await runReport(boss, "savings_by_operator", range)).rows.some((row) => row.name === label)).toBe(true);
  });
});
