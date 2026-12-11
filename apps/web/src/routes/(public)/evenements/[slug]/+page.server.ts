import { error } from "@sveltejs/kit";
import {
  evaluatePublicAddress,
  loadCurrentAddresses,
  loadCurrentNetwork,
  type PublicAddressCheckResult,
} from "../../../../lib/server/network-data.js";
import { getPublicEventBySlug } from "../../../../lib/server/public-events.js";
import { getServerRuntime } from "../../../../lib/server/runtime.js";
import type { PageServerLoad } from "./$types.js";

export const load: PageServerLoad = async ({ params, url }) => {
  const runtime = getServerRuntime();
  const resolved = getPublicEventBySlug(runtime.db, params.slug, {
    now: runtime.now(),
    dataDir: runtime.dataDir,
  });

  if (!resolved) {
    throw error(404, "Événement public introuvable.");
  }

  // Progressive enhancement: support no-JS SSR address check via ?adresse=...
  const initialQuery = (url.searchParams.get("adresse") ?? "").trim();
  let initialAddressCheck: PublicAddressCheckResult | null = null;
  if (initialQuery.length >= 2) {
    initialAddressCheck = evaluatePublicAddress({
      query: initialQuery,
      addresses: loadCurrentAddresses(runtime.dataDir),
      network: loadCurrentNetwork(runtime.dataDir),
      closures: resolved.publicEvent.status === "annule" ? [] : resolved.closures,
      analysis: resolved.publicEvent.status === "annule" ? null : resolved.analysis,
    });
  }

  const origin = (runtime.baseUrl || url.origin).replace(/\/+$/, "");
  return {
    event: resolved.publicEvent,
    staticMapSvg: resolved.staticMapSvg,
    publicPhone: resolved.publicPhone,
    canonicalUrl: `${origin}/evenements/${resolved.publicEvent.slug}`,
    ogImageUrl: `${origin}${resolved.publicEvent.mapImageUrl}`,
    initialQuery,
    initialAddressCheck,
  };
};
