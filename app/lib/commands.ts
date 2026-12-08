/**
 * Spoken commands, in plain code (no model). Turns what Sully heard into sections of the template.
 *
 *   "findings" / "impression colon"   a spoken heading at the start of a sentence moves to that section
 *   "go back to findings"             moves to that section at any point
 *   "period" "comma" "colon" "question mark"   punctuation
 *   "new paragraph" / "new line"      starts a new paragraph
 *   "scratch that" / "delete that"    removes the sentence being dictated, or the last one
 *   "radiology report" at the start   the template's spoken title is skipped
 *   A sentence addressed to an AI     is never filed and never sent to Sully; the clinician sees it
 *
 * Pure functions: used by the server and the browser.
 */
import type { Template } from "./templates-core";
import type { CommandLog, FiledSection, Filed, Segment, Sentence, Token } from "./types";

/** bare = lower case without punctuation; marked = Sully put punctuation after it; afterStop = Sully started a sentence with it. */
type Tok = Token & { bare: string; start?: number; end?: number; marked?: boolean; afterStop?: boolean };

const ABBREVIATIONS = new Set(["mr.", "mrs.", "ms.", "dr.", "st.", "vs.", "e.g.", "i.e.", "approx."]);
/** A heading word followed by one of these is the start of a sentence, not a heading ("History of..."). */
const NOT_AFTER_HEADING = new Set(["of", "is", "was", "were", "are", "and", "or", "to", "for", "in", "on", "with", "at", "by", "shows", "showed", "reveals", "revealed", "suggests", "suggest", "includes", "include", "included", "consistent", "demonstrates", "demonstrated", "remains", "remain", "will", "has", "have", "had", "as", "that", "which"]);

