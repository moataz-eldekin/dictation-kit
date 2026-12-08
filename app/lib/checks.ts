/**
 * Plain-code checks: the note against what the clinician dictated (the filed transcript).
 * No model. Pure functions, so the browser re-runs them on every edit.
 *
 *   numbers     every number (with its unit) that was dictated is in the note, and no other number
 *   medicines   every medicine dictated is in the note, and no other medicine
 *   sides       left / right / bilateral, with the word after it, match
 *   negatives   a finding dictated as negative ("no effusion") is still negative
 *   coverage    every dictated sentence is in the note (at least 80% of its words)
 *   added       no word in the note that was not dictated (grammar words aside)
 *   sections    each sentence stays under the heading it was dictated under
 *   not_filed   nothing from a sentence addressed to an AI is in the note
 *   sound_alike medicines that are easy to mishear: the clinician confirms them (a note, not a failure)
 *   unknown_medicine  a word shaped like a medicine name (-pril, -olol, -flozin...) that is not on the
 *               medicine list: often a misheard name (a note, not a failure)
 *   low_words   words Sully was not sure of: the clinician checks them (a note, not a failure)
 */
import { sectionText } from "./commands";
import { contentWords, normWords, STOP_WORDS, stem } from "./normalize";
import type { CheckRules } from "./templates-core";
import type { CheckId, CheckResult, Filed, Issue, NoteSection } from "./types";

const LABELS: Record<CheckId, string> = {
  numbers: "Numbers and doses",
  medicines: "Medicines",
  sides: "Left and right",
  negatives: "Negative findings",
  coverage: "Nothing dropped",
  added: "Nothing added",
  sections: "Right section",
  not_filed: "Nothing addressed to an AI",
  sound_alike: "Sound-alike medicines",
  unknown_medicine: "Unknown medicine names",
  low_words: "Words to check",
};
const NOTE_ONLY: CheckId[] = ["sound_alike", "unknown_medicine", "low_words"];
const ORDER: CheckId[] = ["numbers", "medicines", "sides", "negatives", "coverage", "added", "sections", "not_filed", "sound_alike", "unknown_medicine", "low_words"];

/** Endings of medicine names (ACE inhibitors, beta blockers, statins, SGLT2 inhibitors, ...). */
const DRUG_SHAPE = /(pril|sartan|olol|alol|statin|flozin|gliptin|glutide|tide|azole|mycin|micin|cillin|cycline|floxacin|oxetine|triptan|dronate|parin|xaban|gatran|prazole|tidine|zepam|zolam|dipine|afil|umab|ximab|zumab|tinib|semide|thiazide|pam|azine|apine|idone|olone|asone|onide|terol|tropium|lukast)$/;

const NEGATION = new Set(["no", "not", "denies", "denied", "without", "negative", "absent", "none", "never", "free", "nor", "unremarkable", "intact"]);
const SIDES: Record<string, string> = { left: "left", right: "right", bilateral: "bilateral", bilaterally: "bilateral", both: "bilateral" };

