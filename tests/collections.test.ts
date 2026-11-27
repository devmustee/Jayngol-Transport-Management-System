import { randomUUID } from "node:crypto";
import { beforeAll, describe, expect, it } from "vitest";
import { eq, sql } from "drizzle-orm";
import { db } from "@/db";
import { charges, tricycles } from "@/db/schema";
import { addDays } from "@/lib/clock";
import { koboToInput, previewPayment } from "@/lib/payment-preview";
import type { Ctx } from "@/services/context";
import { financeOverview, listArrears } from "@/services/finance";
import { openCharges } from "@/services/ledger";
import { activeLoanFor, getLoan, grantLoan, listLoans, loansToCollect, operatorsForLoan, operatorsOwingLoans } from "@/services/loans";
import { issueTricycle } from "@/services/assignments";
import { paymentContext, recordPayment } from "@/services/payments";
import { makeOperator, makeTricycle, makeUser, nextReference, TODAY } from "./helpers";

/** What each charge received from one payment, by charge id. */
async function allocationsOf(paymentId: string) {
  const rows = (await db.execute(sql`
    SELECT charge_id, amount_kobo::float8 AS amount FROM payment_allocations WHERE payment_id = ${paymentId}
  `)) as unknown as { charge_id: string; amount: number }[];
  return Object.fromEntries(rows.map((r) => [r.charge_id, r.amount]));
}

describe("payment preview for a day", () => {
  it("pays the day being paid for before older days", () => {
    const preview = previewPayment({
      amountKobo: 1_800_000,
      finesPartKobo: 0,
      loanPartKobo: 0,
      balances: [
        { businessDate: "2037-03-02", outstandingKobo: 1_200_000 },
        { businessDate: "2037-03-03", outstandingKobo: 1_200_000 },
      ],
      finesOwedKobo: 0,
      loanOwedKobo: 0,
      forDate: "2037-03-03",
    });
    expect(preview.days).toEqual([
      { businessDate: "2037-03-02", appliedKobo: 600_000, cleared: false },
      { businessDate: "2037-03-03", appliedKobo: 1_200_000, cleared: true },
    ]);
    expect(preview.creditKobo).toBe(0);
  });
});

