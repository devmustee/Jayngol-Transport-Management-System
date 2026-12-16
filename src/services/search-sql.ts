import { sql, type SQL } from "drizzle-orm";

/** Letters and numbers only, in lower case, so "JMT 4055" finds "JMT,4055". */
export const squash = (text: string) => text.toLowerCase().replace(/[^a-z0-9]/g, "");

/** True where the column holds this squashed text, ignoring spaces, commas and case. */
export const columnHas = (column: SQL, squashed: string) =>
  sql`strpos(regexp_replace(lower(COALESCE(${column}, '')), '[^a-z0-9]', '', 'g'), ${squashed}) > 0`;

/** True where the phone matches a search made only of digits. 080… finds a phone stored as +23480…. */
export function phoneHas(column: SQL, q: string): SQL | undefined {
  const digits = q.replace(/\D/g, "").replace(/^0/, "");
  return digits.length >= 3 && /^[\d\s+()-]+$/.test(q) ? columnHas(column, digits) : undefined;
}