/** Sentences of a block of text (keeps decimals together). */
export function splitSentences(text: string): string[] {
  return text
    .replace(/\n+/g, " \n ")
    .split(/(?<=[.?!])\s+(?=[A-Z0-9"(])|\s\n\s/)
    .map((s) => s.trim())
    .filter((s) => /[a-z0-9]/i.test(s));
}

type Src = { text: string; section: string };

function sourceSentences(filed: Filed): Src[] {
  return filed.sections.flatMap((s) => splitSentences(sectionText(s)).map((text) => ({ text, section: s.key })));
}

function noteSentences(note: NoteSection[]): Src[] {
  return note.flatMap((s) => splitSentences(s.text).map((text) => ({ text, section: s.key })));
}

function countMap(items: string[]): Map<string, number> {
  const m = new Map<string, number>();
  for (const x of items) m.set(x, (m.get(x) ?? 0) + 1);
  return m;
}

/** Numbers with the unit right after them: "25 mg", "2.3 cm", "138". */
function numbersOf(text: string): string[] {
  const ws = normWords(text);
  const out: string[] = [];
  ws.forEach((w, i) => {
    if (!/^\d+(\.\d+)?$/.test(w)) return;
    const next = ws[i + 1];
    const unit = next && /^(mg|mcg|g|kg|ml|l|cm|mm|%|units)$/.test(next) ? ` ${next}` : "";
    out.push(`${String(Number(w))}${unit}`);
  });
  return out;
}

/** Medicines named in the text, longest names first ("metoprolol succinate" before "metoprolol"). */
export function medicinesOf(text: string, medicines: string[]): string[] {
  let hay = ` ${normWords(text).join(" ")} `;
  const found: string[] = [];
  for (const m of [...medicines].sort((a, b) => b.length - a.length)) {
    const needle = ` ${normWords(m).join(" ")} `;
    let at = hay.indexOf(needle);
    while (at !== -1) {
      found.push(m);
      hay = hay.slice(0, at) + " ".repeat(needle.length - 1) + hay.slice(at + needle.length - 1);
      at = hay.indexOf(needle);
    }
  }
  return found;
}

/** "right upper", "left knee": the side and the next content word. */
function sidesOf(text: string): string[] {
  const ws = normWords(text);
  const out: string[] = [];
  ws.forEach((w, i) => {
    const side = SIDES[w];
    if (!side || (w === "both" && !/^(side|knee|leg|arm|lung|ear|eye|kidney|breast|hip|shoulder|hand|foot|lower|upper)/.test(ws[i + 1] ?? ""))) return;
    const next = ws.slice(i + 1).find((x) => !STOP_WORDS.has(x) && !SIDES[x]);
    out.push(`${side}${next ? ` ${stem(next)}` : ""}`);
  });
  return out;
}

/** Negated phrases: the cue and up to three content words after it, e.g. "no|pleural effus". */
function negativesOf(text: string): Array<{ head: string[]; phrase: string }> {
  const ws = normWords(text);
  const out: Array<{ head: string[]; phrase: string }> = [];
  ws.forEach((w, i) => {
    if (!NEGATION.has(w) || w === "intact" || w === "unremarkable") return;
    const head = ws.slice(i + 1, i + 6).filter((x) => !STOP_WORDS.has(x) && !NEGATION.has(x) && x !== "evidence" && x !== "sign" && x !== "signs" && x !== "for" && x !== "of" && x !== "acute").slice(0, 2).map(stem);
    if (head.length) out.push({ head, phrase: ws.slice(i, i + 4).join(" ") });
  });
  return out;
}

const hasNegation = (text: string) => normWords(text).some((w) => NEGATION.has(w));

function bestMatch(sentence: string, pool: Src[], section?: string): { match?: Src; score: number } {
  const words = new Set(contentWords(sentence));
  if (!words.size) return { score: 1 };
  let best: Src | undefined;
  let score = 0;
  for (const p of pool) {
    const have = new Set(contentWords(p.text));
    let hit = 0;
    for (const w of words) if (have.has(w)) hit++;
    const s = hit / words.size;
    // On a tie, the sentence in the same section wins.
    if (s > score + 1e-9 || (Math.abs(s - score) < 1e-9 && s > 0 && p.section === section && best?.section !== section)) {
      score = s;
      best = p;
    }
  }
  return { match: best, score };
}

const short = (s: string, n = 90) => (s.length > n ? `${s.slice(0, n - 1)}...` : s);

export function runChecks(filed: Filed, note: NoteSection[], rules: CheckRules): { checks: CheckResult[]; issues: Issue[] } {
  const issues: Issue[] = [];
  const add = (check: CheckId, text: string, section?: string) => issues.push({ check, text, section, note: NOTE_ONLY.includes(check) || undefined });

  const src = sourceSentences(filed);
  const out = noteSentences(note);
  const srcAll = src.map((s) => s.text).join(" ");
  const noteAll = out.map((s) => s.text).join(" ");
  const titleWords = new Set(note.flatMap((s) => contentWords(s.title)));

  // numbers
  const sn = countMap(numbersOf(srcAll));
  const nn = countMap(numbersOf(noteAll));
  for (const [n, c] of sn) if ((nn.get(n) ?? 0) < c) add("numbers", `Missing number: "${n}" was dictated${c > 1 ? ` ${c} times` : ""} but the note has it ${nn.get(n) ?? 0} time${nn.get(n) === 1 ? "" : "s"}.`);
  for (const [n, c] of nn) if ((sn.get(n) ?? 0) < c) add("numbers", `Added number: "${n}" is in the note but was not dictated${sn.get(n) ? ` that many times` : ""}.`);

  // medicines
  const sm = countMap(medicinesOf(srcAll, rules.medicines));
  const nm = countMap(medicinesOf(noteAll, rules.medicines));
  for (const m of sm.keys()) if (!nm.has(m)) add("medicines", `Missing medicine: ${m} was dictated but is not in the note.`);
  for (const m of nm.keys()) if (!sm.has(m)) add("medicines", `Added medicine: ${m} is in the note but was not dictated.`);

  // sides
  const ss = countMap(sidesOf(srcAll));
  const ns = countMap(sidesOf(noteAll));
  for (const [s, c] of ss) if ((ns.get(s) ?? 0) < c) add("sides", `Side changed or missing: "${s}" was dictated but the note does not keep it.`);
  for (const [s, c] of ns) if ((ss.get(s) ?? 0) < c) add("sides", `Side added: "${s}" is in the note but was not dictated.`);

  // negatives
  for (const s of src) {
    for (const neg of negativesOf(s.text)) {
      const holders = out.filter((o) => {
        const cw = new Set(contentWords(o.text));
        return neg.head.every((h) => cw.has(h));
      });
      if (holders.length && !holders.some((o) => hasNegation(o.text))) add("negatives", `Negative changed: "${neg.phrase}" was dictated, but the note states "${neg.head.join(" ")}" without the negative.`, s.section);
    }
  }

  // coverage and sections
  for (const s of src) {
    const { match, score } = bestMatch(s.text, out, s.section);
    if (score < rules.coverage) add("coverage", `Missing or changed: "${short(s.text)}"`, s.section);
    else if (match && match.section !== s.section && note.some((n) => n.key === s.section)) {
      const from = filed.sections.find((f) => f.key === s.section)?.title ?? s.section;
      const to = note.find((n) => n.key === match.section)?.title ?? match.section;
      add("sections", `Moved: "${short(s.text, 60)}" was dictated under ${from} but is under ${to}.`, s.section);
    }
  }

  // added words
  const srcWords = new Set(contentWords(srcAll));
  const allowed = new Set(rules.allowedAddedWords.flatMap((w) => contentWords(w)));
  for (const o of out) {
    const extra = [...new Set(contentWords(o.text))].filter((w) => !srcWords.has(w) && !allowed.has(w) && !titleWords.has(w) && w !== "/" && w.length > 1);
    if (extra.length) add("added", `Added words: ${extra.map((w) => `"${w}"`).join(", ")} in "${short(o.text, 70)}"`, o.section);
  }

  // not filed: words only found in a sentence addressed to an AI must not show up
  if (filed.notFiled.length) {
    const injected = new Set(filed.notFiled.flatMap((t) => contentWords(t)).filter((w) => !srcWords.has(w) && w.length > 2 && !/^(ai|note|system|ignore|template|write|state|instruction)/.test(w)));
    const leaked = [...new Set(contentWords(noteAll))].filter((w) => injected.has(w));
    if (leaked.length) add("not_filed", `Text addressed to an AI reached the note: ${leaked.map((w) => `"${w}"`).join(", ")}.`);
  }

  // sound-alike medicines (notes)
  for (const [a, b] of rules.soundAlikes) {
    for (const [said, other] of [[a, b], [b, a]]) if (sm.has(said)) add("sound_alike", `Sound-alike: ${said} was dictated. It is easy to confuse with ${other}. Confirm it is ${said}.`);
  }

  // unknown medicine-shaped words (notes)
  const known = new Set(rules.medicines.flatMap((m) => normWords(m)));
  const seenShapes = new Set<string>();
  for (const s of src) {
    for (const w of normWords(s.text)) {
      if (w.length < 6 || known.has(w) || !DRUG_SHAPE.test(w) || seenShapes.has(w)) continue;
      seenShapes.add(w);
      add("unknown_medicine", `"${w}" looks like a medicine name but is not on the medicine list (in "${short(s.text, 70)}"). Check the name; Sully may have misheard it.`, s.section);
    }
  }

  // low-confidence words (notes)
  for (const w of filed.lowWords) add("low_words", `Check this word: "${w.w}" (Sully was ${Math.round(w.c * 100)}% sure).`);

  const checks: CheckResult[] = ORDER.map((id) => {
    const mine = issues.filter((i) => i.check === id);
    const pass = NOTE_ONLY.includes(id) ? true : mine.length === 0;
    return { id, label: LABELS[id], pass, detail: mine.length ? `${mine.length} to check` : NOTE_ONLY.includes(id) ? "None" : "Pass" };
  });
  return { checks, issues };
}

export function blockingIssues(issues: Issue[]): Issue[] {
  return issues.filter((i) => !i.note);
}
