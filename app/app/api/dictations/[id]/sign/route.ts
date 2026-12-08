import { NextResponse } from "next/server";
import { requireDictationAccess } from "@/lib/auth";
import { blockingIssues } from "@/lib/checks";
import { errorResponse, readJsonBody } from "@/lib/http";
import { updateDictation } from "@/lib/store";

/** POST /api/dictations/<id>/sign {acknowledged}: the clinician signs. Open problems must be acknowledged. */
export async function POST(request: Request, ctx: RouteContext<"/api/dictations/[id]/sign">) {
  const access = await requireDictationAccess((await ctx.params).id, true);
  if (access instanceof NextResponse) return access;
  const d = access.dictation;
  const result = d.draft.result;
  if (!result) return errorResponse({ title: "No note yet", message: "Format the dictation first." }, 409);
  if (d.signed) return NextResponse.json({ dictation: d });
  const open = blockingIssues(result.issues).length + result.issues.filter((i) => i.note).length;
  const body = await readJsonBody(request);
  if (open && body?.acknowledged !== true) return errorResponse({ title: "Read the flagged items", message: `There ${open === 1 ? "is 1 item" : `are ${open} items`} to check. Tick the box to confirm you read them.` }, 409);
  const saved = await updateDictation(d.id, (x) => {
    x.signed = { by: `${access.user.name}${x.provider.credentials ? `, ${x.provider.credentials}` : ""}`, at: new Date().toISOString(), acknowledgedIssues: open };
  });
  return NextResponse.json({ dictation: saved });
}
