/**
 * Who is logged in, and what they may do.
 *   admin:    manages clinician accounts, sees every dictation (read-only)
 *   provider: a clinician: dictates, reviews and signs notes, and sees only their own
 */
import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { NextResponse } from "next/server";
import { readSessionToken, SESSION_COOKIE } from "./session";
import { getUser, getDictation } from "./store";
import type { Dictation, Role, User } from "./types";

export async function getCurrentUser(): Promise<User | null> {
  const id = readSessionToken((await cookies()).get(SESSION_COOKIE)?.value);
  return id ? ((await getUser(id)) ?? null) : null;
}

/** For pages: redirect to /login (or home) unless the user has the role. */
export async function requirePageUser(role?: Role): Promise<User> {
  const user = await getCurrentUser();
  if (!user) redirect("/login");
  if (role && user.role !== role) redirect("/");
  return user;
}

/** For API routes: returns the user, or a 401/403 response to send back. */
export async function requireApiUser(role?: Role): Promise<User | NextResponse> {
  const user = await getCurrentUser();
  if (!user) {
    return NextResponse.json({ error: { title: "Please log in", message: "Your session has ended. Log in again." } }, { status: 401 });
  }
  if (role && user.role !== role) {
    return NextResponse.json(
      { error: { title: "Not allowed", message: role === "admin" ? "Only the admin can do this." : "Only clinicians can dictate." } },
      { status: 403 },
    );
  }
  return user;
}

export function canView(user: User, d: Dictation): boolean {
  return user.role === "admin" || d.provider.id === user.id;
}

/**
 * Loads a dictation for an API route. Someone else's dictation is reported as not found.
 * With `write`, only the clinician who dictated it may continue (the admin is read-only).
 */
export async function requireDictationAccess(id: string, write = false): Promise<{ user: User; dictation: Dictation } | NextResponse> {
  const user = await requireApiUser();
  if (user instanceof NextResponse) return user;
  const dictation = await getDictation(id);
  if (!dictation || !canView(user, dictation)) {
    return NextResponse.json({ error: { title: "Not found", message: "That dictation does not exist." } }, { status: 404 });
  }
  if (write && dictation.provider.id !== user.id) {
    return NextResponse.json({ error: { title: "Read only", message: "Only the clinician who dictated this can change it." } }, { status: 403 });
  }
  return { user, dictation };
}
