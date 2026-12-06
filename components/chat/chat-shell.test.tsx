import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ChatShell } from "./chat-shell";
import { ThemeProvider } from "@/components/theme-provider";

vi.mock("next/navigation", () => ({ usePathname: () => "/browse" }));
vi.mock("next/link", () => ({
  default: ({
    children,
    href,
    ...props
  }: {
    children: React.ReactNode;
    href: string;
  }) => (
    <a href={href} {...props}>
      {children}
    </a>
  ),
}));
vi.mock("@/app/actions/auth", () => ({ logoutAction: vi.fn() }));

window.matchMedia = vi.fn().mockReturnValue({
  matches: true,
  addEventListener: vi.fn(),
  removeEventListener: vi.fn(),
}) as unknown as typeof window.matchMedia;

function renderShell(props: Partial<Parameters<typeof ChatShell>[0]> = {}) {
  return render(
    <ThemeProvider>
      <ChatShell aiEnabled {...props}>
        <p>Content</p>
      </ChatShell>
    </ThemeProvider>
  );
}

describe("ChatShell", () => {
  afterEach(cleanup);
  it("links the real routes and marks the current page", () => {
    renderShell();
    const nav = screen.getByRole("navigation", { name: "Primary navigation" });
    expect(nav).toHaveTextContent("Support Assistant");
    expect(
      screen.getByRole("link", { name: "Browse solutions" })
    ).toHaveAttribute("aria-current", "page");
    expect(screen.getByRole("link", { name: "New chat" })).toHaveAttribute(
      "href",
      "/assistant"
    );
    expect(screen.getByRole("main")).toHaveTextContent("Content");
  });

  it("hides assistant links when AI is off", () => {
    renderShell({ aiEnabled: false });
    expect(screen.queryByRole("link", { name: "New chat" })).toBeNull();
    expect(
      screen.queryByRole("link", { name: "Support Assistant" })
    ).toBeNull();
  });

  it("opens the drawer and closes it with Escape", () => {
    const { container } = renderShell();
    const app = container.querySelector(".hfc-app")!;
    const menu = screen.getByRole("button", { name: "Open menu" });
    fireEvent.click(menu);
    expect(app).toHaveAttribute("data-drawer-open");
    expect(menu).toHaveAttribute("aria-expanded", "true");
    expect(container.querySelector("#hfc-sidebar")).toContainElement(
      document.activeElement as HTMLElement
    );
    expect(container.querySelector(".hfc-main")).toHaveAttribute("inert");
    fireEvent.keyDown(document, { key: "Escape" });
    expect(app).not.toHaveAttribute("data-drawer-open");
    expect(menu).toHaveFocus();
  });

  it("collapses and restores the desktop sidebar", () => {
    const { container } = renderShell();
    const app = container.querySelector(".hfc-app")!;
    fireEvent.click(screen.getByRole("button", { name: "Close sidebar" }));
    expect(app).toHaveAttribute("data-collapsed");
    fireEvent.click(screen.getByRole("button", { name: "Open sidebar" }));
    expect(app).not.toHaveAttribute("data-collapsed");
  });

  it("shows the account and log out when signed in", () => {
    renderShell({ email: "person@example.com", displayName: "Pat Lee" });
    expect(screen.getByText("person@example.com")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Log out" })).toBeInTheDocument();
    expect(screen.queryByRole("link", { name: "Log in" })).toBeNull();
  });
});
