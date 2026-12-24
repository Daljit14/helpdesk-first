"use client";

import { useRef, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import {
  addUserComment,
  requestHuman,
  verifyTicket,
  getTicketVersion,
  listTicketComments,
} from "@/app/actions/tickets";
import { useLiveRefresh } from "@/lib/live-refresh";

type Comment = {
  id: number;
  message: string;
  author_type: string;
  created_at: string;
};

const authorLabels: Record<string, string> = {
  user: "You",
  ai: "AI assistant",
  employee: "Support",
  system: "System",
};

export function TicketConversation({
  ticketId,
  initialComments,
  status,
  workflowEnabled = false,
}: {
  ticketId: string;
  initialComments: Comment[];
  status: string;
  workflowEnabled?: boolean;
}) {
  const router = useRouter();
  const [comments, setComments] = useState(initialComments);
  const [message, setMessage] = useState("");
  const [notice, setNotice] = useState<string | null>(null);
  const [, startTransition] = useTransition();

  const version = useRef<string | null>(null);

  useLiveRefresh(async () => {
    const [latest, next] = await Promise.all([
      listTicketComments(ticketId),
      getTicketVersion(ticketId),
    ]);
    setComments(latest);
    if (next && version.current && next !== version.current) router.refresh();
    if (next) version.current = next;
  });

  if (!workflowEnabled && comments.length === 0) return null;

  function submitComment(event: React.FormEvent) {
    event.preventDefault();
    startTransition(async () => {
      const result = await addUserComment(ticketId, message);
      setNotice("error" in result ? result.error : "Comment added.");
      if (!("error" in result)) {
        setMessage("");
        setComments(await listTicketComments(ticketId));
      }
    });
  }

  return (
    <div className="mt-6 space-y-6">
      <div className="glass p-5">
        <h2 className="font-semibold">Conversation</h2>
        <ol className="mt-4 space-y-3">
          {comments.map((comment) => (
            <li
              key={comment.id}
              className={`max-w-[85%] rounded-2xl p-3 ${
                comment.author_type === "user"
                  ? "ml-auto bg-primary/10"
                  : "bg-muted/60"
              }`}
            >
              <p className="text-xs font-medium uppercase">
                {authorLabels[comment.author_type] ?? comment.author_type}
              </p>
              <p className="mt-1 whitespace-pre-wrap">{comment.message}</p>
            </li>
          ))}
        </ol>
        {workflowEnabled && (
          <form onSubmit={submitComment} className="mt-4 space-y-2">
            <label htmlFor="ticket-comment" className="font-medium">
              Reply
            </label>
            <textarea
              id="ticket-comment"
              value={message}
              onChange={(event) => setMessage(event.target.value)}
              className="w-full rounded-2xl border border-border/70 bg-background/60 p-3 backdrop-blur"
              rows={3}
            />
            <button className="v2-touch rounded-xl bg-primary px-5 py-2 text-primary-foreground shadow-md">
              Add reply
            </button>
          </form>
        )}
        {notice && <p className="mt-2 text-sm">{notice}</p>}
      </div>
      {workflowEnabled &&
        (status === "AI Resolving" || status === "Waiting for User") && (
          <button
            type="button"
            onClick={() =>
              startTransition(async () => {
                const result = await requestHuman(
                  ticketId,
                  "User requested human support."
                );
                setNotice(
                  "error" in result
                    ? result.error
                    : "A human has been requested."
                );
              })
            }
            className="glass-pill px-5 py-2"
          >
            I still need help from a person
          </button>
        )}
      {workflowEnabled && status === "Pending Verification" && (
        <div className="flex flex-wrap gap-3">
          <button
            type="button"
            onClick={() =>
              startTransition(async () => {
                const result = await verifyTicket(ticketId, true);
                setNotice(
                  "error" in result ? result.error : "Thanks for confirming."
                );
              })
            }
            className="v2-touch rounded-xl bg-primary px-5 py-2 text-primary-foreground shadow-md"
          >
            Yes, it&apos;s fixed
          </button>
          <button
            type="button"
            onClick={() =>
              startTransition(async () => {
                const result = await verifyTicket(ticketId, false);
                setNotice(
                  "error" in result ? result.error : "We&apos;ll keep helping."
                );
              })
            }
            className="glass-pill px-5 py-2"
          >
            No, still broken
          </button>
        </div>
      )}
    </div>
  );
}
