/** How the Unpaid balances list can be ordered and narrowed, kept in the page address. */

export const ARREARS_SORTS = {
  days: "Most days unpaid",
  owed: "Most owed",
  oldest: "Oldest debt first",
  newest: "Newest first",
  name: "Name A to Z",
} as const;
export type ArrearsSort = keyof typeof ARREARS_SORTS;

/** Anything not offered means the default, most days unpaid. */
export const parseArrearsSort = (value: string | undefined): ArrearsSort =>
  value && value in ARREARS_SORTS ? (value as ArrearsSort) : "days";

export const MIN_DAYS = { "3": "3 or more days", "5": "5 or more days" } as const;

/** 3 or 5, or null for any number of days. */
export const parseMinDays = (value: string | undefined): number | null =>
  value && value in MIN_DAYS ? Number(value) : null;

type Sortable = { name: string; days: number; owed: number; oldest: string; newest: string };

const byName = (a: Sortable, b: Sortable) => a.name.localeCompare(b.name, "en", { sensitivity: "base" });

const ORDER: Record<ArrearsSort, (a: Sortable, b: Sortable) => number> = {
  days: (a, b) => b.days - a.days || a.oldest.localeCompare(b.oldest) || byName(a, b),
  owed: (a, b) => b.owed - a.owed || b.days - a.days || byName(a, b),
  oldest: (a, b) => a.oldest.localeCompare(b.oldest) || b.days - a.days || byName(a, b),
  newest: (a, b) => b.newest.localeCompare(a.newest) || b.days - a.days || byName(a, b),
  name: byName,
};

/** A sorted copy; the rows given are left as they are. */
export const sortArrears = <T extends Sortable>(rows: T[], sort: ArrearsSort): T[] => [...rows].sort(ORDER[sort]);
