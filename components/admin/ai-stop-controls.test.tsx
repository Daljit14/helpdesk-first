import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";

const mocks = vi.hoisted(() => ({ stop: vi.fn(), resume: vi.fn() }));
vi.mock("@/app/actions/admin-ai-stop", () => ({
  stopAiAction: mocks.stop,
  resumeAiAction: mocks.resume,
}));
import { AiStopControls } from "./ai-stop-controls";

const base = {
  scope: "organization" as const,
  stopped: false,
  automatic: false,
  canResume: true,
};
beforeEach(() => vi.clearAllMocks());
afterEach(cleanup);

describe("AiStopControls", () => {
  test("stops with one press and shows a failure", async () => {
    mocks.stop.mockResolvedValue({ error: "AI was NOT stopped." });
    render(<AiStopControls {...base} />);
    fireEvent.click(screen.getByRole("button", { name: /stop ai/i }));
    await waitFor(() =>
      expect(screen.getByRole("alert")).toHaveTextContent("NOT stopped")
    );
    expect(mocks.stop).toHaveBeenCalledWith("organization");
  });

  test("asks before starting again", async () => {
    mocks.resume.mockResolvedValue({ success: true });
    render(<AiStopControls {...base} stopped />);
    fireEvent.click(screen.getByRole("button", { name: /start ai again/i }));
    expect(mocks.resume).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: /yes, start ai/i }));
    await waitFor(() =>
      expect(mocks.resume).toHaveBeenCalledWith("organization")
    );
  });

  test("offers no start button to staff or after an automatic stop", () => {
    const { rerender } = render(
      <AiStopControls {...base} stopped canResume={false} />
    );
    expect(screen.queryByRole("button")).toBeNull();
    rerender(<AiStopControls {...base} stopped automatic />);
    expect(screen.queryByRole("button")).toBeNull();
  });
});
