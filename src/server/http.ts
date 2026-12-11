import { getEveryAppUser, isAdmin } from "@every-app/sdk/server";
import { env } from "cloudflare:workers";
import type { EveryAppUser } from "@every-app/sdk/server";

/** The member behind a request to a server route, or the response refusing it. */
export async function member(request: Request): Promise<EveryAppUser | Response> {
  const user = await getEveryAppUser(request, env);
  if (!user) return Response.json({ error: "Not signed in" }, { status: 401 });
  return user;
}

export async function admin(request: Request): Promise<EveryAppUser | Response> {
  const user = await member(request);
  if (user instanceof Response) return user;
  if (!isAdmin(user)) return Response.json({ error: "Admins only" }, { status: 403 });
  return user;
}

export const notFound = () => Response.json({ error: "Not found" }, { status: 404 });

export function isUuid(value: string): boolean {
  return /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value);
}
