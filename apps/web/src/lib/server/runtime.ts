import crypto from "node:crypto";
import { getDatabase, users, type AppDatabase } from "./db/index.js";
import { seedDatabase } from "./db/seed.js";
import { createSmtpMailer, type Mailer } from "./email.js";
import {
  createLoginRateLimiter,
  createPublicAddressRateLimiter,
  type SlidingWindowRateLimiter,
} from "./ratelimit.js";

export interface PipelineRunResult {
  started: boolean;
  buildId: string;
  at: string;
  message: string;
}

export type PipelineRunner = () => Promise<PipelineRunResult>;

export interface ServerRuntime {
  db: AppDatabase;
  mailer: Mailer;
  csrfSecret: string;
  loginRateLimiter: SlidingWindowRateLimiter;
  publicAddressRateLimiter: SlidingWindowRateLimiter;
  isProduction: boolean;
  baseUrl: string;
  dataDir?: string;
  now: () => Date;
  pipelineRunner: PipelineRunner;
  lastAutoSyncMs: number;
}

const EPHEMERAL_CSRF_SECRET = crypto.randomBytes(32).toString("hex");

let activeRuntime: ServerRuntime | null = null;

function createDefaultRuntime(): ServerRuntime {
  const handle = getDatabase();
  const isProduction = process.env.NODE_ENV === "production";
  const shouldAutoSeed =
    process.env.AUTO_SEED !== "false" &&
    (!isProduction || process.env.VERCEL === "1" || process.env.AUTO_SEED === "true");
  if (shouldAutoSeed) {
    const existingUser = handle.db.select({ id: users.id }).from(users).limit(1).get();
    if (!existingUser) {
      seedDatabase(handle.db);
    }
  }
  const baseUrl =
    process.env.APP_BASE_URL ??
    (process.env.VERCEL_URL ? `https://${process.env.VERCEL_URL}` : "http://localhost:5173");

  return {
    db: handle.db,
    mailer: createSmtpMailer(),
    csrfSecret: process.env.CSRF_SECRET || EPHEMERAL_CSRF_SECRET,
    loginRateLimiter: createLoginRateLimiter(),
    publicAddressRateLimiter: createPublicAddressRateLimiter(),
    isProduction,
    baseUrl,
    dataDir: process.env.DATA_DIR || undefined,
    now: () => new Date(),
    pipelineRunner: async () => ({
      started: true,
      buildId: new Date().toISOString(),
      at: new Date().toISOString(),
      message: "Actualisation des données planifiée.",
    }),
    lastAutoSyncMs: 0,
  };
}

export function getServerRuntime(): ServerRuntime {
  if (!activeRuntime) {
    activeRuntime = createDefaultRuntime();
  }
  return activeRuntime;
}

export function setServerRuntime(
  overrides: Partial<ServerRuntime> & { db: AppDatabase },
): ServerRuntime {
  const runtime: ServerRuntime = {
    db: overrides.db,
    mailer: overrides.mailer ?? createSmtpMailer(),
    csrfSecret: overrides.csrfSecret ?? EPHEMERAL_CSRF_SECRET,
    loginRateLimiter: overrides.loginRateLimiter ?? createLoginRateLimiter(),
    publicAddressRateLimiter:
      overrides.publicAddressRateLimiter ?? createPublicAddressRateLimiter(),
    isProduction: overrides.isProduction ?? false,
    baseUrl: overrides.baseUrl ?? "http://localhost:5173",
    dataDir: overrides.dataDir,
    now: overrides.now ?? (() => new Date()),
    pipelineRunner:
      overrides.pipelineRunner ??
      (async () => ({
        started: true,
        buildId: (overrides.now?.() ?? new Date()).toISOString(),
        at: (overrides.now?.() ?? new Date()).toISOString(),
        message: "Actualisation des données terminée.",
      })),
    lastAutoSyncMs: overrides.lastAutoSyncMs ?? 0,
  };
  activeRuntime = runtime;
  return runtime;
}

export function resetServerRuntime(): void {
  activeRuntime = null;
}
