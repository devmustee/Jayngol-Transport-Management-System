import { and, between, desc, eq, or, sql, type SQL } from "drizzle-orm";
import { z } from "zod";
import { db, type Executor } from "@/db";
import {
  depositSettlementItems,
  bankMovements,
  cashMovements,
  depositSettlements,
  operatorDepositReversals,
  operatorDeposits,
  operators,
  paymentReferences,
  users,
} from "@/db/schema";
import { businessDate } from "@/lib/clock";
import { asPgError, DomainError, fieldError, parseInput } from "@/lib/errors";
import { idField, positiveNairaField, requiredText } from "@/lib/fields";
import { formatDate } from "@/lib/format";
import { formatNaira } from "@/lib/money";
import type { DateRange } from "@/lib/periods";
import { auditFrom } from "./audit";
import { cashDate, moneySourceField, takeMoneyOut } from "./cash-book";
import { requirePermission, type Ctx } from "./context";
import { notifyOperators } from "./notices";
import { operatorCode } from "./operator-code";
import { bankReferenceField } from "./payments";

const depositSchema = z.object({
  operatorId: idField("operator"),
  clientId: z.uuid(),
  amount: positiveNairaField("Amount"),
  method: z.enum(["cash", "transfer", "pos"], "Choose how the money was paid"),
  reference: bankReferenceField,
});

/**
 * A deposit is held for the operator: it joins the cash or bank trail like any
 * other money, but it is not a payment, so it never counts as a collection or
 * settles a charge.
 */
export async function recordDeposit(ctx: Ctx, raw: unknown) {
  requirePermission(ctx, "payment.record");
  const input = parseInput(depositSchema, raw);
  if (input.method !== "cash" && !input.reference) {
    throw fieldError("reference", "Enter the bank or POS reference");
  }
  const now = ctx.clock();
  const today = businessDate(now);

  try {
    return await db.transaction(async (tx) => {
      const [operator] = await tx
        .select({ id: operators.id, status: operators.status })
        .from(operators)
        .where(eq(operators.id, input.operatorId))
        .for("update");
      if (!operator) throw new DomainError("Operator not found.");

      const [existing] = await tx
        .select({ id: operatorDeposits.id })
        .from(operatorDeposits)
        .where(eq(operatorDeposits.clientId, input.clientId));
      if (existing) return existing;

      if (operator.status !== "active") throw new DomainError("Only an active operator can make a deposit.");

      const seq = (await tx.execute(sql`SELECT nextval('deposit_receipt_seq')::int AS n`)) as unknown as { n: number }[];
      const receiptNumber = `DEP-${String(seq[0]!.n).padStart(6, "0")}`;
      const [deposit] = await tx
        .insert(operatorDeposits)
        .values({
          clientId: input.clientId,
          operatorId: operator.id,
          amountKobo: input.amount,
          method: input.method,
          receiptNumber,
          receivedBy: ctx.actor.userId,
          receivedAt: now,
          businessDate: today,
        })
        .returning({ id: operatorDeposits.id });

      if (input.method === "cash") {
        await tx.insert(cashMovements).values({
          custodianId: ctx.actor.userId,
          amountKobo: input.amount,
          businessDate: await cashDate(tx, ctx.actor.userId, today),
          sourceType: "deposit",
          sourceId: deposit!.id,
          at: now,
        });
      } else {
        await tx.insert(paymentReferences).values({ depositId: deposit!.id, reference: input.reference! });
        await tx.insert(bankMovements).values({
          amountKobo: input.amount,
          businessDate: today,
          sourceType: "deposit",
          sourceId: deposit!.id,
          at: now,
        });
      }

      await notifyOperators(tx, now, [
        {
          operatorId: operator.id,
          kind: "receipt",
          body: `Deposit of ${formatNaira(input.amount)} received on ${formatDate(today)}. Receipt ${receiptNumber}.`,
        },
      ]);
      await auditFrom(ctx, tx, {
        action: "deposit.record",
        entityType: "operator_deposit",
        entityId: deposit!.id,
        after: { operatorId: operator.id, amountKobo: input.amount, method: input.method, receiptNumber },
      });
      return { id: deposit!.id };
    });
  } catch (error) {
    if (asPgError(error)?.constraint_name === "one_live_reference") {
      throw fieldError("reference", "This reference has already been used on another payment or deposit");
    }
    // Two identical submissions raced: the winner's deposit is the answer.
    if (asPgError(error)?.constraint_name === "operator_deposits_client_id_unique") {
      const [winner] = await db
        .select({ id: operatorDeposits.id })
        .from(operatorDeposits)
        .where(eq(operatorDeposits.clientId, input.clientId));
      if (winner) return winner;
    }
    throw error;
  }
}

