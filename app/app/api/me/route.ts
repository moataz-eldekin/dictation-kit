import { NextResponse } from "next/server";
import { requireApiUser } from "@/lib/auth";
import { errorResponse, readJsonBody } from "@/lib/http";
import { setWordBoost } from "@/lib/store";

/** PATCH /api/me {wordBoost: string[]}: the clinician's own words to boost. */
export async function PATCH(request: Request) {
  const user = await requireApiUser("provider");
  if (user instanceof NextResponse) return user;
  const body = await readJsonBody(request);
  const words = parseWordBoost(body?.wordBoost);
  if ("error" in words) return errorResponse({ title: "Check the list", message: words.error });
  const provider = await setWordBoost(user.id, words.value);
  return NextResponse.json({ provider });
}

export function parseWordBoost(raw: unknown): { value: string[] } | { error: string } {
  const list = (Array.isArray(raw) ? raw : String(raw ?? "").split(/[\n,]/)).map((w) => String(w).trim()).filter(Boolean);
  const unique = [...new Set(list)];
  if (unique.length > 100) return { error: "Boost at most 100 words." };
  if (unique.some((w) => w.length > 60)) return { error: "Each boosted word or phrase can be at most 60 characters." };
  return { value: unique };
}
