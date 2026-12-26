"use client";

import {
  Activity,
  Bell,
  BookOpen,
  BrainCircuit,
  Building2,
  Database,
  House,
  ListChecks,
  LogOut,
  Menu,
  OctagonX,
  PanelLeft,
  Paperclip,
  Plug,
  Search,
  Settings,
  ShieldCheck,
  Ticket,
  UsersRound,
  X,
  BarChart3,
  HeartPulse,
  Laptop,
  LogIn,
  Sparkles,
  UserCheck,
} from "lucide-react";
import Link from "next/link";
import { BrandMark } from "@/components/shell/brand-mark";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useEffect, useMemo, useRef, useState } from "react";
import { adminLogout } from "@/app/actions/admin-auth";
import { AdminThemeToggle } from "@/components/admin/admin-theme-toggle";
import type { Department } from "./departments";

const icons = {
  activity: Activity,
  ticket: Ticket,
  brain: BrainCircuit,
  users: UsersRound,
  book: BookOpen,
  building: Building2,
  paperclip: Paperclip,
  bell: Bell,
  chart: BarChart3,
  database: Database,
  shield: ShieldCheck,
  plug: Plug,
  settings: Settings,
  pulse: HeartPulse,
  laptop: Laptop,
  login: LogIn,
  sparkles: Sparkles,
  match: UserCheck,
  stop: OctagonX,
  checklist: ListChecks,
} as const;

type StatusState = "ok" | "degraded" | "down" | "unknown";

/** Live health line in the sidebar footer (polls /api/status). */
function SidebarStatus() {
  const [state, setState] = useState<StatusState>("unknown");
  useEffect(() => {
    let cancelled = false;
    const load = async () => {
      if (document.visibilityState === "hidden") return;
      try {
        const response = await fetch("/api/status", { cache: "no-store" });
        if (!response.ok) throw new Error("status");
        const body = (await response.json()) as {
          ok: boolean;
          degraded?: boolean;
        };
        if (!cancelled)
          setState(body.ok ? (body.degraded ? "degraded" : "ok") : "down");
      } catch {
        if (!cancelled) setState("unknown");
      }
    };
    void load();
    const timer = window.setInterval(() => void load(), 60_000);
    return () => {
      cancelled = true;
      window.clearInterval(timer);
    };
  }, []);
  const label = {
    ok: "All systems operational",
    degraded: "Running with warnings",
    down: "Issue detected",
    unknown: "Checking status…",
  }[state];
  return (
    <Link href="/admin/status" title={label} className="hfc-sb-item">
      <HeartPulse aria-hidden size={18} />
      <span className="hfc-trunc">{label}</span>
      <span className="hfc-dot" data-state={state} aria-hidden />
    </Link>
  );
}

export function departmentForPath(
  pathname: string,
  searchParams: { get(name: string): string | null },
  departments: Department[],
  hash = ""
) {
  const byId = (id: string) =>
    departments.find((department) => department.id === id) ?? departments[0];
  const queue = searchParams.get("queue");
  const ticketsView =
    pathname.startsWith("/admin/tickets") ||
    (pathname === "/admin/operations" &&
      (Boolean(queue) || hash === "#tickets"));
  if (ticketsView) {
    if (queue === "ai_working") return byId("ai-investigations");
    if (queue === "needs_human") return byId("capability-matching");
    return byId("ticket-queue");
  }
  if (pathname === "/admin/operations" && hash === "#analytics")
    return byId("analytics");
  return (
    departments.find((department) => {
      const path = department.href.split("?")[0].split("#")[0];
      return (
        pathname === path ||
        (path !== "/admin/operations" && pathname.startsWith(`${path}/`))
      );
    }) ?? departments[0]
  );
}

