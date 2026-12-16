import { sql, type SQL } from "drizzle-orm";

/** The code of the tricycle an operator holds, or last held. Null for someone who never had one. */
export const operatorCode = (operatorId: SQL) => sql<string | null>`(
  SELECT ct.code_number FROM assignments ca JOIN tricycles ct ON ct.id = ca.tricycle_id
  WHERE ca.operator_id = ${operatorId}
  ORDER BY (ca.returned_on IS NULL) DESC, ca.issued_on DESC, ca.created_at DESC LIMIT 1)`;

/** "Musa Bello · JMT,4055", or the name alone, for a query with operators as `o`. */
export const operatorWithCode = sql`CONCAT_WS(' · ', o.name, ${operatorCode(sql`o.id`)})`;
