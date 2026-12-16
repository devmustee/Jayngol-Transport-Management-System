import Link from "next/link";
import { Suspense } from "react";
import { PlaceMemory } from "@/components/back-link";
import { BottomNav, SideNav, type NavItem } from "@/components/nav";
import { can, ROLE_LABELS } from "@/lib/permissions";
import { topicsFor, toursFor } from "@/guide";
import { Tours, type ClientTour, type HomeNews } from "@/components/tour";
import { guideState, type UpdateState } from "@/services/guide-progress";
import { requireStaffCtx } from "@/lib/session";
import { NotificationBell } from "@/components/notification-bell";
import { UrgentBanner } from "@/components/urgent-banner";
import { staffBell } from "@/services/needs-action";
import { latestUrgent } from "@/services/notifications";

/** Money pages that live outside /money: the menu shows Money as the current section on them. */
const MONEY_PAGES = [
  "/payments",
  "/deposits",
  "/loans",
  "/expenses",
  "/transfers",
  "/cash",
  "/cash-book",
  "/bank",
  "/contributions",
  "/arrears",
  "/waivers",
  "/sacking",
  "/no-balance-days",
];

/** The newest update for the card on Home, unless it has been put away. */
function homeNews(unread: UpdateState[]): HomeNews | null {
  const newest = unread[0];
  if (!newest || newest.away) return null;
  return { id: newest.id, title: newest.title, body: newest.body, page: newest.page, tour: newest.tour, unread: unread.map((update) => update.id) };
}

