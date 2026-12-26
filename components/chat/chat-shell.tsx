"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import {
  Activity,
  Bookmark,
  Bot,
  KeyRound,
  LayoutDashboard,
  LogOut,
  Menu,
  Moon,
  PanelLeft,
  Printer,
  Search,
  SquarePen,
  Sun,
  Ticket,
  Wifi,
  Wrench,
  X,
  type LucideIcon,
} from "lucide-react";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { logoutAction } from "@/app/actions/auth";
import { useTheme } from "@/components/theme-provider";
import { BrandMark } from "@/components/shell/brand-mark";

type NavItem = { href: string; label: string; icon: LucideIcon; ai?: boolean };

const NAV: NavItem[] = [
  { href: "/", label: "Start", icon: LayoutDashboard },
  { href: "/browse", label: "Browse solutions", icon: Search },
  { href: "/assistant", label: "Support Assistant", icon: Bot, ai: true },
  { href: "/tickets", label: "My tickets", icon: Ticket },
  { href: "/bookmarks", label: "Bookmarks", icon: Bookmark },
  { href: "/tools", label: "Toolkit", icon: Wrench },
  { href: "/status", label: "System status", icon: Activity },
];

const QUICK_FIXES: NavItem[] = [
  {
    href: "/issues/wifi-disconnecting",
    label: "Wi-Fi keeps dropping",
    icon: Wifi,
  },
  { href: "/issues/printer-offline", label: "Printer offline", icon: Printer },
  { href: "/issues/forgot-password", label: "Forgot password", icon: KeyRound },
];

const DRAWER_QUERY = "(max-width: 899px)";

function isActive(pathname: string, href: string) {
  return href === "/" ? pathname === "/" : pathname.startsWith(href);
}

function initials(name?: string | null, email?: string | null) {
  const source = (name || email || "").trim();
  if (!source) return "?";
  const parts = source.split(/[\s@._-]+/).filter(Boolean);
  return ((parts[0]?.[0] ?? "") + (parts[1]?.[0] ?? "")).toUpperCase();
}

