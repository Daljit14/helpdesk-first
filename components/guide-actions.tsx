"use client";

import Link from "next/link";
import { useState, useTransition } from "react";
import { Bookmark, ThumbsDown, ThumbsUp } from "lucide-react";
import type { User } from "@supabase/supabase-js";
import { toggleBookmark, rateGuide } from "@/app/actions/guides";
import { TicketForm } from "@/components/ticket-form";
import { Button } from "@/components/ui/button";
import { buttonVariants } from "@/lib/button-variants";
import { cn } from "@/lib/utils";
import { ratingSummary } from "@/lib/ratings-label";

type GuideActionsProps = {
  issueId: string;
  user: User | null;
  initialBookmarked: boolean;
  initialVote: "up" | "down" | null;
  initialTotals: { up: number; down: number };
  workflowEnabled?: boolean;
  secureAttachmentsEnabled?: boolean;
};

export function GuideActions({
  issueId,
  user,
  initialBookmarked,
  initialVote,
  initialTotals,
  workflowEnabled = false,
  secureAttachmentsEnabled = false,
}: GuideActionsProps) {
  const [bookmarked, setBookmarked] = useState(initialBookmarked);
  const [vote, setVote] = useState(initialVote);
  const [totals, setTotals] = useState(initialTotals);
  const [showTicket, setShowTicket] = useState(false);
  const [isPending, startTransition] = useTransition();
  // Which control the person just pressed, and a counter that remounts its
  // icon so the little fill / pop animation plays once per press (and not
  // on page load for an already-saved guide).
  const [pressed, setPressed] = useState<{
    target: "bookmark" | "up" | "down";
    count: number;
  } | null>(null);
  const loginHref = `/login?next=${encodeURIComponent(`/issues/${issueId}`)}`;
  const summary = ratingSummary(totals);

  function markPressed(target: "bookmark" | "up" | "down") {
    setPressed((current) => ({ target, count: (current?.count ?? 0) + 1 }));
  }

  function popKey(target: "bookmark" | "up" | "down") {
    return pressed?.target === target ? `${target}-${pressed.count}` : target;
  }

  function handleBookmark() {
    if (!user) return;
    const next = !bookmarked;
    setBookmarked(next);
    markPressed("bookmark");
    startTransition(async () => {
      const result = await toggleBookmark(issueId);
      if ("error" in result) setBookmarked(!next);
      else setBookmarked(result.bookmarked);
    });
  }

  function handleVote(nextVote: "up" | "down") {
    if (!user) return;
    const previous = vote;
    const next = nextVote;
    setVote(next);
    markPressed(nextVote);
    setTotals((current) => ({
      up: current.up + (next === "up" ? 1 : 0) - (previous === "up" ? 1 : 0),
      down:
        current.down +
        (next === "down" ? 1 : 0) -
        (previous === "down" ? 1 : 0),
    }));
    startTransition(async () => {
      const result = await rateGuide(issueId, next);
      if ("error" in result) {
        setVote(previous);
        setTotals(initialTotals);
      }
    });
  }

  return (
    <div className="glass mt-8 space-y-4 p-5">
      <div className="flex flex-wrap gap-3">
        {user ? (
          <Button
            type="button"
            variant={bookmarked ? "default" : "outline"}
            aria-pressed={bookmarked}
            onClick={handleBookmark}
            disabled={isPending}
          >
            <span
              key={popKey("bookmark")}
              aria-hidden="true"
              className="hf-liquid mr-2"
              data-filled={bookmarked || undefined}
              data-pop={
                (pressed?.target === "bookmark" && bookmarked) || undefined
              }
            >
              <Bookmark className="h-4 w-4" />
              <Bookmark className="hf-liquid-fill h-4 w-4 fill-current" />
            </span>
            {bookmarked ? "Bookmarked" : "Bookmark"}
          </Button>
        ) : (
          <Link
            href={loginHref}
            className={cn(buttonVariants({ variant: "outline" }))}
          >
            <Bookmark className="mr-2 h-4 w-4" />
            Log in to bookmark
          </Link>
        )}
        <div className="flex items-center gap-2" aria-label="Guide ratings">
          {user ? (
            <>
              <Button
                type="button"
                variant={vote === "up" ? "default" : "outline"}
                aria-label={`Helpful, ${totals.up} votes`}
                aria-pressed={vote === "up"}
                onClick={() => handleVote("up")}
                disabled={isPending}
              >
                <ThumbsUp
                  key={popKey("up")}
                  className="mr-2 h-4 w-4"
                  data-pop={
                    (pressed?.target === "up" && vote === "up") || undefined
                  }
                />
                {totals.up}
              </Button>
              <span className="text-sm text-muted-foreground">
                {summary.summary}
              </span>
              <Button
                type="button"
                variant={vote === "down" ? "destructive" : "outline"}
                aria-label={`Not helpful, ${totals.down} votes`}
                aria-pressed={vote === "down"}
                onClick={() => handleVote("down")}
                disabled={isPending}
              >
                <ThumbsDown
                  key={popKey("down")}
                  className="mr-2 h-4 w-4"
                  data-pop={
                    (pressed?.target === "down" && vote === "down") || undefined
                  }
                />
                {totals.down}
              </Button>
            </>
          ) : (
            <>
              <Link
                href={loginHref}
                className={cn(buttonVariants({ variant: "ghost" }))}
              >
                {summary.buttonLabel}
              </Link>
              <p className="text-sm text-muted-foreground">{summary.summary}</p>
            </>
          )}
        </div>
        {user ? (
          <Button
            type="button"
            variant="outline"
            onClick={() => setShowTicket((open) => !open)}
          >
            Submit a ticket to IT
          </Button>
        ) : (
          <Link
            href={loginHref}
            className={cn(buttonVariants({ variant: "outline" }))}
          >
            Submit a ticket to IT
          </Link>
        )}
      </div>
      {showTicket && user && (
        <TicketForm
          issueId={issueId}
          userId={user.id}
          workflowEnabled={workflowEnabled}
          secureAttachmentsEnabled={secureAttachmentsEnabled}
        />
      )}
    </div>
  );
}
