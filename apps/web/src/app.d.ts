import type { AppDatabase, UserRow } from "./lib/server/db/index.js";

declare global {
  namespace App {
    interface Locals {
      db: AppDatabase;
      user: UserRow | null;
      sessionId: string | null;
      csrfToken: string | null;
    }
  }
}

export {};