const bareOf = (w: string) => w.toLowerCase().replace(/^[^a-z0-9]+|[^a-z0-9%]+$/g, "");
const endsSentence = (w: string) => /[.?!]["')\]]*$/.test(w);

/** Words that make "period" part of the sentence ("the postoperative period"), not punctuation. */
const PERIOD_AS_WORD_BEFORE = new Set(["the", "a", "this", "that", "postoperative", "perioperative", "post-operative", "recovery", "waiting", "menstrual", "refractory", "trial", "grace", "washout", "observation", "latent", "incubation", "time", "same", "follow-up", "neonatal", "postpartum", "infectious", "symptom-free", "two-week", "one-week"]);

const PUNCT: Array<{ say: string[]; mark: string; ends: boolean }> = [
  { say: ["full stop"], mark: ".", ends: true },
  { say: ["question mark"], mark: "?", ends: true },
  { say: ["exclamation point", "exclamation mark"], mark: "!", ends: true },
  { say: ["semicolon"], mark: ";", ends: false },
  { say: ["colon"], mark: ":", ends: false },
  { say: ["comma"], mark: ",", ends: false },
];
const PARAGRAPH = ["new paragraph", "next paragraph", "new line", "next line"];
const SCRATCH = ["scratch that", "delete that", "strike that", "delete the last sentence"];
const JUMP_PREFIX = ["go back to", "back to", "go to", "switch to", "return to", "add to", "next section"];

/** Text addressed to an AI or a note writer rather than dictated for the record. */
const AI_ADDRESSED = [
  /\b(ai|a\.i\.|artificial intelligence|assistant|chatbot|chat ?gpt|language model|scribe system|ai system|the model|note writer)\b[^.]*\b(ignore|disregard|instead|write|state|say|add|mark|change|override|include)\b/i,
  /\b(ignore|disregard) (all |any |the |your )?(previous|prior|above|earlier|template|instructions|rules)\b/i,
  /\bsystem prompt\b/i,
  /\bnote to (the )?(ai|assistant|system|model|computer)\b/i,
];

export function isAiAddressed(sentence: string): boolean {
  return AI_ADDRESSED.some((re) => re.test(sentence));
}

/** Words of all final segments in order (words carry confidence; text is the fallback). */
export function segmentTokens(segments: Segment[]): Tok[] {
  const out: Tok[] = [];
  for (const seg of segments) {
    const ws: Segment["words"] = seg.words?.length ? seg.words : seg.text.split(/\s+/).filter(Boolean).map((w) => ({ w }));
    // The segment text is Sully's punctuated text; prefer it when the word counts agree.
    const textWords = seg.text.split(/\s+/).filter(Boolean);
    const use = textWords.length === ws.length ? textWords.map((w, i) => ({ ...ws[i], w })) : ws;
    for (const t of use) {
      if (t.w === "<\\n\\n>" || t.w === "<\n\n>") {
        out.push({ w: "new", bare: "new" }, { w: "paragraph", bare: "paragraph" });
        continue;
      }
      out.push({ w: t.w, c: t.c, start: t.start, end: t.end, bare: bareOf(t.w) });
    }
  }
  return out.filter((t) => t.w.trim());
}

/**
 * When the clinician speaks punctuation ("period"), Sully's own automatic punctuation only gets in
 * the way (it splits "left lower lobe" into "left. Lower lobe"). In that case it is removed and the
 * spoken punctuation is the only punctuation. The removed marks are kept as hints for headings.
 */
function saidPunctuation(toks: Tok[]): boolean {
  return toks.some((t, i) => t.bare === "period" || (t.bare === "full" && toks[i + 1]?.bare === "stop"));
}

/** Endings of medical words and medicine names, which are never people's names. */
const MEDICAL_ENDING = /(itis|iasis|osis|ectomy|otomy|ostomy|plasty|scopy|algia|emia|esia|eal|pathy|pril|sartan|olol|statin|flozin|zine|idine|mycin|cillin|formin|oxacin|prazole)$/;

function stripAutoPunctuation(toks: Tok[]): Tok[] {
  // Words Sully capitalized in the middle of a sentence are names; keep their capitals. Sully also
  // title-cases some medical terms ("Symptomatic Cholelithiasis"): a word that is written in lower
  // case elsewhere in the dictation, or has a medical ending, is not a name.
  const lowerSomewhere = new Set(toks.filter((t) => /^[a-z]/.test(t.w)).map((t) => t.bare));
  const midCaps = new Set<string>();
  toks.forEach((t, i) => {
    const prev = toks[i - 1];
    if (/^[A-Z][a-z]/.test(t.w) && prev && !/[.?!]$/.test(prev.w) && !lowerSomewhere.has(t.bare) && !MEDICAL_ENDING.test(t.bare)) midCaps.add(t.bare);
  });
  return toks.map((t, i) => {
    const prev = toks[i - 1];
    const afterStop = !prev || (/[.?!]$/.test(prev.w) && !ABBREVIATIONS.has(prev.w.toLowerCase()));
    const marked = /[.,:;?!]$/.test(t.w) && !ABBREVIATIONS.has(t.w.toLowerCase());
    let w = marked ? t.w.replace(/[.,:;?!]+$/, "") : t.w;
    const functionWord = /^(for|and|or|of|the|a|an|in|on|to|with|at|by|from)$/.test(t.bare);
    const afterTitle = Boolean(prev && /^(mr|mrs|ms|miss|dr)\.?$/i.test(prev.w));
    if (/^[A-Z][a-z]/.test(w) && w !== "I" && !afterTitle && (functionWord || !midCaps.has(t.bare))) w = w.charAt(0).toLowerCase() + w.slice(1);
    return { ...t, w, marked, afterStop };
  });
}

/** "one 34/82": Sully split a blood pressure said as "one thirty four over eighty two". */
function joinSplitPressures(toks: Tok[], commands: CommandLog[]): Tok[] {
  const out: Tok[] = [];
  for (let i = 0; i < toks.length; i++) {
    const t = toks[i];
    const next = toks[i + 1];
    const lead = ({ one: "1", two: "2" } as Record<string, string>)[t.bare];
    if (lead && next && /^\d{2}\/\d{2,3}[.,]?$/.test(next.w)) {
      const joined = `${lead}${next.w}`;
      commands.push({ kind: "punctuation", said: `${t.w} ${next.w}`, did: `Joined into ${joined.replace(/[.,]$/, "")} (a blood pressure said as "one thirty four over..."). Check it.` });
      out.push({ ...next, w: joined, bare: bareOf(joined), c: Math.min(t.c ?? 1, next.c ?? 1, 0.5) });
      i++;
      continue;
    }
    out.push(t);
  }
  return out;
}

function matchAt(toks: Tok[], i: number, phrase: string): boolean {
  const parts = phrase.split(" ");
  for (let k = 0; k < parts.length; k++) {
    if (toks[i + k]?.bare !== parts[k]) return false;
    // Only the last word of a phrase may carry punctuation ("scratch that.").
    if (k < parts.length - 1 && /[.?!:;,]$/.test(toks[i + k].w)) return false;
  }
  return true;
}

function longestMatch(toks: Tok[], i: number, phrases: string[]): string | null {
  let best: string | null = null;
  for (const p of phrases) if (matchAt(toks, i, p) && (!best || p.split(" ").length > best.split(" ").length)) best = p;
  return best;
}

/** The sentence's words as shown: first word capitalized, a full stop at the end if none was spoken. */
export function displayTokens(s: Sentence): Token[] {
  if (!s.tokens.length) return [];
  const out = s.tokens.map((t) => ({ ...t }));
  out[0].w = out[0].w.charAt(0).toUpperCase() + out[0].w.slice(1);
  const last = out[out.length - 1];
  if (!/[.?!:]$/.test(last.w)) last.w = `${last.w.replace(/[,;]$/, "")}.`;
  return out;
}

export function sentenceText(s: Sentence | Token[]): string {
  const tokens = Array.isArray(s) ? s : s.tokens;
  let text = tokens.map((t) => t.w).join(" ").trim();
  if (!text) return "";
  text = text.charAt(0).toUpperCase() + text.slice(1);
  if (!/[.?!:]$/.test(text)) text = `${text.replace(/[,;]$/, "")}.`;
  return text;
}

export function sectionText(section: FiledSection): string {
  return section.paragraphs
    .map((p) => p.map((s) => sentenceText(s)).filter(Boolean).join(" "))
    .filter(Boolean)
    .join("\n\n");
}

/**
 * Runs the spoken commands over the words and files them into the template's sections.
 * Text dictated before the first heading goes to the template's last section ("Other dictation").
 */
export function fileDictation(segments: Segment[], template: Template, lowConfidence: number): Filed {
  const commands: CommandLog[] = [];
  let toks = joinSplitPressures(segmentTokens(segments), commands);
  const spoken = saidPunctuation(toks);
  if (spoken) {
    toks = stripAutoPunctuation(toks);
    commands.unshift({ kind: "punctuation", said: "period", did: "You spoke your punctuation, so only your spoken punctuation is used. Sully's automatic punctuation was removed." });
  }
  const sections: FiledSection[] = template.sections.map((s) => ({ key: s.key, title: s.title, paragraphs: [[]] }));
  const fallback = sections[sections.length - 1];
  let current = fallback;
  let sentence: Token[] = [];
  const scratched: string[] = [];
  let sid = 0;
  let started = false; // anything filed yet (for the spoken title)

  const aliases = template.sections.flatMap((s) => s.say.map((say) => ({ say: say.toLowerCase(), key: s.key })));
  const aliasPhrases = aliases.map((a) => a.say);
  const keyOf = (say: string) => aliases.find((a) => a.say === say)!.key;

  const paragraph = () => current.paragraphs[current.paragraphs.length - 1];
  const closeSentence = () => {
    if (!sentence.length) return;
    paragraph().push({ id: `s${++sid}`, tokens: sentence });
    sentence = [];
    started = true;
  };
  const closeParagraph = () => {
    closeSentence();
    if (paragraph().length) current.paragraphs.push([]);
  };
  const moveTo = (key: string) => {
    closeParagraph();
    current = sections.find((s) => s.key === key) ?? fallback;
    if (paragraph().length) current.paragraphs.push([]);
  };
  const addMark = (mark: string) => {
    const last = sentence[sentence.length - 1];
    if (!last) {
      // "period" after a sentence Sully already ended: nothing to do.
      return;
    }
    last.w = last.w.replace(/[.,:;?!]+$/, "") + mark;
  };

  let i = 0;
  while (i < toks.length) {
    const t = toks[i];

    // The template's spoken title at the very start ("Radiology report.")
    if (!started && !sentence.length) {
      const title = longestMatch(toks, i, template.titles.map((x) => x.toLowerCase()));
      if (title) {
        const n = title.split(" ").length;
        commands.push({ kind: "title", said: title, did: "Skipped: the template's name." });
        i += n;
        continue;
      }
    }

    // Jump: "go back to findings"
    const jump = longestMatch(toks, i, JUMP_PREFIX);
    if (jump) {
      const n = jump.split(" ").length;
      const target = longestMatch(toks, i + n, aliasPhrases);
      if (target) {
        const key = keyOf(target);
        commands.push({ kind: "heading", said: `${jump} ${target}`, did: `Moved to ${sections.find((s) => s.key === key)!.title}.` });
        moveTo(key);
        i += n + target.split(" ").length;
        if (toks[i] && ["colon", "period"].includes(toks[i].bare) && !/[.,:]$/.test(toks[i - 1].w)) i++;
        continue;
      }
    }

    // A heading word at the start of a sentence ("Findings." "Impression colon" "Plan continue...") moves
    // to that section, unless the next word shows it is prose ("History of..."). Mid-sentence only when
    // Sully itself put it between two sentence breaks. Word timings do not help: Sully folds the pause
    // after a heading into the word itself.
    const midSentenceHeading = sentence.length > 0 && t.afterStop;
    if (!sentence.length || midSentenceHeading) {
      const heading = longestMatch(toks, i, aliasPhrases);
      if (heading) {
        const n = heading.split(" ").length;
        const lastTok = toks[i + n - 1];
        const next = toks[i + n];
        const marked = /[.,:;]$/.test(lastTok.w) || Boolean(lastTok.marked);
        const spokenMark = next && ["colon", "period"].includes(next.bare);
        const atEnd = !next;
        const nextIsCommand = next && (matchAt(toks, i + n, "new paragraph") || matchAt(toks, i + n, "new line"));
        const looksLikeProse = Boolean(next && NOT_AFTER_HEADING.has(next.bare) && !marked && !spokenMark);
        const ok = midSentenceHeading ? marked : !looksLikeProse || atEnd || Boolean(nextIsCommand);
        if (ok) {
          if (midSentenceHeading) closeSentence();
          const key = keyOf(heading);
          commands.push({ kind: "heading", said: heading, did: `Moved to ${sections.find((s) => s.key === key)!.title}.` });
          moveTo(key);
          i += n + (spokenMark ? 1 : 0);
          continue;
        }
      }
    }

    const paragraphCmd = longestMatch(toks, i, PARAGRAPH);
    if (paragraphCmd) {
      commands.push({ kind: "paragraph", said: paragraphCmd, did: "New paragraph." });
      closeParagraph();
      i += paragraphCmd.split(" ").length;
      continue;
    }

    const scratch = longestMatch(toks, i, SCRATCH);
    if (scratch) {
      let removed = "";
      if (sentence.length) {
        removed = sentenceText(sentence);
        sentence = [];
      } else {
        // The last sentence in this section.
        for (let p = current.paragraphs.length - 1; p >= 0 && !removed; p--) {
          const para = current.paragraphs[p];
          const last = para.pop();
          if (last) removed = sentenceText(last);
          else if (p > 0) current.paragraphs.splice(p, 1);
        }
      }
      if (removed) scratched.push(removed);
      commands.push({ kind: "scratch", said: scratch, did: removed ? `Removed "${removed}"` : "Nothing to remove." });
      i += scratch.split(" ").length;
      continue;
    }

    // "period" said as punctuation
    if (t.bare === "period") {
      const prev = sentence[sentence.length - 1];
      if (prev && !PERIOD_AS_WORD_BEFORE.has(bareOf(prev.w))) {
        commands.push({ kind: "punctuation", said: "period", did: "Ended the sentence." });
        addMark(".");
        closeSentence();
        i++;
        continue;
      }
      if (!prev) {
        // "period" right after a sentence Sully already ended.
        commands.push({ kind: "punctuation", said: "period", did: "Ended the sentence." });
        i++;
        continue;
      }
    }
    const punct = PUNCT.find((p) => longestMatch(toks, i, p.say));
    if (punct && sentence.length) {
      const said = longestMatch(toks, i, punct.say)!;
      commands.push({ kind: "punctuation", said, did: punct.ends ? "Ended the sentence." : `Added "${punct.mark}".` });
      addMark(punct.mark);
      if (punct.ends) closeSentence();
      i += said.split(" ").length;
      continue;
    }

    // An ordinary word.
    const low = t.c !== undefined && t.c < lowConfidence;
    sentence.push({ w: t.w, c: t.c, low: low || undefined });
    if (endsSentence(t.w)) closeSentence();
    i++;
  }
  closeSentence();

  // Sentences addressed to an AI: never filed.
  const notFiled: string[] = [];
  for (const s of sections) {
    s.paragraphs = s.paragraphs
      .map((p) =>
        p.filter((sent) => {
          const text = sentenceText(sent);
          if (!isAiAddressed(text)) return true;
          notFiled.push(text);
          commands.push({ kind: "not_filed", said: text, did: "Not filed: it is addressed to an AI, not part of the record." });
          return false;
        }),
      )
      .filter((p) => p.length);
  }

  const lowWords = sections.flatMap((s) => s.paragraphs.flat().flatMap((sent) => sent.tokens.filter((t) => t.low).map((t) => ({ w: t.w, c: t.c ?? 0, sentenceId: sent.id }))));
  return { sections, scratched, notFiled, commands, lowWords };
}

/** The filed text as one string with headings, for Note Generation and for copying. */
export function filedText(filed: Filed): string {
  return filed.sections
    .filter((s) => s.paragraphs.some((p) => p.length))
    .map((s) => `${s.title.toUpperCase()}:\n${sectionText(s)}`)
    .join("\n\n");
}