export function AdminShell({
  children,
  departments,
  organizationName,
  roleLabel,
  isPlatformAdmin,
  pendingNotifications,
}: {
  children: React.ReactNode;
  departments: Department[];
  organizationName: string;
  roleLabel: string;
  isPlatformAdmin: boolean;
  pendingNotifications: number;
}) {
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const router = useRouter();
  const hamburgerRef = useRef<HTMLButtonElement>(null);
  const drawerRef = useRef<HTMLElement>(null);
  const drawerWasOpen = useRef(false);
  const [collapsed, setCollapsed] = useState(false);
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [ticketSearch, setTicketSearch] = useState("");
  const [hash, setHash] = useState("");
  const current = departmentForPath(pathname, searchParams, departments, hash);
  const filtered = useMemo(() => {
    const needle = query.trim().toLowerCase();
    if (!needle) return departments;
    return departments.filter((department) =>
      [department.label, ...department.keywords].some((value) =>
        value.toLowerCase().includes(needle)
      )
    );
  }, [departments, query]);

  const previousPathname = useRef(pathname);
  useEffect(() => {
    if (previousPathname.current === pathname) return;
    previousPathname.current = pathname;
    setDrawerOpen(false);
  }, [pathname]);

  useEffect(() => {
    const updateHash = () => setHash(window.location.hash);
    updateHash();
    window.addEventListener("hashchange", updateHash);
    return () => window.removeEventListener("hashchange", updateHash);
  }, []);

  useEffect(() => {
    try {
      const stored = window.localStorage.getItem("hf-admin-sidebar");
      queueMicrotask(() => setCollapsed(stored === "collapsed"));
    } catch {
      queueMicrotask(() => setCollapsed(false));
    }
  }, []);

  useEffect(() => {
    try {
      window.localStorage.setItem(
        "hf-admin-sidebar",
        collapsed ? "collapsed" : "expanded"
      );
    } catch {
      // Storage is optional.
    }
  }, [collapsed]);

  useEffect(() => {
    if (!drawerOpen) {
      if (drawerWasOpen.current) hamburgerRef.current?.focus();
      drawerWasOpen.current = false;
      return;
    }
    drawerWasOpen.current = true;
    const previous = document.activeElement as HTMLElement | null;
    const bodyOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    drawerRef.current?.querySelector<HTMLElement>("input,button,a")?.focus();
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        setDrawerOpen(false);
        return;
      }
      if (event.key !== "Tab" || !drawerRef.current) return;
      const focusable = Array.from(
        drawerRef.current.querySelectorAll<HTMLElement>(
          "a[href],button:not([disabled]),input:not([disabled])"
        )
      );
      if (focusable.length === 0) return;
      const first = focusable[0];
      const last = focusable[focusable.length - 1];
      if (event.shiftKey && document.activeElement === first) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault();
        first.focus();
      }
    };
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.body.style.overflow = bodyOverflow;
      document.removeEventListener("keydown", onKeyDown);
      previous?.focus();
    };
  }, [drawerOpen]);

  // Streamed pages miss the browser's initial #hash jump, so redo it once the
  // target exists. Layout offsets are used because entrance animations
  // transform sections while they render.
  useEffect(() => {
    const id = decodeURIComponent(window.location.hash.slice(1));
    if (!id) return;
    let done = false;
    const jump = () => {
      const target = document.getElementById(id);
      if (done || !target) return;
      stop();
      let top = 0;
      for (
        let element: HTMLElement | null = target;
        element;
        element = element.offsetParent as HTMLElement | null
      ) {
        top += element.offsetTop;
      }
      const padding =
        parseFloat(
          getComputedStyle(document.documentElement).scrollPaddingTop
        ) || 0;
      window.scrollTo({ top: Math.max(0, top - padding) });
    };
    const observer = new MutationObserver(jump);
    observer.observe(document.body, { childList: true, subtree: true });
    function stop() {
      done = true;
      observer.disconnect();
    }
    const timeout = window.setTimeout(stop, 3000);
    window.addEventListener("wheel", stop, { once: true, passive: true });
    window.addEventListener("touchmove", stop, { once: true, passive: true });
    window.addEventListener("keydown", stop, { once: true });
    jump();
    return () => {
      stop();
      window.clearTimeout(timeout);
      window.removeEventListener("wheel", stop);
      window.removeEventListener("touchmove", stop);
      window.removeEventListener("keydown", stop);
    };
  }, []);

  function submitTicketSearch(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const value = ticketSearch.trim();
    if (value) router.push(`/admin/tickets?ref=${encodeURIComponent(value)}`);
  }

  function navigation(closeDrawer = false) {
    if (closeDrawer) setDrawerOpen(false);
  }

  const sidebar = (mobile = false) => {
    const groups: { name: string | null; items: Department[] }[] = [];
    for (const department of filtered) {
      const name = department.group ?? null;
      const last = groups[groups.length - 1];
      if (last && last.name === name) last.items.push(department);
      else groups.push({ name, items: [department] });
    }
    const searchId = `admin-department-search${mobile ? "-mobile" : ""}`;
    return (
      <>
        <div className="hfc-sb-head">
          <Link
            href="/admin/operations"
            className="hfc-brand"
            onClick={() => navigation(true)}
          >
            <BrandMark />
            <span>HelpDesk First</span>
          </Link>
          {mobile ? (
            <button
              type="button"
              className="hfc-icon-btn"
              aria-label="Close navigation"
              onClick={() => setDrawerOpen(false)}
            >
              <X aria-hidden size={20} />
            </button>
          ) : (
            <button
              type="button"
              className="hfc-icon-btn"
              aria-label="Collapse sidebar"
              aria-expanded={!collapsed}
              aria-controls="admin-sidebar"
              onClick={() => setCollapsed(true)}
            >
              <PanelLeft aria-hidden size={20} />
            </button>
          )}
        </div>
        <nav aria-label="Admin navigation" className="hfc-adm-nav">
          <div className="hfc-adm-search">
            <label htmlFor={searchId} className="sr-only">
              Search departments
            </label>
            <Search aria-hidden size={16} />
            <input
              id={searchId}
              aria-label="Search departments"
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              placeholder="Search"
            />
          </div>
          <p className="sr-only" aria-live="polite">
            {filtered.length} departments
          </p>
          <div className="hfc-sb-scroll">
            {filtered.length === 0 && (
              <p className="hfc-adm-empty">No match for “{query}”.</p>
            )}
            {groups.map((group) => (
              <div key={group.name ?? "all"} className="hfc-sb-section">
                {group.name && <p className="hfc-sb-label">{group.name}</p>}
                <ul>
                  {group.items.map((department) => {
                    const active = current?.id === department.id;
                    const badge =
                      department.id === "notifications" &&
                      pendingNotifications > 0
                        ? pendingNotifications > 9
                          ? "9+"
                          : String(pendingNotifications)
                        : null;
                    const Icon =
                      icons[department.icon as keyof typeof icons] ?? Activity;
                    const content = (
                      <>
                        <Icon aria-hidden size={18} />
                        <span className="hfc-trunc">{department.label}</span>
                        {badge && (
                          <span className="hfc-adm-badge" aria-hidden>
                            {badge}
                          </span>
                        )}
                        {!department.available && (
                          <span className="hfc-adm-tag">Planned</span>
                        )}
                      </>
                    );
                    return (
                      <li key={department.id}>
                        {department.available ? (
                          <Link
                            href={department.href}
                            aria-current={active ? "page" : undefined}
                            onClick={() => navigation(true)}
                            className="hfc-sb-item"
                          >
                            {content}
                          </Link>
                        ) : (
                          <span
                            aria-disabled="true"
                            className="hfc-sb-item hfc-adm-disabled"
                          >
                            {content}
                          </span>
                        )}
                      </li>
                    );
                  })}
                </ul>
              </div>
            ))}
          </div>
        </nav>
        <div className="hfc-sb-foot">
          <SidebarStatus />
          <div className="hfc-user-row">
            <span className="hfc-avatar" aria-hidden>
              {roleLabel.charAt(0).toUpperCase()}
            </span>
            <span className="hfc-trunc">
              {roleLabel}
              <small>{organizationName}</small>
            </span>
          </div>
          {isPlatformAdmin && (
            <Link
              href="/admin/organizations"
              className="hfc-sb-item"
              onClick={() => navigation(true)}
            >
              <Building2 aria-hidden size={18} />
              Organizations
            </Link>
          )}
          <Link href="/" className="hfc-sb-item">
            <House aria-hidden size={18} />
            Help site
          </Link>
          <form action={adminLogout}>
            <button type="submit" className="hfc-sb-item hfc-w-full">
              <LogOut aria-hidden size={18} />
              Log out
            </button>
          </form>
        </div>
      </>
    );
  };

  return (
    <div
      className="hfc-app hf-adm-shell"
      data-collapsed={collapsed || undefined}
    >
      <aside
        id="admin-sidebar"
        className="hfc-sidebar hfc-adm-desktop"
        aria-label="Sidebar"
      >
        {sidebar()}
      </aside>
      {drawerOpen && (
        <div className="hfc-adm-scrim" onClick={() => setDrawerOpen(false)}>
          <aside
            ref={drawerRef}
            role="dialog"
            aria-modal="true"
            aria-label="Admin navigation"
            className="hfc-adm-drawer"
            onClick={(event) => event.stopPropagation()}
          >
            {sidebar(true)}
          </aside>
        </div>
      )}
      <div className="hfc-main">
        <header className="hfc-topbar">
          <button
            ref={hamburgerRef}
            type="button"
            className="hfc-icon-btn hfc-adm-mobile-only"
            aria-label={drawerOpen ? "Close navigation" : "Open navigation"}
            aria-expanded={drawerOpen}
            onClick={() => {
              if (drawerOpen) {
                setDrawerOpen(false);
                return;
              }
              setQuery("");
              setDrawerOpen(true);
            }}
          >
            <Menu aria-hidden size={20} />
          </button>
          {collapsed && (
            <button
              type="button"
              className="hfc-icon-btn hfc-adm-desktop-only"
              aria-label="Expand sidebar"
              aria-expanded={false}
              aria-controls="admin-sidebar"
              onClick={() => setCollapsed(false)}
            >
              <PanelLeft aria-hidden size={20} />
            </button>
          )}
          <Link
            href="/admin/operations"
            className="hfc-title-btn"
            aria-label="HelpDesk First operations home"
          >
            <BrandMark className="hfc-topbar-logo h-7 w-7" />
            <span className="hfc-adm-title-brand">HelpDesk First</span>
            <span className="hfc-muted">{current?.label ?? "Admin"}</span>
          </Link>
          <span className="hfc-spacer" />
          <form onSubmit={submitTicketSearch} className="hfc-adm-ticket-search">
            <label htmlFor="admin-ticket-search" className="sr-only">
              Search tickets
            </label>
            <Search aria-hidden size={16} />
            <input
              id="admin-ticket-search"
              aria-label="Search tickets"
              value={ticketSearch}
              onChange={(event) => setTicketSearch(event.target.value)}
              placeholder="Search tickets"
            />
          </form>
          <Link
            href="/admin/notifications"
            className="hfc-icon-btn hfc-adm-bell"
            aria-label="Notifications"
          >
            <Bell aria-hidden size={20} />
            {pendingNotifications > 0 && (
              <span
                className="hfc-adm-bell-count"
                aria-label={`${pendingNotifications} failed notifications`}
              >
                {pendingNotifications > 9 ? "9+" : pendingNotifications}
              </span>
            )}
          </Link>
          <AdminThemeToggle />
        </header>
        <div
          id="main-content"
          role="main"
          tabIndex={-1}
          className="hfc-content hfc-adm"
        >
          {children}
        </div>
      </div>
    </div>
  );
}
