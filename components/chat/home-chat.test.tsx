import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { HomeChat } from "./home-chat";

const push = vi.fn();
vi.mock("next/navigation", () => ({ useRouter: () => ({ push }) }));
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

describe("HomeChat", () => {
  beforeEach(() => {
    push.mockReset();
    sessionStorage.clear();
  });
  afterEach(cleanup);

  it("sends the problem and device to the real assistant", () => {
    render(<HomeChat />);
    const send = screen.getByRole("button", { name: "Get help" });
    expect(send).toBeDisabled();
    fireEvent.change(screen.getByLabelText("Describe your problem"), {
      target: { value: "Printer says offline" },
    });
    fireEvent.change(screen.getByLabelText("Device"), {
      target: { value: "Mac" },
    });
    fireEvent.click(send);
    expect(push).toHaveBeenCalledWith(
      "/assistant?q=Printer+says+offline&intent=solve&platform=mac"
    );
  });

  it("sends on Enter but not Shift+Enter", () => {
    render(<HomeChat initialQuery="Wi-Fi drops" />);
    const input = screen.getByLabelText("Describe your problem");
    fireEvent.keyDown(input, { key: "Enter", shiftKey: true });
    expect(push).not.toHaveBeenCalled();
    fireEvent.keyDown(input, { key: "Enter" });
    expect(push).toHaveBeenCalledWith("/assistant?q=Wi-Fi+drops&intent=solve");
  });

  it("links categories, devices and guides to real pages", () => {
    render(<HomeChat />);
    expect(
      screen.getByRole("heading", {
        level: 1,
        name: "What can we help you fix?",
      })
    ).toBeInTheDocument();
    expect(
      screen.getByRole("link", { name: /Printer\s*Offline, jams/ })
    ).toHaveAttribute("href", "/browse?category=printer");
    expect(screen.getByRole("link", { name: /iOS/ })).toHaveAttribute(
      "href",
      "/browse?platform=ios"
    );
    expect(
      screen.getByRole("link", { name: /Wi-Fi keeps dropping/ })
    ).toHaveAttribute(
      "href",
      "/assistant?q=My+Wi-Fi+keeps+dropping&intent=solve"
    );
  });

  it("hands the drafted problem to a person", () => {
    render(<HomeChat />);
    expect(
      screen.getByRole("link", { name: "Talk to a person" })
    ).toHaveAttribute("href", "/assistant?intent=human");
    fireEvent.change(screen.getByLabelText("Describe your problem"), {
      target: { value: "VPN fails" },
    });
    expect(
      screen.getByRole("link", { name: "Talk to a person" })
    ).toHaveAttribute("href", "/assistant?q=VPN+fails&intent=human");
  });

  it("restores the draft and device after a reload", async () => {
    sessionStorage.setItem(
      "hf-chat-start",
      JSON.stringify({ problem: "Laptop is slow", device: "Windows" })
    );
    render(<HomeChat />);
    expect(
      await screen.findByDisplayValue("Laptop is slow")
    ).toBeInTheDocument();
    expect(screen.getByLabelText("Device")).toHaveValue("Windows");
  });

  it("still renders when storage is blocked", () => {
    const blocked = vi
      .spyOn(Storage.prototype, "setItem")
      .mockImplementation(() => {
        throw new Error("blocked");
      });
    render(<HomeChat />);
    fireEvent.change(screen.getByLabelText("Describe your problem"), {
      target: { value: "Wi-Fi" },
    });
    expect(screen.getByDisplayValue("Wi-Fi")).toBeInTheDocument();
    blocked.mockRestore();
  });
});
