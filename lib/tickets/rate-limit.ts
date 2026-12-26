import { createResilientRateLimiter } from "@/lib/ai/rate-limit";

const WINDOW_MS = 10 * 60_000;
const requester = createResilientRateLimiter(
  { windowMs: WINDOW_MS, maxRequests: 20 },
  "ticket"
);
const staff = createResilientRateLimiter(
  { windowMs: WINDOW_MS, maxRequests: 60 },
  "staff-ticket"
);

export const TICKET_LIMIT_ERROR =
  "You've done that a lot in the last few minutes. Please wait 10 minutes and try again.";

/** 20 of each requester action per person in 10 minutes. */
export const allowRequesterAction = async (action: string, userId: string) =>
  (await requester.check(`${action}:${userId}`)).allowed;

/** 60 of each staff action per person in 10 minutes. */
export const allowStaffAction = async (action: string, userId: string) =>
  (await staff.check(`${action}:${userId}`)).allowed;
