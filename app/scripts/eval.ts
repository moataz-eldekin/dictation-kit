/**
 * Live eval: streams every sample recording to Sully Streaming at real-time speed (as the browser
 * does), saves it through the running app, formats it both ways, and grades each note against the
 * answer key in test-data/dictations/<slug>/meta.json.
 *
 * Start the app first (npm run dev) with your Sully keys in .env.local, then:
 *   npm run eval                       all 8 samples
 *   npm run eval -- --only 01,05       some of them (prefixes)
 *   npm run eval -- --record-demo      also save stream.json and demo-note.json for demo mode
 *
 * Per sample it reports:
 *   WER          word error rate of what Sully heard against the script (spoken commands removed)
 *   keep         the "Keep my words" note against the answer key (tests Sully Streaming + plain-code filing)
 *   clean        the "Clean up" note against the answer key (adds Note Generation)
 *   checks       the app's own checks on the clean note: pass on the first try, after the rewrite, or open
 * Cost: Streaming $0.39 per audio hour, Note Generation $0.17 per note. Needs ffmpeg.
 * The same team wrote the scripts and the answer keys, and the voices are macOS text to speech,
 * so this is a smoke test, not validation.
 */
import { readdirSync, readFileSync, writeFileSync, mkdirSync } from "node:fs";
import path from "node:path";
import { blockingIssues } from "../lib/checks";
import type { SampleMeta } from "../lib/samples";
import type { Dictation } from "../lib/types";
import { grade } from "./unit";
import { wer, withoutCommands } from "./wer";

import { pcmOf, streamPcm } from "./stream-file";

const APP = path.resolve(__dirname, "..");
const DIR = path.join(APP, "test-data/dictations");
const arg = (name: string, def = "") => {
  const i = process.argv.indexOf(`--${name}`);
  return i > -1 ? (process.argv[i + 1] ?? "") : def;
};
const BASE = arg("base", "http://localhost:3140");
const ONLY = arg("only").split(",").filter(Boolean);
const RECORD = process.argv.includes("--record-demo");
const KEEP = process.argv.includes("--keep");
const PARALLEL = Number(arg("parallel", "2")); // our account allowed about 4 streams at once; 2 is safe
const BOOST = ["hydralazine", "hydroxyzine", "empagliflozin", "fluticasone", "cholecystectomy", "cholelithiasis", "bupivacaine", "cefazolin", "lymphadenopathy", "pneumoperitoneum"];

let cookie = "";
async function call<T>(method: string, p: string, body?: unknown): Promise<{ status: number; body: T }> {
  const res = await fetch(BASE + p, { method, headers: { "Content-Type": "application/json", cookie }, body: body === undefined ? undefined : JSON.stringify(body) });
  const set = res.headers.get("set-cookie");
  if (set) cookie = set.split(";")[0];
  const text = await res.text();
  return { status: res.status, body: (text ? JSON.parse(text) : {}) as T };
}

type Row = { slug: string; template: string; seconds: number; firstFinal: string; wer: number; keep: string[]; clean: string[]; checks: string; noteCalls: number; cost: number; ms: number; notes: string[] };

async function runOne(meta: SampleMeta, templates: Record<string, { titles: string[]; sections: Array<{ say: string[] }> }>): Promise<Row> {
  const t0 = Date.now();
  const pcm = pcmOf(path.join(DIR, meta.slug, "audio.m4a"));
  const names = meta.patient.name.split(/\s+/).filter((w) => w.length > 2);
  const stream = await streamPcm(pcm, { wordBoost: [...BOOST, ...names] });
  const created = await call<{ id?: string; error?: { message: string } }>("POST", "/api/dictations", {
    source: "sample", sample: meta.slug, patientName: meta.patient.name, dob: meta.patient.dob, template: meta.template,
    segments: stream.segments, seconds: stream.seconds, session: { connectedMs: stream.sessionMs, closeCode: stream.closeCode, wordBoost: stream.wordBoost },
  });
  if (!created.body.id) throw new Error(`save failed: ${created.body.error?.message}`);
  const id = created.body.id;
  const keep = (await call<{ dictation: Dictation }>("POST", `/api/dictations/${id}/format`, { mode: "keep" })).body.dictation;
  const keepFails = grade(meta, keep.draft.result!.sections, keep.filed);
  const cleanRes = await call<{ dictation: Dictation; error?: { message: string } }>("POST", `/api/dictations/${id}/format`, { mode: "clean" });
  const clean = cleanRes.body.dictation;
  const r = clean.draft.result!;
  const cleanFails = cleanRes.body.error ? [`Note Generation failed: ${cleanRes.body.error.message}`] : grade(meta, r.sections, clean.filed);
  const open = blockingIssues(r.issues);
  const checks = open.length ? `${open.length} open` : r.attempts === 1 ? "pass" : "pass after rewrite";
  const tpl = templates[meta.template];
  const say = tpl.sections.flatMap((s) => s.say);
  const ref = withoutCommands(readFileSync(path.join(DIR, meta.slug, "script.txt"), "utf8"), tpl.titles, say);
  const hyp = withoutCommands(stream.segments.map((s) => s.text).join(" "), tpl.titles, say);
  const first = (stream.segments[0] as { end?: number } | undefined)?.end;
  if (RECORD) {
    writeFileSync(path.join(DIR, meta.slug, "stream.json"), JSON.stringify({ segments: stream.segments, seconds: Math.round(stream.seconds * 100) / 100, wordBoost: stream.wordBoost }, null, 1));
    writeFileSync(path.join(DIR, meta.slug, "demo-note.json"), JSON.stringify({ note: r.sections.map((s) => `###### ${s.title}\n\n${s.text}`).join("\n\n") }, null, 1));
  }
  const notes = [
    ...open.map((i) => `open check (${i.check}): ${i.text}`),
    ...r.issues.filter((i) => i.note).map((i) => `to check: ${i.text}`),
    ...(r.attempts === 2 ? [`first clean-up draft failed a check and was rewritten${r.keptFirst ? " (the first draft was kept)" : ""}`] : []),
  ];
  if (!KEEP) await call("DELETE", `/api/dictations/${id}`);
  return {
    slug: meta.slug, template: meta.template, seconds: stream.seconds, firstFinal: first ? `${first.toFixed(1)} s` : "-",
    wer: wer(ref, hyp), keep: keepFails, clean: cleanFails, checks,
    noteCalls: clean.calls.filter((c) => c.path === "/v3/notes" && c.ok).length,
    cost: clean.calls.reduce((n, c) => n + (c.cost ?? 0), 0), ms: Date.now() - t0, notes,
  };
}

