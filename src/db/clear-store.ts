/**
 * Deletes every store item with all its stock history. Nothing else is touched,
 * but work orders lose the parts that were issued to them, so their parts cost
 * and the stock usage report go to zero.
 *
 *   npx tsx --env-file=<env> src/db/clear-store.ts                    shows what would go, changes nothing
 *   npx tsx --env-file=<env> src/db/clear-store.ts --confirm <db>     does it, in one transaction
 *
 * It cannot be undone: a backup is the only way back.
 */
import { sql } from "drizzle-orm";
import { db, pgClient, type Tx } from "./index";
import { recordAudit } from "../services/audit";

/** Tests need their data. */
const REFUSED = ["jayngol_test"];

/** Every table that holds store records. Nothing else may point at them. */
const STORE_TABLES = ["stock_movements", "stock_balances", "stock_items"];

const rows = <T>(result: unknown) => result as T[];

async function counts(exec: Tx | typeof db) {
  const [row] = rows<{ items: number; movements: number; orders: number; value: string }>(
    await exec.execute(sql`
      SELECT
        (SELECT COUNT(*)::int FROM stock_items) AS items,
        (SELECT COUNT(*)::int FROM stock_movements) AS movements,
        (SELECT COUNT(DISTINCT work_order_id)::int FROM stock_movements WHERE work_order_id IS NOT NULL) AS orders,
        (SELECT COALESCE(SUM(value_kobo), 0)::text FROM stock_balances) AS value
    `),
  );
  return row!;
}

/** A table added later that points at the store would block or lose data, so stop. */
async function checkNothingElsePointsAtTheStore() {
  const others = rows<{ name: string }>(
    await db.execute(sql`
      SELECT DISTINCT c.conrelid::regclass::text AS name
      FROM pg_constraint c
      WHERE c.contype = 'f'
        AND c.confrelid::regclass::text IN ('stock_items', 'stock_movements', 'stock_balances')
    `),
  ).map((row) => row.name.replaceAll('"', ""));
  const unknown = others.filter((name) => !STORE_TABLES.includes(name));
  if (unknown.length > 0) throw new Error(`Other tables point at the store, so nothing was done: ${unknown.join(", ")}`);
}

async function clear(tx: Tx, before: Awaited<ReturnType<typeof counts>>) {
  // TRUNCATE skips the append-only row trigger on stock_movements; nothing else is guarded.
  await tx.execute(sql.raw(`TRUNCATE ${STORE_TABLES.map((t) => `"${t}"`).join(", ")}`));
  await recordAudit(tx, null, new Date(), {
    action: "system.store_clear",
    entityType: "system",
    entityId: "store",
    before: { items: before.items, movements: before.movements, valueKobo: Number(before.value) },
    after: { items: 0, movements: 0 },
    reason: "Every store item deleted at the owner's request",
  });
  const after = await counts(tx);
  if (after.items !== 0 || after.movements !== 0) throw new Error(`Rows left behind: ${JSON.stringify(after)}`);
}

async function main() {
  const args = process.argv.slice(2);
  const confirmAt = args.indexOf("--confirm");
  const confirmed = confirmAt >= 0 ? args[confirmAt + 1] : undefined;

  const [{ name } = { name: "" }] = rows<{ name: string }>(await db.execute(sql`SELECT current_database() AS name`));
  if (REFUSED.includes(name)) throw new Error(`Refusing to clear the store in ${name}.`);
  await checkNothingElsePointsAtTheStore();

  const before = await counts(db);
  console.log(`Database: ${name}\n`);
  console.log(`Store items to delete       ${before.items}`);
  console.log(`Stock history rows          ${before.movements}`);
  console.log(`Work orders losing parts    ${before.orders}`);

  if (confirmed === undefined) {
    console.log(`\nNothing was changed. To delete, run again with --confirm ${name}`);
    return;
  }
  if (confirmed !== name) throw new Error(`--confirm ${confirmed} does not match this database (${name}). Nothing was done.`);

  await db.transaction((tx) => clear(tx, before));
  console.log("\nDone. The store is empty.");
}

main()
  .catch((error) => {
    console.error(error instanceof Error ? error.message : error);
    process.exitCode = 1;
  })
  .finally(() => pgClient.end());
