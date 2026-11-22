/**
 * The units the store counts in. A fixed list, so an item can never be
 * counted in "500s": the unit says what one of it is, and whether part of one
 * makes sense (1.5 litres, but never 1.5 tyres). The database checks the list
 * too (drizzle/0041).
 */
export const STOCK_UNITS = {
  piece: { one: "piece", many: "pieces", parts: false },
  litre: { one: "litre", many: "litres", parts: true },
  tyre: { one: "tyre", many: "tyres", parts: false },
  set: { one: "set", many: "sets", parts: false },
  pair: { one: "pair", many: "pairs", parts: false },
  metre: { one: "metre", many: "metres", parts: true },
  kilogram: { one: "kilogram", many: "kilograms", parts: true },
} as const;

export type StockUnit = keyof typeof STOCK_UNITS;
export const STOCK_UNIT_CODES = Object.keys(STOCK_UNITS) as StockUnit[];

/** The choices on the item forms. */
export const UNIT_CHOICES: { value: StockUnit; label: string }[] = STOCK_UNIT_CODES.map((value) => ({
  value,
  label: `${STOCK_UNITS[value].many[0]!.toUpperCase()}${STOCK_UNITS[value].many.slice(1)}${STOCK_UNITS[value].parts ? " (part allowed, such as 1.5)" : ""}`,
}));

const known = (unit: string): unit is StockUnit => unit in STOCK_UNITS;

/** "piece", or the unit as stored if it is not on the list. */
export const unitOne = (unit: string) => (known(unit) ? STOCK_UNITS[unit].one : unit);
/** "pieces", or the unit as stored if it is not on the list. */
export const unitMany = (unit: string) => (known(unit) ? STOCK_UNITS[unit].many : unit);
/** Whether part of one can be stored, such as 1.5 litres. */
export const unitAllowsParts = (unit: string) => (known(unit) ? STOCK_UNITS[unit].parts : false);