const reversalSchema = z.object({
  reason: requiredText("Reason", 500),
  /** Where cash taken back comes from. Empty means the person who received it. */
  source: z.preprocess((value) => (value === "" ? undefined : value), moneySourceField.optional()),
});

/**
 * The receipt stays on record. The money comes back out of the trail it went
 * into: for cash, out of the cash of whoever took it, or of the source chosen
 * when that cash has moved on. Nobody's cash can go below what they hold.
 */
export async function reverseDeposit(ctx: Ctx, rawId: unknown, raw: unknown) {
  requirePermission(ctx, "payment.reverse");
  const id = parseInput(idField("deposit"), rawId);
  const { reason, source } = parseInput(reversalSchema, raw);
  const now = ctx.clock();
  const today = businessDate(now);

  await db.transaction(async (tx) => {
    const [found] = await tx.select().from(operatorDeposits).where(eq(operatorDeposits.id, id));
    if (!found) throw new DomainError("Deposit not found.");
    await tx.select({ id: operators.id }).from(operators).where(eq(operators.id, found.operatorId)).for("update");

    const [already] = await tx
      .select({ id: operatorDepositReversals.depositId })
      .from(operatorDepositReversals)
      .where(eq(operatorDepositReversals.depositId, id));
    if (already) throw new DomainError("This deposit has already been reversed.");
    const [settled] = await tx
      .select({ id: depositSettlementItems.settlementId })
      .from(depositSettlementItems)
      .where(eq(depositSettlementItems.depositId, id));
    if (settled) throw new DomainError("This deposit has been given back. Undo the refund first.");

    await tx.insert(operatorDepositReversals).values({
      depositId: id,
      reversedBy: ctx.actor.userId,
      reason,
      reversedAt: now,
    });

    if (found.method === "cash") {
      const from = source ?? { custodianId: found.receivedBy, account: "bank" as const };
      await takeMoneyOut(
        tx,
        { ...from, amountKobo: found.amountKobo, sourceType: "deposit_reversal", sourceId: id, at: now },
        "source",
      );
    } else {
      await tx.update(paymentReferences).set({ releasedAt: now }).where(eq(paymentReferences.depositId, id));
      await tx.insert(bankMovements).values({
        amountKobo: -found.amountKobo,
        businessDate: today,
        sourceType: "deposit_reversal",
        sourceId: id,
        at: now,
      });
    }

    await notifyOperators(tx, now, [
      {
        operatorId: found.operatorId,
        kind: "receipt",
        body: `Saving ${found.receiptNumber} of ${formatNaira(found.amountKobo)} from ${formatDate(found.businessDate)} was reversed: ${reason}`,
      },
    ]);
    await auditFrom(ctx, tx, {
      action: "deposit.reverse",
      entityType: "operator_deposit",
      entityId: id,
      before: { amountKobo: found.amountKobo, receiptNumber: found.receiptNumber },
      after: source ? { takenFrom: source.custodianId ?? source.account } : undefined,
      reason,
    });
  });
}

const LIST_LIMIT = 200;

const depositRow = {
  id: operatorDeposits.id,
  receiptNumber: operatorDeposits.receiptNumber,
  amountKobo: operatorDeposits.amountKobo,
  method: operatorDeposits.method,
  businessDate: operatorDeposits.businessDate,
  receivedAt: operatorDeposits.receivedAt,
  operatorId: operatorDeposits.operatorId,
  operatorName: operators.name,
  operatorCode: operatorCode(sql`operators.id`),
  reversedAt: operatorDepositReversals.reversedAt,
  settlementId: depositSettlementItems.settlementId,
};

