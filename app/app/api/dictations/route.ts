import { randomUUID } from "node:crypto";
import { NextResponse } from "next/server";
import { requireApiUser } from "@/lib/auth";
import { fileDictation } from "@/lib/commands";
import { isDemoMode, MAX_UPLOAD_BYTES, PRICES, TRANSCRIBE_WAIT_MS } from "@/lib/config";
import { errorResponse } from "@/lib/http";
import { getCheckRules, getTemplates } from "@/lib/rules";
import { getSample, sampleStream } from "@/lib/samples";
import { getProvider, saveDictation } from "@/lib/store";
import { streamCall, type StreamSession } from "@/lib/stream";
import { SullyError, transcribeUpload } from "@/lib/sully";
import { isTemplateKey } from "@/lib/templates-core";
import type { ApiCall, Dictation, Segment, TemplateKey } from "@/lib/types";

export const maxDuration = 300;

const day = (v: unknown) => {
  const s = String(v ?? "").trim();
  return /^\d{4}-\d{2}-\d{2}$/.test(s) ? s : undefined;
};

/** Keeps only the fields the app uses, with sane limits. */
function cleanSegments(raw: unknown): Segment[] | null {
  if (!Array.isArray(raw) || raw.length > 20_000) return null;
  const out: Segment[] = [];
  for (const s of raw) {
    if (!s || typeof s !== "object") return null;
    const seg = s as Record<string, unknown>;
    const text = String(seg.text ?? "").slice(0, 5_000);
    const words = Array.isArray(seg.words)
      ? seg.words.slice(0, 500).map((w) => {
          const r = (w ?? {}) as Record<string, unknown>;
          const num = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? v : undefined);
          return { w: String(r.w ?? "").slice(0, 80), c: num(r.c), start: num(r.start), end: num(r.end) };
        })
      : [];
    if (text.trim() || words.length) out.push({ text, start: typeof seg.start === "number" ? seg.start : undefined, end: typeof seg.end === "number" ? seg.end : undefined, words: words.filter((w) => w.w) });
  }
  return out;
}

/**
 * POST /api/dictations: save a dictation (clinicians only) and file it with the spoken commands.
 *   JSON {source: "live"|"sample", sample?, patientName, dob?, template, segments, seconds, tokenCall?, session}
 *        what the browser heard from Sully Streaming
 *   JSON {source: "saved", sample}   a sample's saved Streaming result (demo mode, $0)
 *   multipart: audio + patientName, dob?, template   an uploaded recording, sent to Sully Transcription
 */
