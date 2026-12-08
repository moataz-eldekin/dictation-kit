import { NextResponse } from "next/server";
import { requireDictationAccess } from "@/lib/auth";
import { deleteDictation } from "@/lib/store";

export async function GET(_request: Request, ctx: RouteContext<"/api/dictations/[id]">) {
  const access = await requireDictationAccess((await ctx.params).id);
  if (access instanceof NextResponse) return access;
  return NextResponse.json({ dictation: access.dictation });
}

export async function DELETE(_request: Request, ctx: RouteContext<"/api/dictations/[id]">) {
  const access = await requireDictationAccess((await ctx.params).id, true);
  if (access instanceof NextResponse) return access;
  await deleteDictation(access.dictation.id);
  return new NextResponse(null, { status: 204 });
}