export default async function StaffLayout({ children }: { children: React.ReactNode }) {
  const ctx = await requireStaffCtx();
  const { actor } = ctx;
  const [bell, urgent, { progress, updates }] = await Promise.all([staffBell(ctx), latestUrgent(ctx), guideState(ctx)]);
  const hasGuide = topicsFor(actor.role).length > 0;
  const tours: ClientTour[] = toursFor(actor.role).map((tour) => ({
    id: tour.id,
    title: tour.title,
    page: tour.page,
    steps: tour.steps
      .filter((step) => !step.guide || hasGuide)
      .map(({ target, title, body }) => ({ ...(target ? { target } : {}), title, body })),
  }));
  const items: NavItem[] = [
    { href: "/dashboard", label: "Home", icon: "home", primary: true },
    { href: "/tricycles", label: "Tricycles", icon: "tricycles", primary: true },
    { href: "/operators", label: "Operators", icon: "operators", primary: true },
  ];
  if (can(actor.role, "finance.view")) {
    items.push({ href: "/money", label: "Money", icon: "money", primary: true, also: MONEY_PAGES });
    items.push({ href: "/money/year", label: "Annual balance", icon: "annual", primary: false });
  }
  if (can(actor.role, "inspection.record")) {
    // Supervisors have no Money tab, so this takes that place on the phone.
    const primary = !can(actor.role, "finance.view");
    items.push({ href: "/inspections", label: "Inspect", icon: "inspect", primary });
  }
  if (can(actor.role, "workorder.view")) {
    items.push({ href: "/workshop", label: "Workshop", icon: "workshop", primary: false });
  }
  if (can(actor.role, "stock.view")) {
    items.push({ href: "/store", label: "Store", icon: "store", primary: false });
  }
  if (can(actor.role, "violation.view")) {
    items.push({ href: "/offences", label: "Offences", icon: "offences", primary: false });
  }
  if (can(actor.role, "meeting.view")) {
    items.push({ href: "/meetings", label: "Meetings", icon: "meetings", primary: false });
  }
  if (can(actor.role, "inspection.report")) {
    items.push({ href: "/inspections/report", label: "Inspection report", icon: "audit", primary: false });
  }
  if (can(actor.role, "violation.view")) {
    items.push({ href: "/rules", label: "Rules and fines", icon: "rules", primary: false });
  }
  if (can(actor.role, "finance.view")) {
    items.push({ href: "/reports", label: "Reports", icon: "reports", primary: false });
  }
  if (can(actor.role, "awards.track")) {
    items.push({ href: "/awards", label: "Awards", icon: "awards", primary: false });
  }
  if (can(actor.role, "user.manage")) {
    items.push({ href: "/users", label: "Staff", icon: "staff", primary: false });
  }
  if (can(actor.role, "audit.view")) {
    items.push({ href: "/audit", label: "Audit log", icon: "audit", primary: false });
  }
  if (hasGuide) items.push({ href: "/guide", label: "Guide", icon: "guide", primary: false });
  // The Owner has no topics of their own, but sees who has taken the tours.
  else if (can(actor.role, "guide.progress")) items.push({ href: "/guide/progress", label: "Tours taken", icon: "guide", primary: false });
  const unread = updates.filter((update) => update.isNew);
  if (updates.length > 0) {
    items.push({ href: "/whats-new", label: "What's new", icon: "news", primary: false, ...(unread.length > 0 ? { dot: "new updates" } : {}) });
  }
  items.push({ href: "/account", label: "Account", icon: "account", primary: true });

  const roleLabel = ROLE_LABELS[actor.role] ?? actor.role;

  return (
    <div className="min-h-dvh md:flex bg-paper">
      {/* Desktop Executive Sidebar */}
      <aside className="print:hidden sticky top-0 hidden h-dvh w-64 shrink-0 flex-col bg-ink p-5 low:py-3 md:flex">
        <Link href="/dashboard" className="flex items-center gap-3 group">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img
            src="/brand/jayngol-mark.svg"
            alt="Jayngol Logo"
            width={44}
            height={44}
          />
          <div className="font-semibold leading-tight text-paper">
            Jayngol
            <div className="text-xs font-normal text-paper/50">Fleet</div>
          </div>
        </Link>

        <div className="mt-5 low:mt-3">
          <NotificationBell href="/notifications" initial={bell} label />
        </div>

        <SideNav items={items} />

        {/* User Profile Pill at Sidebar Bottom */}
        <div className="mt-auto pt-4 low:pt-2 border-t border-paper/10">
          <Link
            href="/account"
            data-tour="account"
            className="flex items-center gap-3 rounded-xl p-2 transition-colors hover:bg-paper/5"
          >
            <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-paper/10 text-sm font-semibold text-paper">
              {actor.name.charAt(0)}
            </div>
            <div className="min-w-0 flex-1">
              <div className="truncate text-sm font-medium text-paper">{actor.name}</div>
              <div className="text-xs text-paper/50">{roleLabel}</div>
            </div>
          </Link>
        </div>
      </aside>

      {/* Main Workspace Area */}
      <div className="min-w-0 flex-1 flex flex-col">
        {/* Mobile Header */}
        <header className="sticky top-0 z-20 short:static flex min-h-16 short:min-h-12 items-center justify-between bg-ink px-4 py-2 md:hidden print:hidden">
          <Link href="/dashboard" className="flex items-center gap-2.5">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src="/brand/jayngol-mark.svg" alt="Jayngol Logo" width={34} height={34} />
            <div className="flex flex-col">
              <span className="text-base font-semibold leading-tight text-paper">Jayngol</span>
              <span className="text-xs leading-none text-paper/50">Fleet</span>
            </div>
          </Link>

          <div className="flex items-center gap-2.5">
            <NotificationBell href="/notifications" initial={bell} />
            <Link
              href="/account"
              aria-label={`Account: ${actor.name}`}
              data-tour="account"
              className="flex min-h-10 max-w-[40vw] items-center gap-2 rounded-full bg-paper/10 px-3.5 text-xs font-medium text-paper active:scale-95 transition-transform"
            >
              <span className="truncate">{actor.name.split(" ")[0]}</span>
            </Link>
          </div>
        </header>

        {urgent ? <UrgentBanner notice={urgent} more={Math.max(0, bell.critical - 1)} /> : null}

        {/* Below md the bottom bar covers the last 65 px (52 px on a phone on its side), so the page ends well above it at every width. */}
        <main className="mx-auto w-full max-w-6xl flex-1 px-4 pt-4 pb-[calc(env(safe-area-inset-bottom)+6rem)] sm:px-6 sm:pt-6 md:p-8 md:pb-12">
          {children}
        </main>
      </div>

      <BottomNav items={items} />
      <Suspense fallback={null}>
        <PlaceMemory />
        <Tours
          tours={tours}
          offerWelcome={tours.some((tour) => tour.id === "welcome") && !progress.welcome}
          news={homeNews(unread)}
        />
      </Suspense>
    </div>
  );
}
