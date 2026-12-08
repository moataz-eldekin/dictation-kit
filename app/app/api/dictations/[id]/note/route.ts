import { NextResponse } from "next/server";
import { requireDictationAccess } from "@/lib/auth";
import { runChecks } from "@/lib/checks";
import { errorResponse, readJsonBody } from "@/lib/http";
import { getCheckRules } from "@/lib/rules";
import { updateDictation } from "@/lib/store";
import type { NoteSection } from "@/lib/types";

/** PUT /api/dictations/<id>/note {sections: [{key, text}]}: the clinician's edits. The checks run again. */
export async function PUT(request: Request, ctx: RouteContext<"/api/dictations/[id]/note">) {
  const access = await requireDictationAccess((await ctx.params).id, true);
  if (access instanceof NextResponse) return access;
  const d = access.dictation;
  if (d.signed) return errorResponse({ title: "Already signed", message: "A signed note cannot be edited." }, 409);
  const current = d.draft.result;
  if (!current) return errorResponse({ title: "No note yet", message: "Format the dictation first." }, 409);
  const body = await readJsonBody(request);
  const edits = Array.isArray(body?.sections) ? (body.sections as Array<{ key?: unknown; text?: unknown }>) : null;
  if (!edits) return errorResponse({ title: "Check the note", message: "Send the sections to save." });
  const sections: NoteSection[] = current.sections.map((s) => {
    const e = edits.find((x) => x.key === s.key);
    if (!e || typeof e.text !== "string") return s;
    const text = e.text.replace(/\r\n/g, "\n").slice(0, 20_000);
    return text === s.text ? s : { ...s, text, edited: true };
  });
  const { checks, issues } = runChecks(d.filed, sections, getCheckRules());
  const saved = await updateDictation(d.id, (x) => {
    if (x.draft.result) x.draft.result = { ...x.draft.result, sections, checks, issues };
  });
  return NextResponse.json({ dictation: saved });
}