const depositRows = (exec: Executor) =>
  exec
    .select(depositRow)
    .from(operatorDeposits)
    .innerJoin(operators, eq(operators.id, operatorDeposits.operatorId))
    .leftJoin(operatorDepositReversals, eq(operatorDepositReversals.depositId, operatorDeposits.id))
    .leftJoin(depositSettlementItems, eq(depositSettlementItems.depositId, operatorDeposits.id))
    .$dynamic();

const heldTotal = (operatorId?: string) => sql`
  SELECT COALESCE(SUM(d.amount_kobo), 0)::float8 AS held FROM operator_deposits d
  WHERE NOT EXISTS (SELECT 1 FROM operator_deposit_reversals r WHERE r.deposit_id = d.id)
    AND NOT EXISTS (SELECT 1 FROM deposit_settlement_items i WHERE i.deposit_id = d.id)
    ${operatorId ? sql`AND d.operator_id = ${operatorId}` : sql``}
`;

async function heldKobo(exec: Executor, operatorId?: string) {
  const rows = (await exec.execute(heldTotal(operatorId))) as unknown as { held: number }[];
  return rows[0]?.held ?? 0;
}

async function depositsOf(exec: Executor, operatorId: string) {
  const [items, held] = await Promise.all([
    depositRows(exec)
      .where(eq(operatorDeposits.operatorId, operatorId))
      .orderBy(desc(operatorDeposits.receivedAt))
      .limit(LIST_LIMIT),
    heldKobo(exec, operatorId),
  ]);
  return { items, heldKobo: held };
}

export const SAVING_STATES = { held: "Held", given_back: "Given back", reversed: "Reversed" } as const;
export type SavingState = keyof typeof SAVING_STATES;

export type SavingFilter = {
  /** Operator name, phone, tricycle code or receipt number. */
  q?: string;
  method?: "cash" | "transfer" | "pos";
  state?: SavingState;
};

const reversed = sql`EXISTS (SELECT 1 FROM operator_deposit_reversals fr WHERE fr.deposit_id = operator_deposits.id)`;
const givenBack = sql`EXISTS (SELECT 1 FROM deposit_settlement_items fi WHERE fi.deposit_id = operator_deposits.id)`;
const STATE_SQL: Record<SavingState, SQL> = {
  held: sql`(NOT ${reversed} AND NOT ${givenBack})`,
  given_back: givenBack,
  reversed,
};

/** Spaces, commas and case are ignored, and 080… finds a phone stored as +23480…. */
function searchSql(q: string): SQL | undefined {
  const text = q.toLowerCase().replace(/[^a-z0-9]/g, "");
  if (!text) return undefined;
  const has = (column: SQL, value: string) =>
    sql`strpos(regexp_replace(lower(COALESCE(${column}, '')), '[^a-z0-9]', '', 'g'), ${value}) > 0`;
  const fields = [
    has(sql`operators.name`, text),
    has(operatorCode(sql`operators.id`), text),
    has(sql`operator_deposits.receipt_number`, text),
  ];
  const digits = q.replace(/\D/g, "").replace(/^0/, "");
  if (digits.length >= 3 && /^[\d\s+()-]+$/.test(q)) fields.push(has(sql`operators.phone`, digits));
  return or(...fields);
}

/**
 * The savings taken on one day or in a range (null for all time), newest
 * first, with totals by method and what was reversed. The totals are added up
 * in the database, so they cover every saving even when the list is cut short.
 * The total held is always across every operator and day.
 */
