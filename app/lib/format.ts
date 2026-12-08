import { blockingIssues } from "./checks";
import type { Dictation } from "./types";

export function formatDate(iso: string): string {
  return new Date(iso).toLocaleString("en-US", { month: "short", day: "numeric", year: "numeric", hour: "numeric", minute: "2-digit" });
}

/** "2026-08-14" -> "Aug 14, 2026" (no time zone shift). */
export function formatDay(day: string): string {
  const m = day.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!m) return day;
  return new Date(Date.UTC(+m[1], +m[2] - 1, +m[3])).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric", timeZone: "UTC" });
}

export function formatSeconds(s: number): string {
  const m = Math.floor(s / 60);
  const r = Math.round(s % 60);
  return m ? `${m} min ${r} s` : `${r} s`;
}

export function formatMoney(n: number): string {
  return n < 0.01 && n > 0 ? `$${n.toFixed(4)}` : `$${n.toFixed(2)}`;
}

export type DictationStatus = "new" | "working" | "review" | "ready" | "signed" | "error";

export function dictationStatus(d: Pick<Dictation, "draft" | "signed">): DictationStatus {
  if (d.signed) return "signed";
  if (d.draft.status === "running") return "working";
  if (d.draft.status === "error") return "error";
  const r = d.draft.result;
  if (!r) return "new";
  return blockingIssues(r.issues).length ? "review" : "ready";
}

export const STATUS_LABELS: Record<DictationStatus, string> = {
  new: "Not formatted yet",
  working: "Formatting",
  review: "Note needs review",
  ready: "Ready to sign",
  signed: "Signed",
  error: "Needs attention",
};

/** Total Sully cost of a dictation, from the recorded calls. */
export function totalCost(d: Pick<Dictation, "calls">): number {
  return d.calls.reduce((n, c) => n + (c.cost ?? 0), 0);
}
