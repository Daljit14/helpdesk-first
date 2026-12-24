import { UpstashRateLimiter } from "./upstash-rate-limiter";

export type RateLimitCheck = {
  allowed: boolean;
  retryAfter?: number;
  reason?: string;
};

export interface RateLimiter {
  check(identifier: string): Promise<RateLimitCheck>;
}

export type RateLimitConfig = {
  windowMs: number;
  maxRequests: number;
};

export function getRateLimitConfig(): RateLimitConfig {
  const parsedWindow = parseInt(
    process.env.HELP_DESK_AI_RATE_LIMIT_WINDOW_MS ?? "60000",
    10
  );
  const parsedMax = parseInt(
    process.env.HELP_DESK_AI_RATE_LIMIT_MAX ?? "30",
    10
  );

  return {
    windowMs:
      Number.isNaN(parsedWindow) || parsedWindow <= 0 ? 60000 : parsedWindow,
    maxRequests: Number.isNaN(parsedMax) || parsedMax <= 0 ? 30 : parsedMax,
  };
}

export class MemoryRateLimiter implements RateLimiter {
  private readonly store = new Map<string, number[]>();
  private readonly config: RateLimitConfig;

  constructor(config?: Partial<RateLimitConfig>) {
    this.config = { ...getRateLimitConfig(), ...config };
  }

  async check(identifier: string): Promise<RateLimitCheck> {
    const now = Date.now();
    const windowStart = now - this.config.windowMs;

    const timestamps = this.store.get(identifier) ?? [];
    const recent = timestamps.filter((t) => t > windowStart);

    if (recent.length >= this.config.maxRequests) {
      const oldest = recent[0] ?? now;
      const retryAfter = Math.ceil(
        (oldest + this.config.windowMs - now) / 1000
      );
      this.store.set(identifier, recent);
      return {
        allowed: false,
        retryAfter,
        reason: "Too many requests. Please wait before trying again.",
      };
    }

    recent.push(now);
    this.store.set(identifier, recent);
    return { allowed: true };
  }
}

export class DisabledRateLimiter implements RateLimiter {
  async check(): Promise<RateLimitCheck> {
    return { allowed: true };
  }
}

export type RateLimiterKind =
  "memory" | "disabled" | "external" | "upstash" | null;

export function getRateLimiterKind(): RateLimiterKind {
  const env = process.env.HELP_DESK_AI_RATE_LIMIT_PROVIDER;
  if (env === "memory") return "memory";
  if (env === "disabled") return "disabled";
  if (env === "upstash") return "upstash";
  if (env === "external") return "external";
  return null;
}

export function getRateLimiter(): RateLimiter | null {
  const kind = getRateLimiterKind();

  if (kind === "disabled") {
    return new DisabledRateLimiter();
  }

  if (kind === "external") {
    // Trusts an upstream managed rate limiter such as AWS WAF.
    return new DisabledRateLimiter();
  }

  if (kind === "upstash") {
    return new UpstashRateLimiter(getRateLimitConfig());
  }

  if (kind === "memory") {
    return new MemoryRateLimiter();
  }

  // Auto-select a safe in-memory limiter for tests and preview environments.
  // Production must explicitly configure a managed rate limiter.
  if (
    process.env.NODE_ENV === "test" ||
    process.env.AMPLIFY_ENVIRONMENT_NAME === "preview" ||
    process.env.CI === "true"
  ) {
    return new MemoryRateLimiter();
  }

  return null;
}

function hasUpstashConfig(): boolean {
  return Boolean(
    process.env.UPSTASH_REDIS_REST_URL && process.env.UPSTASH_REDIS_REST_TOKEN
  );
}

export function createRateLimiter(
  config: RateLimitConfig,
  keyPrefix: string
): RateLimiter {
  if (getRateLimiterKind() === "upstash" && hasUpstashConfig()) {
    return new UpstashRateLimiter(config, `helpdesk-first:${keyPrefix}`);
  }
  return new MemoryRateLimiter(config);
}

// Amplify appends to x-forwarded-for and does not check what the client sent,
// so the first entry can be forged. The visitor's address is the fourth from
// the end (@aws-amplifygen3/adapter-nodejs README).
const AMPLIFY_CLIENT_POSITION = 4;

export function clientIpFromForwarded(forwarded: string | null): string {
  const entries = (forwarded ?? "").split(",").map((entry) => entry.trim());
  const entry = process.env.AMPLIFY_DEPLOYMENT_ID
    ? entries[entries.length - AMPLIFY_CLIENT_POSITION]
    : entries[0];
  return entry || "unknown";
}

export function getClientIp(request: Request): string {
  const headers = request.headers;
  const forwarded = headers.get("x-forwarded-for");
  if (forwarded || process.env.AMPLIFY_DEPLOYMENT_ID) {
    return clientIpFromForwarded(forwarded);
  }
  const realIp = headers.get("x-real-ip");
  if (realIp) return realIp;
  const cfIp = headers.get("cf-connecting-ip");
  if (cfIp) return cfIp;
  return "unknown";
}

export async function checkRateLimit(
  request: Request,
  limiter: RateLimiter | null
): Promise<RateLimitCheck> {
  if (!limiter) {
    return {
      allowed: false,
      reason: "Rate limiting is not configured for the AI endpoint.",
    };
  }

  const identifier = getClientIp(request);
  return limiter.check(identifier);
}
