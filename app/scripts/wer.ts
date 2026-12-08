/**
 * Word error rate of what Sully heard against the script, in the order it was spoken.
 * The spoken commands (headings, "period", "scratch that", "go back to") are removed from both,
 * so this measures transcription, not filing. Filing is graded by the answer key in meta.json.
 */
import { normWords } from "../lib/normalize";

export function withoutCommands(text: string, titles: string[], headings: string[]): string[] {
  let t = ` ${text.toLowerCase().replace(/[.,:;?!]+(?=\s|$)/g, " ").replace(/\s+/g, " ")} `;
  for (const p of ["new paragraph", "scratch that", "period", "comma", "colon", "go back to", ...titles, ...headings].sort((a, b) => b.length - a.length)) t = t.split(` ${p} `).join(" ");
  return normWords(t);
}

export function wer(ref: string[], hyp: string[]): number {
  const d = Array.from({ length: ref.length + 1 }, (_, i) => [i, ...Array(hyp.length).fill(0)]);
  for (let j = 1; j <= hyp.length; j++) d[0][j] = j;
  for (let i = 1; i <= ref.length; i++) for (let j = 1; j <= hyp.length; j++) d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + (ref[i - 1] === hyp[j - 1] ? 0 : 1));
  return ref.length ? d[ref.length][hyp.length] / ref.length : 0;
}
