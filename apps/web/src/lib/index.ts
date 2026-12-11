import { ENGINE_VERSION } from "@deviation/engine";

export const APP_TITLE = "Déviation — Château-Landon";

export function getAppBanner(): string {
  return `${APP_TITLE} (moteur ${ENGINE_VERSION})`;
}
