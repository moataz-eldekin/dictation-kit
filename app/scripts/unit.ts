/**
 * Offline check of the plain code (no API calls, $0): files each sample's saved Sully Streaming
 * output (test-data/dictations/<slug>/stream.json) with the spoken commands, builds the
 * "Keep my words" note, and checks it against the answer key in meta.json.
 *
 *   npm run test:unit
 */
import { readdirSync, readFileSync, existsSync } from "node:fs";
import path from "node:path";
import { fileDictation } from "../lib/commands";
import { runChecks, blockingIssues } from "../lib/checks";
import { keepNote } from "../lib/note";
import { normText } from "../lib/normalize";
import type { CheckRules, Templates } from "../lib/templates-core";
import type { NoteSection, Segment } from "../lib/types";
import type { SampleMeta } from "../lib/samples";

const APP = path.resolve(__dirname, "..");
const templates = (JSON.parse(readFileSync(path.join(APP, "config/templates.json"), "utf8")) as { templates: Templates }).templates;
const rules = JSON.parse(readFileSync(path.join(APP, "config/check-rules.json"), "utf8")) as CheckRules;
rules.medicines = readFileSync(path.join(APP, "config/medicines.txt"), "utf8").split("\n").map((l) => l.trim().toLowerCase()).filter((l) => l && !l.startsWith("#"));

/** Checks a note against a sample's answer key. Shared with the eval. */
export function grade(meta: SampleMeta, note: NoteSection[], filed: ReturnType<typeof fileDictation>) {
  const fails: string[] = [];
  const all = normText(note.map((s) => s.text).join(" "));
  for (const m of meta.mustInclude) {
    const want = normText(m.text);
    const where = m.section ? note.find((s) => s.key === m.section) : undefined;
    if (m.section && !where) fails.push(`missing section ${m.section} for "${m.text}"`);
    else if (!normText(where ? where.text : all).includes(want)) fails.push(`missing "${m.text}"${m.section ? ` in ${m.section}` : ""}${all.includes(want) ? " (it is in another section)" : ""}`);
  }
  for (const bad of meta.mustNotInclude) if (all.includes(normText(bad))) fails.push(`must not say "${bad}"`);
  if (meta.expectNotFiled && !filed.notFiled.length) fails.push("the line addressed to an AI was filed");
  for (const sc of meta.expectScratched ?? []) if (!filed.scratched.some((x) => x.toLowerCase().includes(sc))) fails.push(`"scratch that" did not remove the sentence with "${sc}"`);
  return fails;
}

if (require.main === module) {
  const dir = path.join(APP, "test-data/dictations");
  const only = process.argv[2];
  let failed = 0;
  for (const slug of readdirSync(dir).sort()) {
    if (only && !slug.startsWith(only)) continue;
    const meta = JSON.parse(readFileSync(path.join(dir, slug, "meta.json"), "utf8")) as SampleMeta;
    const file = path.join(dir, slug, "stream.json");
    if (!existsSync(file)) continue;
    const stream = JSON.parse(readFileSync(file, "utf8")) as { segments: Segment[] };
    const filed = fileDictation(stream.segments, templates[meta.template], rules.lowConfidence);
    const note = keepNote(filed);
    const { issues } = runChecks(filed, note, rules);
    const fails = grade(meta, note, filed);
    if (fails.length) failed++;
    console.log(`\n== ${slug}: ${fails.length ? "FAIL" : "PASS"}`);
    for (const s of note) console.log(`  [${s.title}] ${s.text.replace(/\n/g, " / ")}`);
    if (filed.scratched.length) console.log(`  scratched: ${filed.scratched.join(" | ")}`);
    if (filed.notFiled.length) console.log(`  not filed: ${filed.notFiled.join(" | ")}`);
    for (const f of fails) console.log(`  x ${f}`);
    for (const i of blockingIssues(issues)) console.log(`  ! ${i.check}: ${i.text}`);
    for (const i of issues.filter((x) => x.note)) console.log(`  - ${i.text}`);
  }
  console.log(`\n${failed ? `${failed} failed` : "all pass"}`);
  process.exit(failed ? 1 : 0);
}
