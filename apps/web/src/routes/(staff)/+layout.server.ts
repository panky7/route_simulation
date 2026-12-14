import { redirect } from "@sveltejs/kit";
import { authorize } from "$lib/server/permissions.js";
import type { LayoutServerLoad } from "./$types";

export const load: LayoutServerLoad = async ({ locals, url }) => {
  const isStaffAppRoute = url.pathname.startsWith("/app/");
  const isDemoRoute = url.pathname === "/app/evenements/demo";

  if (isStaffAppRoute && !isDemoRoute && !locals.user) {
    const next = `${url.pathname}${url.search}`;
    throw redirect(303, `/connexion?next=${encodeURIComponent(next)}`);
  }

  return {
    user: locals.user,
    csrfToken: locals.csrfToken,
    canCreate: authorize(locals.user, "event.create"),
    canApprove: authorize(locals.user, "event.transition.valide"),
    canPublish: authorize(locals.user, "event.transition.publie"),
    canManageSettings: authorize(locals.user, "settings.manage"),
  };
};
