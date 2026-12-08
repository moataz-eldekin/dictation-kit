"use client";

import { Check, ClipboardCopy, ExternalLink, LoaderCircle, PenLine, Sparkles, Trash2, TriangleAlert, Type, X } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useMemo, useState } from "react";
import { Badge, DemoBadge } from "@/components/ui/Badge";
import { Button, buttonClass } from "@/components/ui/Button";
import { CopyButton } from "@/components/ui/CopyButton";
import { ErrorNotice } from "@/components/ui/ErrorNotice";
import { Textarea } from "@/components/ui/Field";
import { blockingIssues, runChecks } from "@/lib/checks";
import { api, asAppError, postJson } from "@/lib/client";
import { displayTokens, sectionText } from "@/lib/commands";
import { wordDiff } from "@/lib/diff";
import { dictationStatus, formatDate, formatMoney, formatSeconds, STATUS_LABELS, totalCost } from "@/lib/format";
import type { CheckRules } from "@/lib/templates-core";
import type { AppError, Dictation, FormatMode, Issue, NoteSection, Token } from "@/lib/types";
import { ApiCallsPanel } from "./ApiCallsPanel";
import { Panel } from "./Panel";

type Resp = { dictation: Dictation };

/** Plain text for pasting into an EHR: headings in capitals, then the text. */
export function noteAsText(sections: NoteSection[]): string {
  return sections.map((s) => `${s.title.toUpperCase()}:\n${s.text}`).join("\n\n");
}