export async function listDeposits(
  ctx: Ctx,
  period: string | DateRange | null = businessDate(ctx.clock()),
  filter: SavingFilter = {},
) {
  requirePermission(ctx, "finance.view");
  const range = typeof period === "string" ? { from: period, to: period } : period;
  const where = and(
    range ? between(operatorDeposits.businessDate, range.from, range.to) : undefined,
    filter.method ? eq(operatorDeposits.method, filter.method) : undefined,
    filter.state ? STATE_SQL[filter.state] : undefined,
    filter.q ? searchSql(filter.q) : undefined,
  );
  const [items, sums, held] = await Promise.all([
    depositRows(db).where(where).orderBy(desc(operatorDeposits.receivedAt)).limit(LIST_LIMIT),
    db
      .select({
        method: operatorDeposits.method,
        reversed: sql<boolean>`${reversed}`.as("is_reversed"),
        count: sql<number>`COUNT(*)::int`,
        total: sql<number>`SUM(${operatorDeposits.amountKobo})::float8`,
      })
      .from(operatorDeposits)
      .innerJoin(operators, eq(operators.id, operatorDeposits.operatorId))
      .where(where)
      .groupBy(operatorDeposits.method, sql`is_reversed`),
    heldKobo(db),
  ]);
  const byMethod: Record<string, number> = { cash: 0, transfer: 0, pos: 0 };
  let takenKobo = 0;
  let takenCount = 0;
  let reversedKobo = 0;
  let reversedCount = 0;
  for (const row of sums) {
    if (row.reversed) {
      reversedKobo += row.total;
      reversedCount += row.count;
      continue;
    }
    takenKobo += row.total;
    takenCount += row.count;
    byMethod[row.method] = (byMethod[row.method] ?? 0) + row.total;
  }
  return {
    items,
    truncated: takenCount + reversedCount > LIST_LIMIT,
    heldKobo: held,
    takenKobo,
    takenCount,
    byMethod,
    reversedKobo,
    reversedCount,
  };
}

/** The day of the first saving, where an all-time report starts. */
export async function firstSavingDay(ctx: Ctx) {
  requirePermission(ctx, "finance.view");
  const [row] = await db.select({ day: sql<string | null>`MIN(${operatorDeposits.businessDate})::text` }).from(operatorDeposits);
  return row?.day ?? businessDate(ctx.clock());
}

export async function operatorDepositsFor(ctx: Ctx, operatorId: string) {
  requirePermission(ctx, "finance.view");
  return depositsOf(db, operatorId);
}

/** The operator's own deposits. The ID comes only from the login session. */
export async function getMyDeposits(ctx: Ctx) {
  requirePermission(ctx, "portal.viewOwn");
  if (!ctx.actor.operatorId) throw new DomainError("This login is not linked to an operator.");
  return depositsOf(db, ctx.actor.operatorId);
}

export async function getDeposit(ctx: Ctx, id: string) {
  requirePermission(ctx, "finance.view");
  const [row] = await db
    .select({
      deposit: operatorDeposits,
      operatorName: operators.name,
      receivedByName: users.name,
      reversalReason: operatorDepositReversals.reason,
      reversedAt: operatorDepositReversals.reversedAt,
      reference: paymentReferences.reference,
      confirmedAt: paymentReferences.confirmedAt,
      settledOn: depositSettlements.businessDate,
      settlementHeldKobo: depositSettlements.heldKobo,
      settlementClearedKobo: depositSettlements.clearedKobo,
      settlementGivenBackKobo: depositSettlements.givenBackKobo,
      settlementKeptKobo: depositSettlements.keptKobo,
    })
    .from(operatorDeposits)
    .innerJoin(operators, eq(operators.id, operatorDeposits.operatorId))
    .innerJoin(users, eq(users.id, operatorDeposits.receivedBy))
    .leftJoin(operatorDepositReversals, eq(operatorDepositReversals.depositId, operatorDeposits.id))
    .leftJoin(paymentReferences, eq(paymentReferences.depositId, operatorDeposits.id))
    .leftJoin(depositSettlementItems, eq(depositSettlementItems.depositId, operatorDeposits.id))
    .leftJoin(depositSettlements, eq(depositSettlements.id, depositSettlementItems.settlementId))
    .where(eq(operatorDeposits.id, id))
    .limit(1);
  if (!row) return null;

  // Where the cash of a reversed cash deposit was taken back from.
  let takenBackFrom: string | null = null;
  if (row.reversedAt && row.deposit.method === "cash") {
    const [cash] = await db
      .select({ name: users.name })
      .from(cashMovements)
      .innerJoin(users, eq(users.id, cashMovements.custodianId))
      .where(and(eq(cashMovements.sourceType, "deposit_reversal"), eq(cashMovements.sourceId, id)));
    const [bank] = cash
      ? []
      : await db
          .select({ account: bankMovements.account })
          .from(bankMovements)
          .where(and(eq(bankMovements.sourceType, "deposit_reversal"), eq(bankMovements.sourceId, id)));
    takenBackFrom = cash ? `Cash held by ${cash.name}` : bank ? (bank.account === "owner" ? "Owner" : "Bank") : null;
  }
  return { ...row, takenBackFrom };
}