describe("taking unpaid balances and loan repayments", () => {
  let manager: Ctx;

  /** An operator owing three ₦10,000 balances, a ₦3,000 fine and a ₦20,000 loan. */
  async function owingOperator(loanGivenOn?: string) {
    const operator = await makeOperator(manager);
    const ids = [];
    for (const day of ["2026-11-01", "2026-11-02", "2026-11-03"]) {
      const [row] = await db
        .insert(charges)
        .values({ type: "daily_balance", operatorId: operator.id, amountKobo: 1_000_000, businessDate: day })
        .returning({ id: charges.id });
      ids.push(row!.id);
    }
    const [fine] = await db
      .insert(charges)
      .values({ type: "penalty", operatorId: operator.id, amountKobo: 300_000, businessDate: "2026-11-02" })
      .returning({ id: charges.id });
    const lender = loanGivenOn ? { ...manager, clock: () => new Date(`${loanGivenOn}T09:00:00+01:00`) } : manager;
    await grantLoan(lender, { operatorId: operator.id, amount: "20,000", source: "owner" });
    const [loanCharge] = await db
      .select({ id: charges.id })
      .from(charges)
      .where(sql`${charges.operatorId} = ${operator.id} AND ${charges.type} = 'loan'`);
    return { operatorId: operator.id, balanceIds: ids, fineId: fine!.id, loanId: loanCharge!.id };
  }

  async function previewFor(operatorId: string, amountKobo: number, finesPartKobo: number, loanPartKobo: number) {
    const data = (await paymentContext(manager, operatorId))!;
    return previewPayment({
      amountKobo,
      finesPartKobo,
      loanPartKobo,
      balances: data.balances,
      finesOwedKobo: data.penaltiesOwedKobo,
      loanOwedKobo: data.loanOwedKobo,
    });
  }

  const pay = (operatorId: string, amount: string, extra: Record<string, unknown> = {}) =>
    recordPayment(manager, {
      operatorId,
      amount,
      method: "transfer",
      reference: nextReference(),
      clientId: randomUUID(),
      ...extra,
    });

  beforeAll(async () => {
    manager = (await makeUser("manager")).ctx;
  });

  it("previews exactly what the payment then clears", async () => {
    const o = await owingOperator();
    // ₦32,000: ₦3,000 to the fine, ₦5,000 to the loan, ₦24,000 to balances oldest first.
    const preview = await previewFor(o.operatorId, 3_200_000, 300_000, 500_000);
    expect(preview.problems).toEqual([]);
    expect(preview.days).toEqual([
      { businessDate: "2026-11-01", appliedKobo: 1_000_000, cleared: true },
      { businessDate: "2026-11-02", appliedKobo: 1_000_000, cleared: true },
      { businessDate: "2026-11-03", appliedKobo: 400_000, cleared: false },
    ]);
    expect(preview).toMatchObject({ creditKobo: 0, balanceLeftKobo: 600_000, loanLeftKobo: 1_500_000 });

    const payment = (await pay(o.operatorId, "32,000", { penaltyAmount: "3,000", loanAmount: "5,000" }))!;
    expect(await allocationsOf(payment.id)).toEqual({
      [o.balanceIds[0]!]: 1_000_000,
      [o.balanceIds[1]!]: 1_000_000,
      [o.balanceIds[2]!]: 400_000,
      [o.fineId]: 300_000,
      [o.loanId]: 500_000,
    });
    const left = await openCharges(db, o.operatorId, "daily_balance");
    expect(left.reduce((sum, c) => sum + c.outstandingKobo, 0)).toBe(preview.balanceLeftKobo);
  });

  it("shows money beyond every balance as credit, as the server keeps it", async () => {
    const o = await owingOperator();
    const preview = await previewFor(o.operatorId, 3_500_000, 0, 0);
    expect(preview).toMatchObject({ balancesKobo: 3_000_000, creditKobo: 500_000, balanceLeftKobo: 0 });
    const payment = (await pay(o.operatorId, "35,000"))!;
    const applied = Object.values(await allocationsOf(payment.id)).reduce((a, b) => a + b, 0);
    expect(3_500_000 - applied).toBe(preview.creditKobo);
  });

  it("puts a whole loan-mode payment on the loan and clears it", async () => {
    const o = await owingOperator();
    const preview = await previewFor(o.operatorId, 2_000_000, 0, 2_000_000);
    expect(preview).toMatchObject({ loanKobo: 2_000_000, loanLeftKobo: 0, balancesKobo: 0, creditKobo: 0 });
    await pay(o.operatorId, "20,000", { loanAmount: "20,000" });
    const loan = (await listLoans(manager)).cleared.find((row) => row.operatorId === o.operatorId);
    expect(loan?.status).toBe("cleared");
  });

  it("warns about the same mistakes the server refuses", async () => {
    const o = await owingOperator();
    const preview = await previewFor(o.operatorId, 1_000_000, 500_000, 2_500_000);
    expect(preview.problems).toEqual([
      "The fines part is more than the fines owed.",
      "The loan part is more than the loan owed.",
      "Fines and loan together are more than the amount received.",
    ]);
    await expect(pay(o.operatorId, "10,000", { loanAmount: "25,000" })).rejects.toThrow();
  });

  it("lists the loan quiet for longest first, with what is left", async () => {
    const quiet = await owingOperator("2026-10-20");
    const recent = await owingOperator();
    await pay(recent.operatorId, "5,000", { loanAmount: "5,000" });
    const { active, outstandingKobo, canCollect } = await listLoans(manager);
    expect(canCollect).toBe(true);
    const mine = active.filter((row) => [quiet.operatorId, recent.operatorId].includes(row.operatorId));
    expect(mine.map((row) => row.operatorId)).toEqual([quiet.operatorId, recent.operatorId]);
    expect(mine[0]).toMatchObject({ lastRepaidOn: null, quietDays: 21 });
    const recentRow = mine.find((row) => row.operatorId === recent.operatorId)!;
    expect(recentRow).toMatchObject({ owedKobo: 1_500_000, lastRepaidOn: TODAY, quietDays: 0 });
    expect(outstandingKobo).toBe(active.reduce((sum, row) => sum + row.owedKobo, 0));
    expect((await loansToCollect()).loansOwedKobo).toBe(outstandingKobo);
  });

  it("counts only the unpaid days inside a chosen week", async () => {
    const o = await makeOperator(manager);
    await db.insert(charges).values([
      { type: "daily_balance", operatorId: o.id, amountKobo: 1_000_000, businessDate: "2033-01-04" },
      { type: "daily_balance", operatorId: o.id, amountKobo: 1_000_000, businessDate: "2033-01-05" },
      { type: "daily_balance", operatorId: o.id, amountKobo: 1_000_000, businessDate: "2033-01-12" },
    ]);
    const week = await listArrears(manager, { from: "2033-01-03", to: "2033-01-09" });
    expect(week.find((row) => row.id === o.id)).toMatchObject({ days: 2, owed: 2_000_000, oldest: "2033-01-04", newest: "2033-01-05" });
    const nextWeek = await listArrears(manager, { from: "2033-01-10", to: "2033-01-16" });
    expect(nextWeek.find((row) => row.id === o.id)).toMatchObject({ days: 1, owed: 1_000_000 });
    expect((await listArrears(manager, { from: "2033-01-17", to: "2033-01-23" })).find((row) => row.id === o.id)).toBeUndefined();
  });

  it("counts everyone's older debts before today, so Home adds up with the week and month", async () => {
    const o = await owingOperator();
    await db.execute(sql`UPDATE operators SET status = 'left' WHERE id = ${o.operatorId}`);
    const money = await financeOverview(manager);
    const today = money.today;
    const yesterday = addDays(today, -1);
    const [before, all] = await Promise.all([
      listArrears(manager, { from: "2000-01-01", to: yesterday }),
      listArrears(manager),
    ]);
    expect(money.overdueOperators).toBe(before.length);
    expect(money.overdueOwedKobo).toBe(before.reduce((sum, row) => sum + row.owed, 0));
    expect(before.find((row) => row.id === o.operatorId)?.status).toBe("left");
    expect(money.owedTotalKobo).toBe(all.reduce((sum, row) => sum + row.owed, 0));
    expect(money.yesterday).toBe(yesterday);

    // Today's unpaid balance is today's Remaining, never an older debt.
    const fresh = await makeOperator(manager);
    await db.insert(charges).values({ type: "daily_balance", operatorId: fresh.id, amountKobo: 700_000, businessDate: today });
    const after = await financeOverview(manager);
    expect(after.overdueOwedKobo).toBe(money.overdueOwedKobo);
    expect(after.owedTotalKobo).toBe(money.owedTotalKobo + 700_000);
  });

  it("writes amounts the way staff type them", () => {
    expect(koboToInput(1_500_000)).toBe("15000");
    expect(koboToInput(1_500_050)).toBe("15000.50");
    expect(koboToInput(5)).toBe("0.05");
  });
});