export function DictationView({ initial, readOnly, templateLabel, rules }: { initial: Dictation; readOnly: boolean; templateLabel: string; rules: CheckRules }) {
  const router = useRouter();
  const [d, setD] = useState(initial);
  const [error, setError] = useState<AppError | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [edits, setEdits] = useState<Record<string, string>>({});
  const [showDiff, setShowDiff] = useState(true);
  const [ack, setAck] = useState(false);

  const draft = d.draft.result;
  const status = dictationStatus(d);
  const running = d.draft.status === "running";
  const signed = Boolean(d.signed);

  useEffect(() => {
    if (!running) return;
    const t = setInterval(async () => {
      try {
        setD((await api<Resp>(`/api/dictations/${d.id}`)).dictation);
      } catch {
        // keep the last state
      }
    }, 2000);
    return () => clearInterval(t);
  }, [running, d.id]);

  // The note with unsaved edits, and the checks re-run on it in the browser (same plain code as the server).
  const working = useMemo(() => (draft ? draft.sections.map((s) => (edits[s.key] !== undefined ? { ...s, text: edits[s.key] } : s)) : []), [draft, edits]);
  const dirty = Object.keys(edits).some((k) => draft?.sections.find((s) => s.key === k)?.text !== edits[k]);
  const live = useMemo(() => (draft && dirty ? runChecks(d.filed, working, rules) : draft ? { checks: draft.checks, issues: draft.issues } : null), [draft, dirty, d.filed, working, rules]);
  const problems = live ? blockingIssues(live.issues) : [];
  const notes = live ? live.issues.filter((i) => i.note) : [];

  async function act(name: string, fn: () => Promise<void>) {
    setBusy(name);
    setError(null);
    try {
      await fn();
    } catch (err) {
      setError(asAppError(err));
      try {
        setD((await api<Resp>(`/api/dictations/${d.id}`)).dictation);
      } catch {
        // ignore
      }
    } finally {
      setBusy(null);
    }
  }

  const format = (mode: FormatMode) =>
    act(mode, async () => {
      setEdits({});
      setAck(false);
      setD((await postJson<Resp>(`/api/dictations/${d.id}/format`, { mode })).dictation);
    });
  const saveEdits = () =>
    act("save", async () => {
      const sections = working.map((s) => ({ key: s.key, text: s.text }));
      setD((await api<Resp>(`/api/dictations/${d.id}/note`, { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ sections }) })).dictation);
      setEdits({});
      setAck(false);
    });
  const sign = () => act("sign", async () => setD((await postJson<Resp>(`/api/dictations/${d.id}/sign`, { acknowledged: ack })).dictation));
  const remove = () =>
    act("delete", async () => {
      if (!window.confirm("Delete this dictation and its note? This cannot be undone.")) return;
      await api(`/api/dictations/${d.id}`, { method: "DELETE" });
      router.push("/");
      router.refresh();
    });

  const filedSections = d.filed.sections.filter((s) => s.paragraphs.some((p) => p.length));
  const cost = totalCost(d);
  const noteCalls = d.calls.filter((c) => c.path === "/v3/notes" && !c.demo).length;

  return (
    <div className="flex flex-col">
      <section className="mx-auto flex w-full max-w-[1200px] flex-col gap-4 px-6 pt-10 pb-8">
        <Link href="/" className="text-[14px] text-graphite underline-offset-4 hover:underline">
          All dictations
        </Link>
        <div className="flex flex-wrap items-end justify-between gap-4">
          <div className="flex flex-col gap-2">
            <h1 className="font-serif text-[40px] leading-[1.1] tracking-[-0.03em]">{d.patient.name}</h1>
            <p className="text-[16px] text-graphite">
              {templateLabel} · dictated by {d.provider.name}, {d.provider.credentials} · {formatDate(d.createdAt)}
            </p>
            <div className="flex flex-wrap items-center gap-2">
              <Badge tone={signed ? "fog" : "outline"}>{STATUS_LABELS[status]}</Badge>
              <Badge tone="outline">{d.sourceName}</Badge>
              <Badge tone="outline">{formatSeconds(d.seconds)} of audio</Badge>
              <Badge tone="outline">Sully cost {formatMoney(cost)}</Badge>
              {d.demo ? <DemoBadge /> : null}
            </div>
          </div>
          {readOnly ? null : (
            <Button variant="ghost" onClick={remove} disabled={Boolean(busy)}>
              <Trash2 aria-hidden className="h-4 w-4" strokeWidth={1.5} />
              Delete
            </Button>
          )}
        </div>
        {error ? <ErrorNotice error={error} /> : null}
        {d.draft.status === "error" && d.draft.error && !error ? <ErrorNotice error={d.draft.error} /> : null}
      </section>

      <section className="bg-cream">
        <div className="mx-auto flex w-full max-w-[1200px] flex-col gap-6 px-6 py-10">
          <Panel title="1. What you dictated">
            <p className="text-[14px] text-graphite">Sully&apos;s words after your spoken commands ran (plain code, no model). Underlined words are ones Sully was not sure of: check them.</p>
            <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
              {filedSections.map((s) => (
                <div key={s.key} className="flex flex-col gap-2 rounded-[16px] bg-cream p-5">
                  <span className="text-[14px] font-medium">{s.title}</span>
                  {s.paragraphs
                    .filter((p) => p.length)
                    .map((p, i) => (
                      <p key={i} className="text-[16px] leading-relaxed">
                        {p.map((sent) => (
                          <span key={sent.id}>
                            <Tokens tokens={displayTokens(sent)} />{" "}
                          </span>
                        ))}
                      </p>
                    ))}
                </div>
              ))}
            </div>
            {d.filed.notFiled.length ? (
              <div className="flex items-start gap-3 rounded-[16px] border border-ink p-5">
                <TriangleAlert aria-hidden className="mt-0.5 h-5 w-5 shrink-0" strokeWidth={1.5} />
                <div className="flex flex-col gap-1">
                  <p className="font-medium">Not filed: addressed to an AI</p>
                  {d.filed.notFiled.map((t, i) => (
                    <p key={i} className="text-[14px] text-graphite">
                      &quot;{t}&quot;
                    </p>
                  ))}
                  <p className="text-[14px] text-graphite">It is not in the note and was never sent to Sully. If it was meant for the record, type it into the note yourself.</p>
                </div>
              </div>
            ) : null}
            <details className="rounded-[16px] border border-fog">
              <summary className="cursor-pointer p-4 text-[14px] font-medium">
                Spoken commands ({d.filed.commands.length}){d.filed.scratched.length ? `, ${d.filed.scratched.length} sentence${d.filed.scratched.length === 1 ? "" : "s"} removed with "scratch that"` : ""}
              </summary>
              <ul className="flex flex-col gap-1 px-4 pb-4 text-[14px]">
                {d.filed.commands.map((c, i) => (
                  <li key={i} className="grid grid-cols-[110px_1fr] gap-3">
                    <span className="text-graphite">&quot;{c.said.length > 40 ? `${c.said.slice(0, 40)}...` : c.said}&quot;</span>
                    <span className={c.kind === "scratch" ? "line-through decoration-graphite" : ""}>{c.did}</span>
                  </li>
                ))}
              </ul>
            </details>
            <details className="rounded-[16px] border border-fog">
              <summary className="cursor-pointer p-4 text-[14px] font-medium">Raw words from Sully</summary>
              <p className="px-4 pb-4 text-[14px] leading-relaxed text-graphite">{d.segments.map((s) => s.text).join(" ")}</p>
            </details>
          </Panel>

          {readOnly && !draft ? null : (
            <Panel title="2. Format the note">
              <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
                <ModeCard
                  icon={<Type aria-hidden className="h-5 w-5" strokeWidth={1.5} />}
                  title="Keep my words"
                  price="$0, no model"
                  text="Plain code puts your sentences under the template's headings, exactly as dictated."
                  active={draft?.mode === "keep"}
                  busy={busy === "keep"}
                  disabled={readOnly || signed || Boolean(busy) || running}
                  onClick={() => format("keep")}
                />
                <ModeCard
                  icon={<Sparkles aria-hidden className="h-5 w-5" strokeWidth={1.5} />}
                  title="Clean up"
                  price="$0.17 per note, Sully Note Generation"
                  text="Fixes grammar and punctuation in your words, nothing added. Plain-code checks compare it with your dictation; if one fails, one rewrite ($0.17 more)."
                  active={draft?.mode === "clean"}
                  busy={busy === "clean" || (running && d.draft.progress?.includes("Note Generation"))}
                  disabled={readOnly || signed || Boolean(busy) || running}
                  onClick={() => format("clean")}
                />
              </div>
              {draft?.mode === "clean" ? (
                <p className="text-[14px] text-graphite">
                  {draft.attempts === 1 ? "The first draft passed the checks." : draft.keptFirst ? "The checks failed, the rewrite was worse, so the first draft is shown with its problems listed." : "The first draft failed a check, so it was rewritten once with the problems listed."} {d.demo ? "Demo mode: this is the note Sully wrote when the eval ran this sample; nothing was sent." : `${noteCalls} Note Generation call${noteCalls === 1 ? "" : "s"} so far.`}
                </p>
              ) : null}
            </Panel>
          )}

          {draft && live ? (
            <Panel
              title="3. Review and sign"
              actions={
                <>
                  <Button variant="secondary" size="sm" onClick={() => setShowDiff((v) => !v)}>
                    {showDiff ? "Edit the note" : "Show changes"}
                  </Button>
                  {dirty ? (
                    <Button size="sm" onClick={saveEdits} disabled={Boolean(busy)}>
                      {busy === "save" ? <LoaderCircle aria-hidden className="h-4 w-4 animate-spin" strokeWidth={1.5} /> : <PenLine aria-hidden className="h-4 w-4" strokeWidth={1.5} />}
                      Save edits
                    </Button>
                  ) : null}
                </>
              }
            >
              <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-5">
                {live.checks.map((c) => (
                  <div key={c.id} className="flex items-center gap-2 rounded-[4px] bg-cream px-3 py-2 text-[14px]">
                    {c.pass ? <Check aria-hidden className="h-4 w-4 shrink-0" strokeWidth={1.5} /> : <X aria-hidden className="h-4 w-4 shrink-0" strokeWidth={2} />}
                    <span className={c.pass ? "" : "font-medium"}>{c.label}</span>
                    {c.detail !== "Pass" && c.detail !== "None" ? <span className="ml-auto text-[12px] text-graphite">{c.detail}</span> : null}
                  </div>
                ))}
              </div>
              {problems.length || notes.length ? <IssueList problems={problems} notes={notes} /> : null}

              <div className="hidden grid-cols-2 gap-4 text-[12px] font-medium tracking-[0.02em] text-graphite uppercase md:grid">
                <span>Dictated</span>
                <span>Note {showDiff ? "(changes marked)" : "(edit freely)"}</span>
              </div>
              {working.map((s) => {
                const dictated = d.filed.sections.find((f) => f.key === s.key);
                const source = dictated ? sectionText(dictated) : "";
                return (
                  <div key={s.key} className="grid grid-cols-1 gap-4 border-t border-fog pt-4 md:grid-cols-2">
                    <div className="flex flex-col gap-1">
                      <span className="text-[14px] font-medium">{s.title}</span>
                      <p className="text-[15px] leading-relaxed whitespace-pre-line text-graphite">{source || "Nothing dictated under this heading."}</p>
                    </div>
                    <div className="flex flex-col gap-1">
                      <span className="flex items-center gap-2 text-[14px] font-medium">
                        {s.title}
                        {s.edited || (edits[s.key] !== undefined && edits[s.key] !== draft.sections.find((x) => x.key === s.key)?.text) ? <Badge tone="outline">Edited by you</Badge> : null}
                      </span>
                      {showDiff || readOnly || signed ? (
                        <Diff before={source} after={s.text} />
                      ) : (
                        <Textarea aria-label={`${s.title} text`} rows={Math.max(3, Math.ceil(s.text.length / 70))} value={s.text} onChange={(e) => setEdits((x) => ({ ...x, [s.key]: e.target.value }))} />
                      )}
                    </div>
                  </div>
                );
              })}

              {readOnly ? null : signed ? (
                <div className="flex flex-col gap-4 rounded-[16px] bg-cream p-5">
                  <p className="flex items-center gap-2 font-medium">
                    <Check aria-hidden className="h-5 w-5" strokeWidth={1.5} />
                    Signed by {d.signed!.by} on {formatDate(d.signed!.at)}
                  </p>
                  <div className="flex flex-wrap gap-2">
                    <CopyButton text={noteAsText(draft.sections)} label="Copy for the EHR" />
                    <Link href={`/print/${d.id}`} className={buttonClass("secondary", "sm")}>
                      <ExternalLink aria-hidden className="h-4 w-4" strokeWidth={1.5} />
                      Print or save as PDF
                    </Link>
                  </div>
                </div>
              ) : (
                <div className="flex flex-col gap-3 rounded-[16px] bg-cream p-5">
                  {problems.length || notes.length ? (
                    <label className="flex items-start gap-3 text-[14px]">
                      <input type="checkbox" className="mt-1 h-4 w-4" checked={ack} onChange={(e) => setAck(e.target.checked)} />
                      I read the {problems.length + notes.length} flagged item{problems.length + notes.length === 1 ? "" : "s"} above and the note says what I dictated.
                    </label>
                  ) : (
                    <p className="text-[14px] text-graphite">Every check passed. Read the note once more, then sign.</p>
                  )}
                  <div className="flex flex-wrap items-center gap-2">
                    <Button onClick={sign} disabled={Boolean(busy) || dirty || ((problems.length > 0 || notes.length > 0) && !ack)}>
                      {busy === "sign" ? <LoaderCircle aria-hidden className="h-4 w-4 animate-spin" strokeWidth={1.5} /> : <Check aria-hidden className="h-4 w-4" strokeWidth={1.5} />}
                      Sign the note
                    </Button>
                    {dirty ? <span className="text-[14px] text-graphite">Save your edits first.</span> : null}
                    <CopyButton text={noteAsText(working)} label="Copy draft text" />
                  </div>
                </div>
              )}
            </Panel>
          ) : null}

          <ApiCallsPanel calls={d.calls} />
          <p className="text-[14px] text-graphite">
            <ClipboardCopy aria-hidden className="mr-1 inline h-4 w-4" strokeWidth={1.5} />
            Every request above has a curl (or code) you can paste. Costs: Streaming $0.39 per audio hour, Transcription $0.30 per audio hour, Note Generation $0.17 per note.
          </p>
        </div>
      </section>
    </div>
  );
}

