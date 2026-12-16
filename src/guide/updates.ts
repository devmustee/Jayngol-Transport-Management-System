import type { Permission } from "@/lib/permissions";

/**
 * One change staff are told about, on the Home card and on What's new. Add it
 * here in the same commit as the change itself, at the top. Leave out speed,
 * security and other work nobody would notice, so the card stays worth reading.
 */
export type Update = {
  /** Stored against each person once they have read it. Never change it once shipped. */
  id: string;
  /** The day it goes live. Logins created on or after this day do not see it as new. */
  date: string;
  title: string;
  body: string;
  /** Who is told: the permission that opens the page. */
  permission: Permission;
  page: string;
  /** A tour of the change, for its "Show me". */
  tour?: string;
  /** The Guide topic that explains it. */
  topic?: string;
};

/** Newest first. */
export const UPDATES: Update[] = [
  {
    id: "waiver-history",
    date: "2026-12-16",
    title: "Waiver history for every operator",
    body: "See how often, how many days and how much has been waived for each operator. Two new reports can be downloaded or saved as PDF.",
    permission: "finance.view",
    page: "/waivers",
    tour: "waiver-history",
    topic: "waive-balance",
  },
  {
    id: "contribution-history",
    date: "2026-12-16",
    title: "Contribution history and reports",
    body: "See every week's contributions together: what was paid, what is still owed and what was waived. Reports show it by week or by operator.",
    permission: "finance.view",
    page: "/contributions/history",
    tour: "contribution-history",
    topic: "contributions",
  },
  {
    id: "savings-filters",
    date: "2026-12-16",
    title: "Filters and reports on Operator savings",
    body: "Choose the dates, search for an operator, and show only savings held or given back. Two new reports cover the same dates.",
    permission: "finance.view",
    page: "/deposits",
    tour: "operator-savings",
    topic: "record-saving",
  },
  {
    id: "codes-on-names",
    date: "2026-12-16",
    title: "Code numbers beside operator names",
    body: "Reports now show each operator's tricycle code beside the name, so two people with the same name are easy to tell apart.",
    permission: "finance.view",
    page: "/reports",
    topic: "reports",
  },
  {
    id: "unpaid-filters",
    date: "2026-11-27",
    title: "Find unpaid balances faster",
    body: "Filter Unpaid balances by day, week or month, show only those with many days unpaid, and sort the list.",
    permission: "finance.view",
    page: "/arrears",
    tour: "unpaid-balances",
  },
  {
    id: "expense-totals",
    date: "2026-11-27",
    title: "Week, month and all-time totals on Expenses",
    body: "Expenses now shows what was spent this week, this month and since the start, at the top of the page.",
    permission: "finance.view",
    page: "/expenses",
    topic: "record-expense",
  },
  {
    id: "low-count-warning",
    date: "2026-11-27",
    title: "A warning when a cash count looks too low",
    body: "Closing your cash now warns you when the count is under half of what is expected. Count all the cash you hold, not only today's.",
    permission: "cash.close",
    page: "/cash",
    topic: "cash-close",
  },
];