describe("giving a loan to the right operator and taking it back", () => {
  let manager: Ctx;
  beforeAll(async () => {
    manager = (await makeUser("manager")).ctx;
  });

  async function riding() {
    const { id } = await makeTricycle(manager);
    const operator = await makeOperator(manager);
    await issueTricycle(manager, { tricycleId: id, operatorId: operator.id, issuedOn: TODAY });
    const [tricycle] = await db
      .select({ codeNumber: tricycles.codeNumber, registrationNumber: tricycles.registrationNumber })
      .from(tricycles)
      .where(eq(tricycles.id, id));
    return { operator, tricycle: tricycle! };
  }

  it("lists each operator free to borrow with the tricycle and plate they hold", async () => {
    const { operator, tricycle } = await riding();
    const walking = await makeOperator(manager);
    const { choices } = await operatorsForLoan(manager);
    expect(choices.find((c) => c.id === operator.id)).toMatchObject({
      tricycleCode: tricycle.codeNumber,
      registration: tricycle.registrationNumber,
    });
    expect(choices.find((c) => c.id === walking.id)).toMatchObject({ tricycleCode: null, registration: null });
  });

  it("leaves out and counts operators who still owe on a loan", async () => {
    const { operator } = await riding();
    const before = await operatorsForLoan(manager);
    await grantLoan(manager, { operatorId: operator.id, amount: "10,000", source: "owner" });
    const after = await operatorsForLoan(manager);
    expect(after.choices.some((c) => c.id === operator.id)).toBe(false);
    expect(after.owingCount).toBe(before.owingCount + 1);
  });

  it("shows the loan with the tricycle, lists who owes, and clears when paid back", async () => {
    const { operator, tricycle } = await riding();
    const loan = (await grantLoan(manager, { operatorId: operator.id, amount: "15,000", source: "owner" }))!;
    expect((await getLoan(manager, loan.id))!.loan).toMatchObject({ tricycleCode: tricycle.codeNumber, registration: tricycle.registrationNumber });
    expect((await operatorsOwingLoans(manager)).find((o) => o.operatorId === operator.id)).toMatchObject({
      owedKobo: 1_500_000,
      tricycleCode: tricycle.codeNumber,
    });
    expect(await activeLoanFor(manager, operator.id)).toMatchObject({ id: loan.id, owedKobo: 1_500_000, repaidKobo: 0 });

    const repay = (amount: string) =>
      recordPayment(manager, {
        operatorId: operator.id,
        amount,
        loanAmount: amount,
        method: "transfer",
        reference: nextReference(),
        clientId: randomUUID(),
      });
    await repay("5,000");
    expect(await activeLoanFor(manager, operator.id)).toMatchObject({ owedKobo: 1_000_000, repaidKobo: 500_000 });
    expect((await operatorsOwingLoans(manager)).find((o) => o.operatorId === operator.id)?.owedKobo).toBe(1_000_000);

    await repay("10,000");
    expect(await activeLoanFor(manager, operator.id)).toBeNull();
    expect((await operatorsOwingLoans(manager)).some((o) => o.operatorId === operator.id)).toBe(false);
    expect((await getLoan(manager, loan.id))!.loan.status).toBe("cleared");
  });
});
