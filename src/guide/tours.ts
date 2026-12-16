import type { Permission } from "@/lib/permissions";

/**
 * One stop on a tour. `target` names a `data-tour="…"` marker on the page; a
 * step whose marker is not showing (a closed count has no count box, the menu
 * item is behind More) is left out, and a step with no target is a card in the
 * middle of the screen.
 */
export type TourStep = {
  target?: string;
  title: string;
  body: string;
  /** Only for people who have the Guide: those who can see at least one topic. */
  guide?: true;
};

export type Tour = {
  /** Stored against each person once they finish or skip it. Never change it once shipped. */
  id: string;
  title: string;
  /** Who is offered it: the permission that lets them do the work. */
  permission: Permission;
  /** The page it walks through. It starts there with ?tour=<id>. */
  page: string;
  /** The Guide topic it shows on the page, which links to it as "Show me on the page". */
  topic?: string;
  steps: TourStep[];
  /** The code whose markers it points at, to update together. */
  about: string[];
};

export const TOURS: Tour[] = [
  {
    id: "welcome",
    title: "A look round the app",
    permission: "dashboard.view",
    page: "/dashboard",
    steps: [
      {
        title: "Welcome to Jayngol",
        body: "A one-minute look round. Tap Next to go on, or Skip at any time.",
      },
      {
        target: "menu",
        title: "The menu",
        body: "Every page you can use is here. On a phone the main ones are along the bottom, and More opens the rest.",
      },
      {
        target: "bell",
        title: "Notifications",
        body: "Things waiting for you, such as a handover to accept or a count that did not match. A red number means it is urgent.",
      },
      {
        target: "account",
        title: "Your account",
        body: "Your name opens your account, where you change your password and log out.",
      },
      {
        guide: true,
        title: "Help on the page",
        body: "Look for the ? next to a page title. It opens the Guide on how that page works. Show me how walks you through the page itself.",
      },
      {
        title: "That is all",
        body: "You can take this tour again from your Account page.",
      },
    ],
    about: ["src/components/nav.tsx", "src/components/notification-bell.tsx", "src/app/(staff)/layout.tsx"],
  },
  {
    id: "cash-close",
    title: "Closing your cash",
    permission: "cash.close",
    page: "/cash",
    topic: "cash-close",
    steps: [
      {
        target: "cash-date",
        title: "Choose the day",
        body: "The page opens on today. Pick an earlier day to close it or look back at its count.",
      },
      {
        target: "cash-card",
        title: "One card for each person",
        body: "Each card is one person's cash since their last count. The Assistant Manager closes every day, the Manager once a week.",
      },
      {
        target: "cash-days",
        title: "What came in and went out",
        body: "Each day with cash in or out is listed. Tap a day to see every naira. Cash expected is what should be in hand.",
      },
      {
        target: "cash-count",
        title: "Count and type it",
        body: "Count every note you hold now and type the total. The app tells you at once whether it matches.",
      },
      {
        target: "cash-close-button",
        title: "Close it",
        body: "If it does not match, say why in Explanation first. A difference is sent to the Manager, and to the Owner if it is ₦2,000 or more.",
      },
      {
        target: "cash-recent",
        title: "Recent counts",
        body: "The latest counts of everyone's cash. Only differences shows the counts that did not match.",
      },
      {
        target: "help",
        title: "More in the Guide",
        body: "The ? opens the Guide on cash close, including how to correct a count typed wrong.",
      },
    ],
    about: ["src/app/(staff)/cash/page.tsx", "src/components/forms/cash-close-form.tsx"],
  },
  {
    id: "bank-check",
    title: "The Bank check",
    permission: "bank.reconcile",
    page: "/bank",
    topic: "bank-confirm",
    steps: [
      {
        target: "bank-position",
        title: "Bank position",
        body: "What the books say is in the bank, and how much is still waiting to be seen on the statement.",
      },
      {
        target: "bank-search",
        title: "Find an item",
        body: "With the bank statement open beside you, search by reference, receipt, name or amount.",
      },
      {
        target: "bank-waiting",
        title: "Tick what you can see",
        body: "Tick each transfer or POS payment you can see on the statement. You cannot confirm money you recorded yourself.",
      },
      {
        target: "bank-confirm-button",
        title: "Confirm them together",
        body: "The ticked items are confirmed all together, or none if one of them cannot be.",
      },
      {
        target: "bank-confirmed-today",
        title: "Undo a mistake",
        body: "Confirmed one that is not on the statement? Undo it here, the same day.",
      },
      {
        target: "bank-reconcile",
        title: "At each month end",
        body: "Type the closing balance on the statement. The app compares it with the books; say why if they differ.",
      },
      {
        target: "bank-history",
        title: "Past months",
        body: "Each month's result stays here. A statement figure can be corrected once, with a reason.",
      },
      {
        target: "help",
        title: "More in the Guide",
        body: "The ? opens the Guide on confirming and reconciling.",
      },
    ],
    about: ["src/app/(staff)/bank/page.tsx"],
  },
  {
    id: "take-payment",
    title: "Taking a payment",
    permission: "payment.record",
    page: "/payments/new",
    topic: "record-payment",
    steps: [
      {
        target: "pay-find",
        title: "Find the operator",
        body: "Type the tricycle code, or the operator's name or phone, tap Find and choose them. Their page has its own Show me how.",
      },
      {
        target: "pay-balance",
        title: "What is owed",
        body: "The day's balance and what has already been paid on it.",
      },
      {
        target: "pay-amount",
        title: "The amount",
        body: "Type exactly what the operator gave you.",
      },
      {
        target: "pay-method",
        title: "How it was paid",
        body: "Cash goes into your cash in hand. For a transfer or POS, copy the reference exactly; it waits on the Bank check.",
      },
      {
        target: "pay-tricycle",
        title: "The tricycle",
        body: "Say whether the operator brought the tricycle. Coming to pay without it is reported as an offence.",
      },
      {
        target: "pay-save",
        title: "Save",
        body: "Tap once. The operator gets a receipt to print or share. A second tap records nothing more.",
      },
      {
        target: "pay-other",
        title: "Other payments",
        body: "Older days, fines, the weekly contribution and loan repayments are taken from here.",
      },
      {
        target: "help",
        title: "More in the Guide",
        body: "The ? opens the Guide on taking payments.",
      },
    ],
    about: ["src/app/(staff)/payments/new/page.tsx", "src/components/forms/payment-form.tsx"],
  },
  {
    id: "waiver-history",
    title: "Waiver history",
    permission: "finance.view",
    page: "/waivers",
    topic: "waive-balance",
    steps: [
      {
        target: "waiver-views",
        title: "Two ways to look",
        body: "All waivers lists each one, newest first. By operator adds them up for each person. Tap a name there for their full history.",
      },
      {
        target: "range",
        title: "Choose the days",
        body: "Today, this week, last month, or your own dates. They go by the day the balance was waived.",
      },
      {
        target: "search",
        title: "Find one person or reason",
        body: "Search by name, phone, tricycle or note, or show only one reason, such as illness.",
      },
      {
        target: "waiver-total",
        title: "The total",
        body: "What was waived for the days and search you chose. Reversed waivers stay in the list but are not counted.",
      },
      {
        target: "waiver-reports",
        title: "Reports",
        body: "Open these dates as a report, then download it as CSV or save it as PDF.",
      },
    ],
    about: ["src/app/(staff)/waivers/page.tsx", "src/components/range-chips.tsx", "src/components/ui.tsx"],
  },
  {
    id: "contribution-history",
    title: "Contribution history",
    permission: "finance.view",
    page: "/contributions/history",
    topic: "contributions",
    steps: [
      {
        target: "range",
        title: "Choose the days",
        body: "All time, a named week or month, or your own dates. A week is counted by the Sunday that ends it.",
      },
      {
        target: "contribution-figures",
        title: "The figures",
        body: "What was due in those weeks, and how much of it was paid, waived or is still owed.",
      },
      {
        target: "contribution-reports",
        title: "Reports",
        body: "Open the same dates by operator, by week, or one line for every operator and week. Download them or save as PDF.",
      },
      {
        target: "contribution-weeks",
        title: "Each week",
        body: "Tap a week to see who paid and who did not.",
      },
    ],
    about: ["src/app/(staff)/contributions/history/page.tsx", "src/components/range-chips.tsx"],
  },
  {
    id: "operator-savings",
    title: "Operator savings",
    permission: "finance.view",
    page: "/deposits",
    topic: "record-saving",
    steps: [
      {
        target: "savings-held",
        title: "Total held",
        body: "All the savings not yet given back. It does not change with the dates or the search below.",
      },
      {
        target: "savings-reports",
        title: "Reports",
        body: "Savings by operator, or every saving one by one, for the dates you chose. Download them or save as PDF.",
      },
      {
        target: "range",
        title: "Choose the days",
        body: "The page opens on this month. Choose another period, all time, or your own dates.",
      },
      {
        target: "search",
        title: "Search and filter",
        body: "Find an operator, phone, code or receipt. Show only cash, or only savings still held or given back.",
      },
      {
        target: "savings-totals",
        title: "The totals",
        body: "These follow your dates and search. The savings themselves are listed below.",
      },
    ],
    about: ["src/app/(staff)/deposits/page.tsx", "src/components/range-chips.tsx", "src/components/ui.tsx"],
  },
  {
    id: "unpaid-balances",
    title: "Unpaid balances",
    permission: "finance.view",
    page: "/arrears",
    steps: [
      {
        target: "range",
        title: "Choose the days",
        body: "All shows everything owed. Choose a day, week or month to see only balances owed for those days.",
      },
      {
        target: "arrears-days",
        title: "Days unpaid",
        body: "Show only operators with at least this many unpaid days. Then tap Search.",
      },
      {
        target: "arrears-sort",
        title: "Sort the list",
        body: "Put the most days or the largest amount first, or choose another order. Then tap Search.",
      },
      {
        target: "arrears-total",
        title: "The total",
        body: "What every operator owes for the days you chose. With a search, what the matching operators owe shows above the list.",
      },
    ],
    about: ["src/app/(staff)/arrears/page.tsx", "src/components/range-chips.tsx"],
  },
];
