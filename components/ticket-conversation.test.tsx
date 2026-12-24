import { act, cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, test, vi } from "vitest";
import { LIVE_REFRESH_MS } from "@/lib/live-refresh";
import { TicketConversation } from "./ticket-conversation";

const mocks = vi.hoisted(() => ({
  listTicketComments: vi.fn(),
  addUserComment: vi.fn(),
  requestHuman: vi.fn(),
  verifyTicket: vi.fn(),
  getTicketVersion: vi.fn(),
  refresh: vi.fn(),
}));

vi.mock("@/app/actions/tickets", () => ({
  listTicketComments: mocks.listTicketComments,
  getTicketVersion: mocks.getTicketVersion,
  addUserComment: mocks.addUserComment,
  requestHuman: mocks.requestHuman,
  verifyTicket: mocks.verifyTicket,
}));
vi.mock("next/navigation", () => ({
  useRouter: () => ({ refresh: mocks.refresh }),
}));

describe("TicketConversation", () => {
  afterEach(() => {
    cleanup();
    vi.clearAllMocks();
    vi.useRealTimers();
  });

  test("refreshes comments through the authenticated server action", async () => {
    mocks.listTicketComments.mockResolvedValue([
      {
        id: 1,
        message: "Server-decrypted reply",
        author_type: "employee",
        created_at: "2025-01-01T00:00:00.000Z",
      },
    ]);
    vi.useFakeTimers();
    mocks.getTicketVersion
      .mockResolvedValueOnce("Open|1")
      .mockResolvedValue("Resolved|2");
    render(
      <TicketConversation
        ticketId="00000000-0000-0000-0000-000000000001"
        initialComments={[]}
        status="Open"
        workflowEnabled
      />
    );
    await act(() => vi.advanceTimersByTimeAsync(LIVE_REFRESH_MS));
    expect(screen.getByText("Server-decrypted reply")).toBeInTheDocument();
    expect(mocks.refresh).not.toHaveBeenCalled();
    expect(mocks.listTicketComments).toHaveBeenCalledWith(
      "00000000-0000-0000-0000-000000000001"
    );

    // Someone changes the ticket: the page around the conversation reloads.
    await act(() => vi.advanceTimersByTimeAsync(LIVE_REFRESH_MS));
    expect(mocks.refresh).toHaveBeenCalledTimes(1);
  });
});
