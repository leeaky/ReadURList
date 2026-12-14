import { cookies } from "next/headers";
import { AUTH_COOKIE, siteToken } from "./auth.ts";

/** Server actions can be posted to any path, so each one checks the cookie itself, as middleware.ts does. */
export async function requireAuth(): Promise<void> {
  const password = process.env.SITE_PASSWORD;
  const cookie = (await cookies()).get(AUTH_COOKIE)?.value;
  if (!password || cookie !== (await siteToken(password))) {
    throw new Error("Not signed in");
  }
}