function Tokens({ tokens }: { tokens: Token[] }) {
  return (
    <>
      {tokens.map((t, i) => (
        <span key={i}>
          {i ? " " : ""}
          {t.low ? (
            <span className="underline decoration-sky decoration-[3px] underline-offset-4" title={`Check this word: Sully was ${Math.round((t.c ?? 0) * 100)}% sure`}>
              {t.w}
            </span>
          ) : (
            t.w
          )}
        </span>
      ))}
    </>
  );
}

function Diff({ before, after }: { before: string; after: string }) {
  const ops = useMemo(() => wordDiff(before, after), [before, after]);
  return (
    <p className="text-[15px] leading-relaxed whitespace-pre-line">
      {ops.map((op, i) =>
        op.type === "same" ? (
          <span key={i}>{op.text} </span>
        ) : op.type === "add" ? (
          <ins key={i} className="bg-sky/30 no-underline" title="Not in your dictation">
            {op.text}{" "}
          </ins>
        ) : (
          <del key={i} className="text-graphite decoration-graphite" title="Dictated, not in the note">
            {op.text}{" "}
          </del>
        ),
      )}
    </p>
  );
}

function IssueList({ problems, notes }: { problems: Issue[]; notes: Issue[] }) {
  return (
    <div className="flex flex-col gap-3">
      {problems.length ? (
        <div className="flex flex-col gap-1 rounded-[16px] border border-ink p-4">
          <p className="flex items-center gap-2 font-medium">
            <TriangleAlert aria-hidden className="h-4 w-4" strokeWidth={1.5} />
            {problems.length} problem{problems.length === 1 ? "" : "s"} the checks found
          </p>
          <ul className="flex list-disc flex-col gap-1 pl-6 text-[14px]">
            {problems.map((p, i) => (
              <li key={i}>{p.text}</li>
            ))}
          </ul>
        </div>
      ) : null}
      {notes.length ? (
        <div className="flex flex-col gap-1 rounded-[16px] bg-cream p-4">
          <p className="font-medium">{notes.length} thing{notes.length === 1 ? "" : "s"} to check</p>
          <ul className="flex list-disc flex-col gap-1 pl-6 text-[14px]">
            {notes.map((p, i) => (
              <li key={i}>{p.text}</li>
            ))}
          </ul>
        </div>
      ) : null}
    </div>
  );
}

function ModeCard({ icon, title, price, text, active, busy, disabled, onClick }: { icon: React.ReactNode; title: string; price: string; text: string; active?: boolean; busy?: boolean; disabled: boolean; onClick: () => void }) {
  return (
    <div className={`flex flex-col gap-3 rounded-[16px] border p-5 ${active ? "border-ink" : "border-fog"}`}>
      <div className="flex items-center gap-2">
        {icon}
        <span className="text-[18px] font-medium">{title}</span>
        {active ? <Badge>Shown below</Badge> : null}
      </div>
      <span className="text-[14px] font-medium">{price}</span>
      <p className="text-[14px] text-graphite">{text}</p>
      <div>
        <Button size="sm" variant={active ? "secondary" : "primary"} onClick={onClick} disabled={disabled}>
          {busy ? <LoaderCircle aria-hidden className="h-4 w-4 animate-spin" strokeWidth={1.5} /> : null}
          {busy ? "Working" : active ? "Run again" : `Use ${title.toLowerCase()}`}
        </Button>
      </div>
    </div>
  );
}