export function ChatShell({
  children,
  email,
  staff = false,
  aiEnabled = false,
  displayName,
}: {
  children: ReactNode;
  email?: string | null;
  staff?: boolean;
  aiEnabled?: boolean;
  displayName?: string | null;
}) {
  const pathname = usePathname() ?? "/";
  const { theme, toggleTheme } = useTheme();
  const [collapsed, setCollapsed] = useState(false);
  const [drawerOpen, setDrawerOpen] = useState(false);
  const menuButtonRef = useRef<HTMLButtonElement>(null);
  const sidebarRef = useRef<HTMLElement>(null);
  const previousPathname = useRef(pathname);
  const mainRef = useRef<HTMLElement>(null);
  const firstRender = useRef(true);

  // Soft cross-fade when moving between pages in the app. Opacity only, so
  // nothing on the page shifts or loses its fixed position mid-fade.
  useEffect(() => {
    if (firstRender.current) {
      firstRender.current = false;
      return;
    }
    const main = mainRef.current;
    if (!main || typeof main.animate !== "function") return;
    if (window.matchMedia?.("(prefers-reduced-motion: reduce)").matches) return;
    main.animate([{ opacity: 0.35 }, { opacity: 1 }], {
      duration: 320,
      easing: "cubic-bezier(0.2, 0.8, 0.2, 1)",
    });
  }, [pathname]);

  useEffect(() => {
    if (previousPathname.current !== pathname) {
      setDrawerOpen(false);
      previousPathname.current = pathname;
    }
  }, [pathname]);

  useEffect(() => {
    if (!drawerOpen) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      setDrawerOpen(false);
    };
    const media = window.matchMedia(DRAWER_QUERY);
    const sidebar = sidebarRef.current;
    const menuButton = menuButtonRef.current;
    const onBreakpoint = () => {
      if (!media.matches) setDrawerOpen(false);
    };
    document.addEventListener("keydown", onKey);
    media.addEventListener("change", onBreakpoint);
    document.body.style.overflow = "hidden";
    if (media.matches)
      sidebarRef.current?.querySelector<HTMLElement>("a")?.focus();
    return () => {
      document.removeEventListener("keydown", onKey);
      media.removeEventListener("change", onBreakpoint);
      document.body.style.overflow = "";
      if (sidebar?.contains(document.activeElement)) menuButton?.focus();
    };
  }, [drawerOpen]);

  useEffect(() => {
    let startX: number | null = null;
    let startY = 0;
    const onStart = (event: TouchEvent) => {
      if (!window.matchMedia(DRAWER_QUERY).matches) return;
      const touch = event.touches[0];
      startX = touch.clientX;
      startY = touch.clientY;
    };
    const onEnd = (event: TouchEvent) => {
      if (startX === null) return;
      const touch = event.changedTouches[0];
      const dx = touch.clientX - startX;
      const dy = Math.abs(touch.clientY - startY);
      if (dy < 60) {
        if (startX < 24 && dx > 60) setDrawerOpen(true);
        if (dx < -60) setDrawerOpen(false);
      }
      startX = null;
    };
    document.addEventListener("touchstart", onStart, { passive: true });
    document.addEventListener("touchend", onEnd, { passive: true });
    return () => {
      document.removeEventListener("touchstart", onStart);
      document.removeEventListener("touchend", onEnd);
    };
  }, []);

  const pageLabel = NAV.find(
    (item) => item.href !== "/" && isActive(pathname, item.href)
  )?.label;
  const themeLabel = `Switch to ${theme === "dark" ? "light" : "dark"} mode`;
  const closeDrawer = () => setDrawerOpen(false);

  return (
    <div
      className="hfc-app"
      data-collapsed={collapsed || undefined}
      data-drawer-open={drawerOpen || undefined}
    >
      <aside
        id="hfc-sidebar"
        ref={sidebarRef}
        className="hfc-sidebar"
        aria-label="Sidebar"
      >
        <div className="hfc-sb-head">
          <Link href="/" className="hfc-brand" onClick={closeDrawer}>
            <BrandMark />
            <span>HelpDesk First</span>
          </Link>
          <button
            type="button"
            className="hfc-icon-btn hfc-desktop-only"
            aria-label="Close sidebar"
            aria-controls="hfc-sidebar"
            aria-expanded={!collapsed}
            onClick={() => setCollapsed(true)}
          >
            <PanelLeft aria-hidden size={20} />
          </button>
          <button
            type="button"
            className="hfc-icon-btn hfc-drawer-only"
            aria-label="Close menu"
            onClick={closeDrawer}
          >
            <X aria-hidden size={20} />
          </button>
        </div>

        <div className="hfc-sb-scroll">
          {aiEnabled && (
            <Link
              href="/assistant"
              className="hfc-sb-item"
              onClick={(event) => {
                closeDrawer();
                const newTab = event.metaKey || event.ctrlKey || event.shiftKey;
                if (pathname !== "/assistant" || newTab) return;
                event.preventDefault();
                // Full load so the current conversation state is discarded.
                // eslint-disable-next-line @next/next/no-location-assign-relative-destination
                window.location.assign("/assistant");
              }}
            >
              <SquarePen aria-hidden size={18} />
              New chat
            </Link>
          )}
          <nav aria-label="Primary navigation" className="hfc-sb-section">
            <p className="hfc-sb-label">Menu</p>
            <ul>
              {NAV.filter((item) => !item.ai || aiEnabled).map(
                ({ href, label, icon: Icon }) => (
                  <li key={href}>
                    <Link
                      href={href}
                      className="hfc-sb-item"
                      aria-current={
                        isActive(pathname, href) ? "page" : undefined
                      }
                      onClick={closeDrawer}
                    >
                      <Icon aria-hidden size={18} />
                      <span className="hfc-trunc">{label}</span>
                      {href === "/status" && (
                        <span className="hfc-dot" aria-hidden />
                      )}
                    </Link>
                  </li>
                )
              )}
            </ul>
          </nav>
          <nav aria-label="Quick fixes" className="hfc-sb-section">
            <p className="hfc-sb-label">Quick fixes</p>
            <ul>
              {QUICK_FIXES.map(({ href, label, icon: Icon }) => (
                <li key={href}>
                  <Link
                    href={href}
                    className="hfc-sb-item"
                    aria-current={pathname === href ? "page" : undefined}
                    onClick={closeDrawer}
                  >
                    <Icon aria-hidden size={18} />
                    <span className="hfc-trunc">{label}</span>
                  </Link>
                </li>
              ))}
            </ul>
          </nav>
        </div>

        <div className="hfc-sb-foot">
          {email ? (
            <>
              <div className="hfc-user-row">
                <span className="hfc-avatar" aria-hidden>
                  {initials(displayName, email)}
                </span>
                <span className="hfc-trunc">
                  {displayName || email}
                  {displayName && <small>{email}</small>}
                </span>
              </div>
              <form action={logoutAction}>
                <button type="submit" className="hfc-sb-item hfc-w-full">
                  <LogOut aria-hidden size={18} />
                  Log out
                </button>
              </form>
            </>
          ) : (
            <div className="hfc-auth-row">
              <Link
                href="/login"
                className="hfc-pill-btn"
                onClick={closeDrawer}
              >
                Log in
              </Link>
              <Link
                href="/signup"
                className="hfc-pill-btn hfc-solid"
                onClick={closeDrawer}
              >
                Sign up
              </Link>
            </div>
          )}
          {staff && (
            <Link
              href="/admin/login"
              className="hfc-sb-item"
              onClick={closeDrawer}
            >
              Staff console
            </Link>
          )}
          <p className="flex flex-wrap gap-x-3 px-2 pt-1 text-xs">
            <Link href="/legal/privacy" onClick={closeDrawer}>
              Privacy
            </Link>
            <Link href="/legal/terms" onClick={closeDrawer}>
              Terms
            </Link>
          </p>
        </div>
      </aside>

      <div className="hfc-scrim" aria-hidden onClick={closeDrawer} />

      <div className="hfc-main" inert={drawerOpen}>
        <header className="hfc-topbar">
          <button
            ref={menuButtonRef}
            type="button"
            className="hfc-icon-btn hfc-drawer-only"
            aria-label="Open menu"
            aria-controls="hfc-sidebar"
            aria-expanded={drawerOpen}
            onClick={() => setDrawerOpen(true)}
          >
            <Menu aria-hidden size={20} />
          </button>
          <button
            type="button"
            className="hfc-icon-btn hfc-only-collapsed"
            aria-label="Open sidebar"
            aria-controls="hfc-sidebar"
            aria-expanded={!collapsed}
            onClick={() => setCollapsed(false)}
          >
            <PanelLeft aria-hidden size={20} />
          </button>
          <Link href="/" className="hfc-title-btn">
            <BrandMark className="hfc-topbar-logo h-7 w-7" />
            HelpDesk First
            {pageLabel && <span className="hfc-muted">{pageLabel}</span>}
          </Link>
          <span className="hfc-spacer" />
          <button
            type="button"
            className="hfc-icon-btn"
            aria-label={themeLabel}
            title={themeLabel}
            onClick={toggleTheme}
          >
            {theme === "dark" ? (
              <Sun aria-hidden size={20} className="hf-mi-theme-icon" />
            ) : (
              <Moon aria-hidden size={20} className="hf-mi-theme-icon" />
            )}
          </button>
          {!email && (
            <Link href="/login" className="hfc-pill-btn hfc-solid">
              Log in
            </Link>
          )}
        </header>
        <main
          ref={mainRef}
          id="main-content"
          tabIndex={-1}
          className="hfc-content"
        >
          {children}
        </main>
      </div>
    </div>
  );
}