export async function POST(request: Request) {
  const user = await requireApiUser("provider");
  if (user instanceof NextResponse) return user;
  const provider = await getProvider(user.id);
  if (!provider) return errorResponse({ title: "Not allowed", message: "Only clinicians can dictate." }, 403);

  const demo = isDemoMode();
  let fields: Record<string, unknown> = {};
  let segments: Segment[] = [];
  let seconds = 0;
  let source: Dictation["source"] = "live";
  let sourceName = "";
  let sample: string | undefined;
  const calls: ApiCall[] = [];

  try {
    const type = request.headers.get("content-type") ?? "";
    if (type.includes("multipart/form-data")) {
      const form = await request.formData();
      fields = Object.fromEntries([...form.entries()].filter(([, v]) => typeof v === "string"));
      const file = form.get("audio");
      if (!file || typeof file === "string" || !file.size) return errorResponse({ title: "No recording", message: "Choose an audio file first." });
      if (file.size > MAX_UPLOAD_BYTES) return errorResponse({ title: "File too large", message: `Recordings can be at most ${MAX_UPLOAD_BYTES / 1024 / 1024} MB.` });
      if (demo) return errorResponse({ title: "Demo mode", message: "Uploads go to Sully Transcription, which needs your keys in .env.local." }, 400);
      const { result, calls: made } = await transcribeUpload(Buffer.from(await file.arrayBuffer()), file.name, file.type, TRANSCRIBE_WAIT_MS);
      const ch = result.result?.channels?.[0];
      const words = (ch?.words ?? []).map((w) => ({ w: w.punctuated_word ?? w.word, c: w.confidence, start: w.start, end: w.end }));
      seconds = words.length ? Math.max(...words.map((w) => w.end ?? 0)) : 0;
      // The paid call is the create; cost is by audio length.
      made[0].cost = (seconds / 3600) * PRICES.transcriptionPerHour;
      made[0].audioSeconds = seconds;
      calls.push(...made);
      segments = [{ text: ch?.transcript ?? "", words }];
      source = "upload";
      sourceName = `Uploaded file: ${file.name.slice(0, 120)}`;
    } else {
      fields = ((await request.json().catch(() => null)) as Record<string, unknown>) ?? {};
      if (fields.source === "saved") {
        const meta = await getSample(String(fields.sample ?? ""));
        const saved = meta ? await sampleStream(meta.slug) : undefined;
        if (!meta || !saved) return errorResponse({ title: "Not found", message: "That sample has no saved result." }, 404);
        fields = { ...fields, patientName: meta.patient.name, dob: meta.patient.dob, template: meta.template };
        segments = saved.segments;
        seconds = saved.seconds;
        source = "sample";
        sample = meta.slug;
        sourceName = `Sample: ${meta.title} (saved Streaming result)`;
        calls.push(streamCall("Sully Streaming (saved sample result)", seconds, segments, { wordBoost: (saved as { wordBoost?: string[] }).wordBoost }, true));
      } else {
        const cleaned = cleanSegments(fields.segments);
        if (!cleaned) return errorResponse({ title: "Check the dictation", message: "The transcript was not in the expected shape." });
        if (!cleaned.length) return errorResponse({ title: "Nothing heard", message: "Sully did not hear any words. Check the microphone and try again." });
        segments = cleaned;
        seconds = Math.max(0, Math.min(7_200, Number(fields.seconds) || 0));
        source = fields.source === "sample" ? "sample" : "live";
        if (source === "sample") {
          const meta = await getSample(String(fields.sample ?? ""));
          sample = meta?.slug;
          sourceName = meta ? `Sample: ${meta.title} (streamed live)` : "Sample recording (streamed live)";
        } else sourceName = "Live dictation";
        const tokenCall = fields.tokenCall as ApiCall | undefined;
        if (tokenCall && typeof tokenCall === "object" && typeof tokenCall.path === "string") calls.push({ ...tokenCall, id: randomUUID() });
        calls.push(streamCall(source === "sample" ? "Sully Streaming (sample recording)" : "Sully Streaming (microphone)", seconds, segments, (fields.session ?? {}) as StreamSession, false));
      }
    }
  } catch (err) {
    if (err instanceof SullyError) return NextResponse.json({ error: err.appError, call: err.call }, { status: 502 });
    return errorResponse({ title: "Could not read the dictation", message: err instanceof Error ? err.message : String(err) });
  }

  const name = String(fields.patientName ?? "").trim().slice(0, 120);
  if (!name) return errorResponse({ title: "Check the form", message: "Add the patient's name." });
  const template: TemplateKey = isTemplateKey(fields.template) ? fields.template : "progress_note";
  const filed = fileDictation(segments, getTemplates()[template], getCheckRules().lowConfidence);
  const now = new Date().toISOString();
  const dictation: Dictation = {
    id: randomUUID(),
    createdAt: now,
    updatedAt: now,
    demo,
    provider: { id: provider.id, name: provider.name, credentials: provider.credentials, specialty: provider.specialty },
    patient: { name, dob: day(fields.dob) },
    template,
    source,
    sourceName,
    sample,
    seconds,
    segments,
    filed,
    draft: { status: "idle" },
    calls,
  };
  await saveDictation(dictation);
  return NextResponse.json({ id: dictation.id }, { status: 201 });
}