async function main() {
  const login = await call("POST", "/api/auth/login", { email: arg("email", "dr.rivera@example.com"), password: arg("password", "change-me") });
  if (login.status !== 200) throw new Error(`login failed (${login.status}). Is the app running at ${BASE}?`);
  const templates = (JSON.parse(readFileSync(path.join(APP, "config/templates.json"), "utf8")) as { templates: Record<string, { titles: string[]; sections: Array<{ say: string[] }> }> }).templates;
  const metas = readdirSync(DIR).sort().filter((s) => !ONLY.length || ONLY.some((o) => s.startsWith(o))).map((s) => ({ ...(JSON.parse(readFileSync(path.join(DIR, s, "meta.json"), "utf8")) as SampleMeta), slug: s }));
  const rows: Row[] = [];
  const queue = [...metas];
  await Promise.all(
    Array.from({ length: PARALLEL }, async () => {
      for (let m = queue.shift(); m; m = queue.shift()) {
        process.stdout.write(`streaming ${m.slug}...\n`);
        try {
          const row = await runOne(m, templates);
          rows.push(row);
          process.stdout.write(`  ${m.slug}: keep ${row.keep.length ? "FAIL" : "pass"}, clean ${row.clean.length ? "FAIL" : "pass"}, checks ${row.checks}, WER ${(row.wer * 100).toFixed(1)}%\n`);
        } catch (err) {
          rows.push({ slug: m.slug, template: m.template, seconds: 0, firstFinal: "-", wer: 1, keep: [String(err)], clean: [String(err)], checks: "error", noteCalls: 0, cost: 0, ms: 0, notes: [] });
          process.stdout.write(`  ${m.slug}: ERROR ${err}\n`);
        }
      }
    }),
  );
  rows.sort((a, b) => a.slug.localeCompare(b.slug));
  const pass = (r: Row) => !r.clean.length && !r.checks.includes("open") && r.checks !== "error";
  const now = new Date().toISOString().slice(0, 16).replace("T", " ");
  const lines = [
    `# Eval results (${now} UTC)`,
    "",
    "| Sample | Template | Audio | WER | Keep my words | Clean up | App checks | Note calls | Cost | Time | Result |",
    "|---|---|---|---|---|---|---|---|---|---|---|",
    ...rows.map((r) => `| ${r.slug} | ${r.template} | ${r.seconds.toFixed(0)} s | ${(r.wer * 100).toFixed(1)}% | ${r.keep.length ? `${r.keep.length} miss` : "pass"} | ${r.clean.length ? `${r.clean.length} miss` : "pass"} | ${r.checks} | ${r.noteCalls} | $${r.cost.toFixed(3)} | ${Math.round(r.ms / 1000)} s | ${pass(r) ? "PASS" : "FAIL"} |`),
    "",
    `${rows.filter(pass).length}/${rows.length} pass. Average cost $${(rows.reduce((n, r) => n + r.cost, 0) / rows.length).toFixed(3)} per dictation (streaming plus clean up). Audio streamed at real-time speed, ${PARALLEL} at a time.`,
    "",
    "WER compares what Sully Streaming heard with the script, in the order it was spoken, with the spoken commands removed from both; number words and digits count as the same word.",
    "",
    "## Misses and notes",
    "",
    ...rows.flatMap((r) => [...r.keep.map((f) => `- ${r.slug}: keep: ${f}`), ...r.clean.map((f) => `- ${r.slug}: clean: ${f}`), ...r.notes.map((n) => `- ${r.slug}: ${n}`)]),
    "",
    "The same team wrote the scripts and the answer keys, and the voices are macOS text to speech, so this is a smoke test, not validation.",
  ];
  mkdirSync(path.join(APP, "eval"), { recursive: true });
  writeFileSync(path.join(APP, "eval/RESULTS.md"), lines.join("\n") + "\n");
  console.log(lines.join("\n"));
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
