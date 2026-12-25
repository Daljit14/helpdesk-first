import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { afterEach, describe, expect, test, vi } from "vitest";
import type { AgentEvent } from "@/lib/agent/types";
import { AgentChat } from "./agent-chat";

const { uploadMock, subscribeMock } = vi.hoisted(() => ({
  uploadMock: vi.fn(),
  subscribeMock: vi.fn(),
}));
vi.mock("@/lib/attachments/client", () => ({
  uploadSecureAttachment: uploadMock,
}));
vi.mock("@/app/actions/outage-subscriptions", () => ({
  subscribeToOutage: subscribeMock,
}));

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

function streamResponse(events: AgentEvent[]) {
  const encoder = new TextEncoder();
  const body = new ReadableStream<Uint8Array>({
    start(controller) {
      for (const event of events) {
        controller.enqueue(
          encoder.encode(`data: ${JSON.stringify(event)}\n\n`)
        );
      }
      controller.close();
    },
  });
  return new Response(body, {
    headers: { "Content-Type": "text/event-stream" },
  });
}

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  uploadMock.mockReset();
  subscribeMock.mockReset();
});

describe("AgentChat", () => {
  test("renders structured replies and hides the legacy evidence list", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue(
        streamResponse([
          {
            type: "final_answer",
            text: "Summary",
            confidence: 0.9,
            evidence: ["legacy evidence"],
            reply: {
              summary: "The printer is online.",
              checked: ["I checked its connection."],
              nextStep: {
                action: "Print a test page.",
                why: "This confirms the queue works.",
              },
              sources: [
                {
                  label: "Reference",
                  title: "Printing overview",
                  domain: "wikipedia.org",
                  url: "https://en.wikipedia.org/wiki/Printing",
                },
              ],
            },
          },
        ])
      )
    );
    render(<AgentChat initialProblem="Printer is offline" />);

    fireEvent.click(screen.getByRole("button", { name: "Ask the assistant" }));

    expect(
      await screen.findByText("The printer is online.")
    ).toBeInTheDocument();
    expect(screen.getByText("What I checked")).toBeInTheDocument();
    expect(screen.getByText("I checked its connection.")).toBeInTheDocument();
    expect(screen.getByText("Next step")).toBeInTheDocument();
    expect(
      screen.getByText("Why: This confirms the queue works.")
    ).toBeInTheDocument();
    expect(screen.getByText("Reference")).toBeInTheDocument();
    expect(screen.queryByText("Evidence")).not.toBeInTheDocument();
    expect(screen.queryByText("legacy evidence")).not.toBeInTheDocument();
    expect(
      screen.getByRole("link", { name: "Printing overview" })
    ).toHaveAttribute("target", "_blank");
    expect(
      screen.getByRole("link", { name: "Printing overview" })
    ).toHaveAttribute("rel", "noopener noreferrer nofollow");
  });

  test("hides screenshot input when vision is disabled", () => {
    render(<AgentChat initialProblem="Wi-Fi is down" />);
    expect(screen.queryByText("Screenshot")).not.toBeInTheDocument();
  });

  test.each([true, false])(
    "offers step-up in a new tab and continues %s pending approval",
    async (hasPendingApproval) => {
      const approvalRequestId = "approval-1";
      const fetchMock = vi
        .fn()
        .mockResolvedValueOnce(
          streamResponse([
            ...(hasPendingApproval
              ? [
                  {
                    type: "consent_required" as const,
                    card: {
                      approvalRequestId,
                      capabilityId: "send_password_reset_link",
                      title: "Reset password",
                      whatHappens: "A password reset link will be sent.",
                      target: {
                        kind: "account" as const,
                        label: "your account",
                      },
                      reversible: false,
                      expiresAt: new Date(Date.now() + 60_000).toISOString(),
                    },
                  },
                ]
              : []),
            {
              type: "step_up_required",
              card: {
                capabilityId: "send_password_reset_link",
                requiredLevel: "A3",
                currentLevel: "A1",
                stepUpUrl: "/auth/step-up?next=/chat",
              },
            },
          ])
        )
        .mockResolvedValueOnce(streamResponse([]));
      vi.stubGlobal("fetch", fetchMock);
      render(<AgentChat initialProblem="Reset my password" />);

      fireEvent.click(
        screen.getByRole("button", { name: "Ask the assistant" })
      );
      const card = await screen.findByRole("region", {
        name: "Confirm it's you",
      });
      expect(card).toBeInTheDocument();
      expect(
        screen.getByRole("link", { name: "Confirm it's you" })
      ).toHaveAttribute("target", "_blank");
      expect(
        screen.getByRole("link", { name: "Confirm it's you" })
      ).toHaveAttribute("rel", "noopener");
      fireEvent.click(screen.getByRole("button", { name: "Continue" }));

      await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(2));
      const body = JSON.parse(fetchMock.mock.calls[1][1].body);
      expect(body).toMatchObject(
        hasPendingApproval
          ? {
              consent: {
                approvalRequestId,
                decision: "approve",
              },
            }
          : { message: "continue" }
      );
    }
  );

  test.each([
    ["Done", "done"],
    ["Didn't work", "didnt_work"],
    ["I can't do this", "cant_do"],
  ] as const)(
    "renders and answers a user-step card with %s",
    async (buttonName, outcome) => {
      const stepId = "00000000-0000-4000-8000-000000000020";
      const fetchMock = vi
        .fn()
        .mockResolvedValueOnce(
          streamResponse([
            { type: "session", sessionId: "session-123" },
            {
              type: "user_step",
              card: {
                stepId,
                instruction: "Restart the router and reconnect.",
                why: "This is the first safe step in the guide.",
                source: {
                  kind: "guide",
                  guideSlug: "wifi-disconnecting",
                  stepIndex: 0,
                  title: "Wi-Fi keeps disconnecting",
                  url: "/issues/wifi-disconnecting/guide",
                },
              },
            },
          ])
        )
        .mockResolvedValueOnce(streamResponse([]));
      vi.stubGlobal("fetch", fetchMock);
      render(<AgentChat initialProblem="Wi-Fi is down" />);

      fireEvent.click(
        screen.getByRole("button", { name: "Ask the assistant" })
      );
      expect(
        await screen.findByRole("region", { name: "Your step" })
      ).toBeInTheDocument();
      expect(
        screen.getByText("Restart the router and reconnect.")
      ).toBeInTheDocument();
      expect(
        screen.getByText(
          "Why this helps: This is the first safe step in the guide."
        )
      ).toBeInTheDocument();
      expect(
        screen.getByRole("link", { name: "Wi-Fi keeps disconnecting" })
      ).toHaveAttribute("href", "/issues/wifi-disconnecting/guide");

      const answer = screen.getByRole("button", { name: buttonName });
      fireEvent.click(answer);

      await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(2));
      expect(JSON.parse(fetchMock.mock.calls[1][1].body)).toMatchObject({
        message: "",
        userStep: { stepId, outcome },
      });
      expect(screen.getByRole("button", { name: "Done" })).toBeDisabled();
      expect(
        screen.getByRole("button", { name: "Didn't work" })
      ).toBeDisabled();
      expect(
        screen.getByRole("button", { name: "I can't do this" })
      ).toBeDisabled();
    }
  );

  test("uploads a ready screenshot and sends its attachment id", async () => {
    uploadMock.mockResolvedValue({
      attachmentId: "00000000-0000-4000-8000-000000000010",
      status: "ready",
      scanClean: true,
    });
    const fetchMock = vi.fn().mockResolvedValue(streamResponse([]));
    vi.stubGlobal("fetch", fetchMock);
    render(<AgentChat visionEnabled />);
    const input = document.querySelector(
      'input[accept="image/png,image/jpeg,image/webp"]'
    );
    if (!input) throw new Error("screenshot input missing");
    fireEvent.change(input, {
      target: {
        files: [new File(["image"], "error.png", { type: "image/png" })],
      },
    });
    await screen.findByText(/Screenshot: error.png · ready/);
    fireEvent.click(screen.getByRole("button", { name: "Ask the assistant" }));
    expect(JSON.parse(fetchMock.mock.calls[0][1].body)).toMatchObject({
      attachmentIds: ["00000000-0000-4000-8000-000000000010"],
      message: "I shared a screenshot of the problem.",
    });
  });

  test("does not send a screenshot whose scan isn't clean", async () => {
    uploadMock.mockResolvedValue({
      attachmentId: "00000000-0000-4000-8000-000000000011",
      status: "ready",
      scanClean: false,
    });
    render(<AgentChat visionEnabled />);
    const input = document.querySelector(
      'input[accept="image/png,image/jpeg,image/webp"]'
    );
    if (!input) throw new Error("screenshot input missing");
    fireEvent.change(input, {
      target: {
        files: [new File(["image"], "shot.png", { type: "image/png" })],
      },
    });
    await screen.findByText(/Screenshot: shot.png · rejected/);
    expect(
      screen.getByRole("button", { name: "Ask the assistant" })
    ).toBeDisabled();
  });

  test("renders screenshot received timeline entries", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue(
        streamResponse([
          {
            type: "screenshot_received",
            attachmentId: "attachment-1",
            summary: "Wi-Fi error visible.",
          },
        ])
      )
    );
    render(<AgentChat initialProblem="Inspect this" />);
    fireEvent.click(screen.getByRole("button", { name: "Ask the assistant" }));
    expect(
      await screen.findByText("Screenshot received — Wi-Fi error visible.")
    ).toBeInTheDocument();
  });

  test("shows feedback under a resolved event only when enabled", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue(
        streamResponse([
          { type: "session", sessionId: "session-123" },
          { type: "resolved", text: "Your connection is fixed." },
        ])
      )
    );
    render(<AgentChat initialProblem="Wi-Fi is down" feedbackEnabled />);
    fireEvent.click(screen.getByRole("button", { name: "Ask the assistant" }));
    expect(
      await screen.findByRole("button", { name: "That wasn't right" })
    ).toBeInTheDocument();
  });

  test("shows sanitized service incidents and a restoration subscription", async () => {
    subscribeMock.mockResolvedValue({ ok: true });
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue(
        streamResponse([
          { type: "session", sessionId: "session-123" },
          {
            type: "service_incident",
            incidents: [
              {
                source: "microsoft365",
                incidentId: "EX123",
                service: "Exchange <b>Online</b>",
                title: "Mail delivery is delayed https://private.example/",
                impact: "outage",
                url: "https://admin.microsoft.com/Adminportal/Home#/servicehealth",
              },
            ],
          },
        ])
      )
    );
    render(
      <AgentChat initialProblem="Email is delayed" serviceHealthEnabled />
    );

    fireEvent.click(screen.getByRole("button", { name: "Ask the assistant" }));

    expect(await screen.findByText("Known outage")).toBeInTheDocument();
    expect(screen.getByText("Exchange Online")).toBeInTheDocument();
    expect(screen.getByText("Mail delivery is delayed")).toBeInTheDocument();
    const statusLink = screen.getByRole("link", {
      name: "View status page",
    });
    expect(statusLink).toHaveAttribute("target", "_blank");
    expect(statusLink).toHaveAttribute("rel", "noopener noreferrer");

    fireEvent.click(
      screen.getByRole("button", { name: "Notify me when fixed" })
    );

    expect(
      await screen.findByRole("button", { name: "Subscribed" })
    ).toBeInTheDocument();
    expect(subscribeMock).toHaveBeenCalledWith({
      sessionId: "session-123",
      source: "microsoft365",
      incidentId: "EX123",
    });
  });

  test("marks an unavailable outage subscription", async () => {
    subscribeMock.mockResolvedValue({ ok: false, error: "failed" });
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue(
        streamResponse([
          { type: "session", sessionId: "session-123" },
          {
            type: "service_incident",
            incidents: [
              {
                source: "google_workspace",
                incidentId: "G123",
                service: "Gmail",
                title: "Gmail is degraded",
                impact: "degraded",
                url: "https://www.google.com/appsstatus/dashboard/",
              },
            ],
          },
        ])
      )
    );
    render(<AgentChat initialProblem="Gmail is slow" serviceHealthEnabled />);

    fireEvent.click(screen.getByRole("button", { name: "Ask the assistant" }));
    fireEvent.click(
      await screen.findByRole("button", { name: "Notify me when fixed" })
    );

    expect(
      await screen.findByRole("button", { name: "Unavailable" })
    ).toBeInTheDocument();
  });

  test("hides service incident cards when the feature is disabled", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue(
        streamResponse([
          {
            type: "service_incident",
            incidents: [
              {
                source: "microsoft365",
                incidentId: "EX123",
                service: "Exchange Online",
                title: "Mail delivery is delayed",
                impact: "outage",
                url: "https://admin.microsoft.com/Adminportal/Home#/servicehealth",
              },
            ],
          },
        ])
      )
    );
    render(<AgentChat initialProblem="Email is delayed" />);

    fireEvent.click(screen.getByRole("button", { name: "Ask the assistant" }));

    await waitFor(() => expect(screen.queryByText("Known outage")).toBeNull());
  });

  test("keeps the composer enabled after a final answer", async () => {
    const fetchMock = vi.fn().mockResolvedValue(
      streamResponse([
        {
          type: "final_answer",
          text: "Try restarting the adapter.",
          confidence: 0.9,
          evidence: [],
        },
      ])
    );
    vi.stubGlobal("fetch", fetchMock);
    render(<AgentChat initialProblem="Wi-Fi is down" />);

    fireEvent.click(screen.getByRole("button", { name: "Ask the assistant" }));

    await screen.findByText("Try restarting the adapter.");
    expect(
      screen.getByLabelText("Describe your IT problem")
    ).not.toBeDisabled();
    expect(
      screen.getByRole("button", { name: "Ask the assistant" })
    ).not.toBeDisabled();
  });

  test("keeps the composer enabled after a recoverable screenshot error", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue(
        streamResponse([
          {
            type: "error",
            message: "That screenshot is not ready for analysis.",
            recoverable: true,
          },
        ])
      )
    );
    render(<AgentChat visionEnabled initialProblem="Wi-Fi is down" />);

    fireEvent.click(screen.getByRole("button", { name: "Ask the assistant" }));

    expect(
      await screen.findByText("That screenshot is not ready for analysis.")
    ).toBeInTheDocument();
    expect(
      screen.getByLabelText("Describe your IT problem")
    ).not.toBeDisabled();
    expect(
      screen.getByRole("button", { name: "Ask the assistant" })
    ).not.toBeDisabled();
    expect(screen.queryByText(/Screenshot:/)).not.toBeInTheDocument();
  });

  test("disables consent buttons after the card is answered", async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(
        streamResponse([
          {
            type: "consent_required",
            card: {
              approvalRequestId: "approval-1",
              capabilityId: "device_flush_dns",
              title: "Flush DNS",
              whatHappens: "Flush the device DNS cache.",
              target: { kind: "device", label: "Work laptop" },
              reversible: true,
              expiresAt: new Date(Date.now() + 60_000).toISOString(),
            },
          },
        ])
      )
      .mockResolvedValueOnce(streamResponse([]));
    vi.stubGlobal("fetch", fetchMock);
    render(<AgentChat initialProblem="Wi-Fi is down" />);

    fireEvent.click(screen.getByRole("button", { name: "Ask the assistant" }));
    const approve = await screen.findByRole("button", { name: "Approve" });
    const decline = screen.getByRole("button", { name: "Decline" });

    fireEvent.click(approve);

    expect(approve).toBeDisabled();
    expect(decline).toBeDisabled();
  });

  test("reopens taint reconfirmation after the server requests it again", async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(
        streamResponse([
          {
            type: "consent_required",
            card: {
              approvalRequestId: "approval-tainted",
              capabilityId: "device_flush_dns",
              title: "Flush DNS",
              whatHappens: "Flush the device DNS cache.",
              target: { kind: "device", label: "Work laptop" },
              reversible: true,
              expiresAt: new Date(Date.now() + 60_000).toISOString(),
              tainted: [
                {
                  param: "hostname",
                  value: "PC-7ABCDE",
                  source: "your device's diagnostics",
                  trust: "external_untrusted",
                },
              ],
              requiresReconfirm: true,
            },
          },
        ])
      )
      .mockResolvedValueOnce(
        streamResponse([
          {
            type: "error",
            message:
              "Please tick “I checked these values and want to continue” and approve again.",
            recoverable: true,
            reopenConsentId: "approval-tainted",
          },
        ])
      )
      .mockResolvedValueOnce(streamResponse([]));
    vi.stubGlobal("fetch", fetchMock);
    render(<AgentChat initialProblem="Wi-Fi is down" />);

    fireEvent.click(screen.getByRole("button", { name: "Ask the assistant" }));
    const approve = await screen.findByRole("button", { name: "Approve" });
    expect(approve).toBeDisabled();
    fireEvent.click(
      screen.getByLabelText("I checked these values and want to continue")
    );
    expect(approve).not.toBeDisabled();
    fireEvent.click(approve);

    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(2));
    const reconfirm = screen.getByLabelText(
      "I checked these values and want to continue"
    );
    await waitFor(() => {
      expect(reconfirm).toBeEnabled();
      expect(reconfirm).not.toBeChecked();
      expect(approve).toBeDisabled();
    });
    fireEvent.click(reconfirm);
    expect(approve).not.toBeDisabled();
    fireEvent.click(approve);

    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(3));
    expect(JSON.parse(fetchMock.mock.calls[2][1].body)).toMatchObject({
      consent: {
        approvalRequestId: "approval-tainted",
        decision: "approve",
        reconfirmTainted: true,
      },
    });
  });

  test("reopens taint reconfirmation in the step-up panel", async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(
        streamResponse([
          {
            type: "consent_required",
            card: {
              approvalRequestId: "approval-tainted",
              capabilityId: "device_flush_dns",
              title: "Flush DNS",
              whatHappens: "Flush the device DNS cache.",
              target: { kind: "device", label: "Work laptop" },
              reversible: true,
              expiresAt: new Date(Date.now() + 60_000).toISOString(),
              tainted: [
                {
                  param: "hostname",
                  value: "PC-7ABCDE",
                  source: "a web page",
                  trust: "vendor",
                },
              ],
              requiresReconfirm: true,
            },
          },
          {
            type: "step_up_required",
            card: {
              capabilityId: "device_flush_dns",
              requiredLevel: "A2",
              currentLevel: "A1",
              stepUpUrl: "/auth/step-up?next=/assistant",
            },
          },
        ])
      )
      .mockResolvedValueOnce(
        streamResponse([
          {
            type: "error",
            message:
              "Please tick “I checked these values and want to continue” and approve again.",
            recoverable: true,
            reopenConsentId: "approval-tainted",
          },
        ])
      )
      .mockResolvedValueOnce(streamResponse([]));
    vi.stubGlobal("fetch", fetchMock);
    render(<AgentChat initialProblem="Wi-Fi is down" />);

    fireEvent.click(screen.getByRole("button", { name: "Ask the assistant" }));
    const continueButton = await screen.findByRole("button", {
      name: "Continue",
    });
    expect(continueButton).toBeDisabled();
    fireEvent.click(
      screen.getByLabelText("I checked these values and want to continue")
    );
    expect(continueButton).not.toBeDisabled();
    fireEvent.click(continueButton);

    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(2));
    const reconfirm = screen.getByLabelText(
      "I checked these values and want to continue"
    );
    await waitFor(() => {
      expect(reconfirm).toBeEnabled();
      expect(reconfirm).not.toBeChecked();
      expect(continueButton).toBeDisabled();
    });
    fireEvent.click(reconfirm);
    expect(continueButton).not.toBeDisabled();
    fireEvent.click(continueButton);

    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(3));
    expect(JSON.parse(fetchMock.mock.calls[2][1].body)).toMatchObject({
      consent: {
        approvalRequestId: "approval-tainted",
        decision: "approve",
        reconfirmTainted: true,
      },
    });
  });

  test("keeps a consent card enabled after a session consent event", async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(
        streamResponse([
          {
            type: "consent_required",
            card: {
              approvalRequestId: "approval-1",
              capabilityId: "device_flush_dns",
              title: "Flush DNS",
              whatHappens: "Flush the device DNS cache.",
              target: { kind: "device", label: "Work laptop" },
              reversible: true,
              expiresAt: new Date(Date.now() + 60_000).toISOString(),
            },
          },
          {
            type: "session_consent",
            state: "granted",
            capabilityIds: ["device_flush_dns"],
          },
        ])
      )
      .mockResolvedValueOnce(streamResponse([]));
    vi.stubGlobal("fetch", fetchMock);
    render(<AgentChat initialProblem="Wi-Fi is down" />);

    fireEvent.click(screen.getByRole("button", { name: "Ask the assistant" }));
    const approve = await screen.findByRole("button", { name: "Approve" });

    expect(approve).not.toBeDisabled();
    fireEvent.click(approve);
    expect(JSON.parse(fetchMock.mock.calls[1][1].body)).toMatchObject({
      consent: { approvalRequestId: "approval-1", decision: "approve" },
    });
  });

  test("keeps pending consent enabled through session events only", async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(
        streamResponse([
          {
            type: "consent_required",
            card: {
              approvalRequestId: "approval-1",
              capabilityId: "device_flush_dns",
              title: "Flush DNS",
              whatHappens: "Flush the device DNS cache.",
              target: { kind: "device", label: "Work laptop" },
              reversible: true,
              expiresAt: new Date(Date.now() + 60_000).toISOString(),
            },
          },
          { type: "session", sessionId: "session-1" },
          {
            type: "session_consent",
            state: "revoked",
            capabilityIds: [],
          },
        ])
      )
      .mockResolvedValueOnce(
        streamResponse([
          { type: "thinking_summary", text: "Checking the device." },
        ])
      );
    vi.stubGlobal("fetch", fetchMock);
    render(<AgentChat initialProblem="Wi-Fi is down" />);

    fireEvent.click(screen.getByRole("button", { name: "Ask the assistant" }));
    const approve = await screen.findByRole("button", { name: "Approve" });

    await waitFor(() => expect(approve).not.toBeDisabled());

    fireEvent.click(screen.getByRole("button", { name: "Talk to a human" }));
    await waitFor(() => expect(approve).toBeDisabled());
  });

  test("appends the human escalation card without clearing the transcript", async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(
        streamResponse([
          {
            type: "final_answer",
            text: "Try restarting the adapter.",
            confidence: 0.9,
            evidence: [],
          },
        ])
      )
      .mockResolvedValueOnce(
        streamResponse([
          {
            type: "escalated",
            ticketId: "ticket-1",
            reason: "human_requested",
            passedOn:
              "Here's what I passed on: \"Wi-Fi is down\". A support person will pick this up, and you won't need to repeat yourself.",
          },
        ])
      );
    vi.stubGlobal("fetch", fetchMock);
    render(<AgentChat initialProblem="Wi-Fi is down" />);

    fireEvent.click(screen.getByRole("button", { name: "Ask the assistant" }));
    await screen.findByText("Try restarting the adapter.");

    fireEvent.click(screen.getByRole("button", { name: "Talk to a human" }));

    await waitFor(() =>
      expect(screen.getByRole("link", { name: "Open ticket" })).toHaveAttribute(
        "href",
        "/tickets/ticket-1"
      )
    );
    expect(
      screen.getByText(
        "Here's what I passed on: \"Wi-Fi is down\". A support person will pick this up, and you won't need to repeat yourself."
      )
    ).toBeInTheDocument();
    expect(screen.getByText("Try restarting the adapter.")).toBeInTheDocument();
  });

  test("keeps human escalation available after a terminal error", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue(
        streamResponse([
          {
            type: "error",
            message: "The assistant could not continue safely.",
          },
        ])
      )
    );
    render(<AgentChat initialProblem="Printer is offline" />);

    fireEvent.click(screen.getByRole("button", { name: "Ask the assistant" }));

    expect(
      await screen.findByText("The assistant could not continue safely.")
    ).toBeInTheDocument();
    expect(screen.getByLabelText("Describe your IT problem")).toBeDisabled();
    expect(
      screen.getByRole("button", { name: "Ask the assistant" })
    ).toBeDisabled();
    expect(
      screen.getByRole("button", { name: "Talk to a human" })
    ).not.toBeDisabled();
  });

  test("renders session consent offer and sends grant body", async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(
        streamResponse([
          {
            type: "session_consent_offer",
            card: {
              title:
                "Allow the assistant to apply safe, reversible fixes during this session?",
              capabilities: [
                {
                  id: "device_flush_dns",
                  title: "Flush DNS",
                  whatHappens: "Flush the device DNS cache.",
                  reversible: true,
                },
              ],
              expiresInMs: 3_600_000,
            },
          },
          {
            type: "final_answer",
            text: "I can check a few safe causes while you decide.",
            confidence: 0.9,
            evidence: [],
          },
        ])
      )
      .mockResolvedValueOnce(streamResponse([]));
    vi.stubGlobal("fetch", fetchMock);
    render(<AgentChat initialProblem="Wi-Fi is down" />);
    fireEvent.click(screen.getByRole("button", { name: "Ask the assistant" }));
    expect(
      await screen.findByText("I can check a few safe causes while you decide.")
    ).toBeInTheDocument();
    fireEvent.click(
      await screen.findByRole("button", { name: "Allow for this session" })
    );
    expect(JSON.parse(fetchMock.mock.calls[1][1].body)).toMatchObject({
      sessionConsent: "grant",
    });
  });

  test("shows the revoke chip and sends revoke body", async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(
        streamResponse([
          {
            type: "session_consent",
            state: "granted",
            capabilityIds: ["device_flush_dns"],
          },
        ])
      )
      .mockResolvedValueOnce(streamResponse([]));
    vi.stubGlobal("fetch", fetchMock);
    render(<AgentChat initialProblem="Wi-Fi is down" />);
    fireEvent.click(screen.getByRole("button", { name: "Ask the assistant" }));
    fireEvent.click(await screen.findByRole("button", { name: "Revoke" }));
    expect(JSON.parse(fetchMock.mock.calls[1][1].body)).toMatchObject({
      sessionConsent: "revoke",
    });
  });

  test("labels autorun execution", async () => {
    const fetchMock = vi.fn().mockResolvedValue(
      streamResponse([
        {
          type: "action_executing",
          capabilityId: "device_flush_dns",
          text: "Applied automatically (you allowed safe fixes this session).",
          autorun: true,
        },
      ])
    );
    vi.stubGlobal("fetch", fetchMock);
    render(<AgentChat initialProblem="Wi-Fi is down" />);
    fireEvent.click(screen.getByRole("button", { name: "Ask the assistant" }));
    expect(
      await screen.findByText(
        "Applied automatically (you allowed safe fixes this session)."
      )
    ).toBeInTheDocument();
  });

  test("answers greetings and mashing locally without calling the agent", () => {
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
    render(<AgentChat initialProblem="hello" />);
    fireEvent.click(screen.getByRole("button", { name: "Ask the assistant" }));
    expect(fetchMock).not.toHaveBeenCalled();
    expect(
      screen.getByText(/Hi there! I’m the HelpDesk First assistant/)
    ).toBeInTheDocument();

    fireEvent.change(screen.getByLabelText("Describe your IT problem"), {
      target: { value: "dikncjkdbcjb ajbdkajbd" },
    });
    expect(
      screen.getByText("That doesn’t look like a problem description yet.")
    ).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Ask the assistant" }));
    expect(fetchMock).not.toHaveBeenCalled();
    expect(screen.getByRole("alert")).toHaveTextContent(
      "Hmm, I couldn’t understand that."
    );
  });

  test("clears pasted secrets instead of sending them", () => {
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
    render(<AgentChat initialProblem="password: Hunter2!" />);
    fireEvent.click(screen.getByRole("button", { name: "Ask the assistant" }));
    expect(fetchMock).not.toHaveBeenCalled();
    expect(screen.getByLabelText("Describe your IT problem")).toHaveValue("");
    expect(screen.getByRole("alert")).toHaveTextContent("Don’t share secrets");
  });

  test("sends an example problem chip", async () => {
    const fetchMock = vi.fn().mockResolvedValue(streamResponse([]));
    vi.stubGlobal("fetch", fetchMock);
    render(<AgentChat initialProblem="thanks" />);
    fireEvent.click(screen.getByRole("button", { name: "Ask the assistant" }));
    fireEvent.click(screen.getByRole("button", { name: "Printer is offline" }));
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
    expect(JSON.parse(fetchMock.mock.calls[0][1].body)).toMatchObject({
      message: "Printer is offline",
    });
  });
});
