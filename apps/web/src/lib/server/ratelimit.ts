import crypto from "node:crypto";

/** REQ-SEC-04: 5 sign-in requests per email per 15 minutes. */
export const LOGIN_RATE_LIMIT_MAX = 5;
export const LOGIN_RATE_LIMIT_WINDOW_MS = 15 * 60 * 1000;

export const PUBLIC_ADDRESS_RATE_LIMIT_MAX = 30;
export const PUBLIC_ADDRESS_RATE_LIMIT_WINDOW_MS = 60 * 1000;

export interface RateLimitOptions {
  maxRequests: number;
  windowMs: number;
  now?: () => number;
  /** Optional key normalization/hashing function (e.g. lowercase email or ephemeral HMAC of IP). */
  keyTransform?: (key: string) => string;
  /** Safety cap on tracked keys to prevent memory exhaustion. */
  maxBuckets?: number;
}

export interface RateLimitDecision {
  allowed: boolean;
  limit: number;
  remaining: number;
  retryAfterMs: number;
  resetAt: number;
}

/**
 * In-memory sliding-window rate limiter.
 * Stores only timestamps in volatile memory (never written to logs or SQLite).
 */
export class SlidingWindowRateLimiter {
  private readonly maxRequests: number;
  private readonly windowMs: number;
  private readonly now: () => number;
  private readonly keyTransform: (key: string) => string;
  private readonly maxBuckets: number;
  private readonly buckets = new Map<string, number[]>();

  constructor(options: RateLimitOptions) {
    if (!Number.isInteger(options.maxRequests) || options.maxRequests < 1) {
      throw new RangeError("maxRequests must be an integer >= 1");
    }
    if (!Number.isFinite(options.windowMs) || options.windowMs <= 0) {
      throw new RangeError("windowMs must be > 0");
    }
    this.maxRequests = options.maxRequests;
    this.windowMs = options.windowMs;
    this.now = options.now ?? (() => Date.now());
    this.keyTransform = options.keyTransform ?? ((k) => k);
    this.maxBuckets = options.maxBuckets ?? 10_000;
  }

  private pruneBucket(bucketKey: string, nowMs: number): number[] {
    const cutoff = nowMs - this.windowMs;
    const existing = this.buckets.get(bucketKey);
    if (!existing || existing.length === 0) {
      return [];
    }
    const active = existing.filter((ts) => ts > cutoff);
    if (active.length === 0) {
      this.buckets.delete(bucketKey);
    } else if (active.length !== existing.length) {
      this.buckets.set(bucketKey, active);
    }
    return active;
  }

  /**
   * Records a request attempt if within the sliding window budget and returns the decision.
   */
  check(rawKey: string): RateLimitDecision {
    const nowMs = this.now();
    const key = this.keyTransform(rawKey);
    const active = this.pruneBucket(key, nowMs);

    if (active.length >= this.maxRequests) {
      const oldest = active[0] ?? nowMs;
      const resetAt = oldest + this.windowMs;
      return {
        allowed: false,
        limit: this.maxRequests,
        remaining: 0,
        retryAfterMs: Math.max(0, resetAt - nowMs),
        resetAt,
      };
    }

    if (!this.buckets.has(key) && this.buckets.size >= this.maxBuckets) {
      this.prune();
      if (this.buckets.size >= this.maxBuckets) {
        const firstKey = this.buckets.keys().next().value;
        if (firstKey !== undefined) {
          this.buckets.delete(firstKey);
        }
      }
    }

    active.push(nowMs);
    this.buckets.set(key, active);

    const oldest = active[0] ?? nowMs;
    return {
      allowed: true,
      limit: this.maxRequests,
      remaining: Math.max(0, this.maxRequests - active.length),
      retryAfterMs: 0,
      resetAt: oldest + this.windowMs,
    };
  }

  /**
   * Inspects the current rate-limit state for `rawKey` without consuming a request slot.
   */
  peek(rawKey: string): RateLimitDecision {
    const nowMs = this.now();
    const key = this.keyTransform(rawKey);
    const active = this.pruneBucket(key, nowMs);
    const allowed = active.length < this.maxRequests;
    const oldest = active[0] ?? nowMs;
    const resetAt = active.length > 0 ? oldest + this.windowMs : nowMs + this.windowMs;

    return {
      allowed,
      limit: this.maxRequests,
      remaining: Math.max(0, this.maxRequests - active.length),
      retryAfterMs: allowed ? 0 : Math.max(0, resetAt - nowMs),
      resetAt,
    };
  }

  reset(rawKey: string): void {
    this.buckets.delete(this.keyTransform(rawKey));
  }

  clear(): void {
    this.buckets.clear();
  }

  prune(): number {
    const nowMs = this.now();
    let removed = 0;
    for (const key of [...this.buckets.keys()]) {
      const before = this.buckets.has(key);
      this.pruneBucket(key, nowMs);
      if (before && !this.buckets.has(key)) {
        removed += 1;
      }
    }
    return removed;
  }

  get bucketCount(): number {
    return this.buckets.size;
  }
}

/**
 * Rate limiter for staff magic-link sign-in requests: 5 per email per 15 min (REQ-SEC-04).
 */
export function createLoginRateLimiter(options?: {
  maxRequests?: number;
  windowMs?: number;
  now?: () => number;
}): SlidingWindowRateLimiter {
  return new SlidingWindowRateLimiter({
    maxRequests: options?.maxRequests ?? LOGIN_RATE_LIMIT_MAX,
    windowMs: options?.windowMs ?? LOGIN_RATE_LIMIT_WINDOW_MS,
    now: options?.now,
    keyTransform: (email) => email.trim().toLowerCase(),
  });
}

/**
 * Rate limiter for public address check (`GET /api/public/address`).
 * Hashes client identifiers with an ephemeral per-process secret so raw IPs are never stored or logged
 * (`technical-architecture.md` §8).
 */
export function createPublicAddressRateLimiter(options?: {
  maxRequests?: number;
  windowMs?: number;
  now?: () => number;
}): SlidingWindowRateLimiter {
  const ephemeralSalt = crypto.randomBytes(32);
  return new SlidingWindowRateLimiter({
    maxRequests: options?.maxRequests ?? PUBLIC_ADDRESS_RATE_LIMIT_MAX,
    windowMs: options?.windowMs ?? PUBLIC_ADDRESS_RATE_LIMIT_WINDOW_MS,
    now: options?.now,
    keyTransform: (clientId) =>
      crypto.createHmac("sha256", ephemeralSalt).update(clientId, "utf8").digest("hex"),
  });
}
