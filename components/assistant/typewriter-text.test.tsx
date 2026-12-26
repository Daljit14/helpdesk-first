import { act, cleanup, render } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { TypewriterText } from "./typewriter-text";

const TEXT = "Restart the router.";

describe("TypewriterText", () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => {
    cleanup();
    vi.useRealTimers();
  });

  it("gives screen readers the full text while the visible copy types", async () => {
    const { container } = render(<TypewriterText text={TEXT} speed={10} />);
    await act(() => vi.advanceTimersByTimeAsync(50));
    expect(container.querySelector(".sr-only")?.textContent).toBe(TEXT);
    expect(container.querySelector("[aria-hidden]")?.textContent).toBe(
      TEXT.slice(0, 5)
    );
  });

  it("shows the text exactly once when typing ends, without replacing the announced node", async () => {
    const { container } = render(<TypewriterText text={TEXT} speed={10} />);
    const announced = container.querySelector(".sr-only")?.firstChild;
    await act(() => vi.advanceTimersByTimeAsync(1000));
    expect(container.textContent).toBe(TEXT);
    expect(container.querySelector(".sr-only")).toBeNull();
    expect(announced?.isConnected).toBe(true);
  });
});
