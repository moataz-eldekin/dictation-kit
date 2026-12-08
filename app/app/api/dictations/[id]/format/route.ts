import { NextResponse } from "next/server";
import { requireDictationAccess } from "@/lib/auth";
import { errorResponse, readJsonBody } from "@/lib/http";
import { formatDictation } from "@/lib/note";
import { sampleDemoNote } from "@/lib/samples";
import { updateDictation } from "@/lib/store";
import { SullyError } from "@/lib/sully";

export const maxDuration = 120;

/** POST /api/dictations/<id>/format {mode: "keep"|"clean"}: build the note and run the checks. */
export async function POST(request: Request, ctx: RouteContext<"/api/dictations/[id]/format">) {
  const access = await requireDictationAccess((await ctx.params).id, true);
  if (access instanceof NextResponse) return access;
  const d = access.dictation;
  if (d.signed) return errorResponse({ title: "Already signed", message: "This note is signed. Start a new dictation to change it." }, 409);
  if (d.draft.status === "running") return errorResponse({ title: "Already formatting", message: "Wait for the current run to finish." }, 409);
  const body = await readJsonBody(request);
  const mode = body?.mode === "clean" ? "clean" : "keep";

  await updateDictation(d.id, (x) => {
    x.draft = { status: "running", startedAt: new Date().toISOString(), progress: mode === "clean" ? "Sully Note Generation is cleaning up the note" : "Filing your words" };
  });
  try {
    const demoNote = d.demo && d.sample ? await sampleDemoNote(d.sample) : undefined;
    const { draft, calls } = await formatDictation(d, mode, demoNote);
    const saved = await updateDictation(d.id, (x) => {
      x.draft = { status: "done", startedAt: x.draft.startedAt, finishedAt: new Date().toISOString(), result: draft };
      x.calls.push(...calls);
    });
    return NextResponse.json({ dictation: saved });
  } catch (err) {
    const appError = err instanceof SullyError ? err.appError : { title: "Formatting failed", message: err instanceof Error ? err.message : String(err) };
    const saved = await updateDictation(d.id, (x) => {
      x.draft = { status: "error", startedAt: x.draft.startedAt, finishedAt: new Date().toISOString(), error: appError, result: x.draft.result };
      if (err instanceof SullyError) x.calls.push(err.call);
    });
    return NextResponse.json({ error: appError, dictation: saved }, { status: 502 });
  }
}
