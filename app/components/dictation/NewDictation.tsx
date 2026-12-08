"use client";

import { FileAudio, LoaderCircle, Mic, Play, Square, Upload } from "lucide-react";
import { useRouter } from "next/navigation";
import { useEffect, useMemo, useRef, useState } from "react";
import { Badge } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import { ErrorNotice } from "@/components/ui/ErrorNotice";
import { Field, Input, Select, Textarea } from "@/components/ui/Field";
import { CHUNK_SAMPLES, closeMessage, decodeTo16k, downsample, SAMPLE_RATE, TAP_WORKLET, toBase64 } from "@/lib/audio";
import { api, asAppError, postJson } from "@/lib/client";
import { fileDictation, sectionText } from "@/lib/commands";
import { formatSeconds } from "@/lib/format";
import type { Templates } from "@/lib/templates-core";
import type { ApiCall, AppError, Segment, TemplateKey } from "@/lib/types";

export type SampleOption = { slug: string; title: string; template: TemplateKey; patient: { name: string; dob?: string }; trap: string; hasAudio: boolean; hasStream: boolean; seconds?: number };

type TokenResponse = { token: string; accountId: string; url: string; call: ApiCall };
type Phase = "idle" | "connecting" | "recording" | "finishing" | "saving";
type Source = "mic" | "sample" | "upload";

const STREAM_PRICE_PER_HOUR = 0.39;
const NOTE_PRICE = 0.17;

/** The new-dictation screen: patient, template, words to boost, then dictate live, stream a sample, or upload. */
export function NewDictation({ templates, samples, wordBoost, demo, lowConfidence }: { templates: Templates; samples: SampleOption[]; wordBoost: string[]; demo: boolean; lowConfidence: number }) {
  const router = useRouter();
  const first = demo ? samples[0] : undefined;
  const [source, setSource] = useState<Source>(demo ? "sample" : "mic");
  const [sample, setSample] = useState(samples[0]?.slug ?? "");
  const [patientName, setPatientName] = useState(first?.patient.name ?? "");
  const [dob, setDob] = useState(first?.patient.dob ?? "");
  const [template, setTemplate] = useState<TemplateKey>(first?.template ?? "progress_note");
  const [boost, setBoost] = useState(wordBoost.join("\n"));
  const [file, setFile] = useState<File | null>(null);
  const [phase, setPhase] = useState<Phase>("idle");
  const [error, setError] = useState<AppError | null>(null);
  const [finals, setFinals] = useState<Segment[]>([]);
  const [partial, setPartial] = useState("");
  const [elapsed, setElapsed] = useState(0);
  const [level, setLevel] = useState(0);

  const ws = useRef<WebSocket | null>(null);
  const stopAudio = useRef<() => void>(() => {});
  const sentSamples = useRef(0);
  const finalsRef = useRef<Segment[]>([]);
  const stats = useRef({ connectedAt: 0, partials: 0, firstFinalMs: 0, closeCode: 0 });
  const tokenCall = useRef<ApiCall | null>(null);
  const quietTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const sessionBoost = useRef<string[]>([]);

  const chosen = samples.find((s) => s.slug === sample);
  /** Choosing a sample fills in its patient and template. */
  function pickSample(slug: string) {
    const s = samples.find((x) => x.slug === slug);
    setSample(slug);
    if (!s) return;
    setPatientName(s.patient.name);
    setDob(s.patient.dob ?? "");
    setTemplate(s.template);
  }

  // Live preview: the same plain code that files the saved dictation.
  const preview = useMemo(() => {
    if (!finals.length) return null;
    const filed = fileDictation(finals, templates[template], lowConfidence);
    return filed.sections.filter((s) => s.paragraphs.some((p) => p.length)).map((s) => ({ title: s.title, text: sectionText(s) }));
  }, [finals, templates, template, lowConfidence]);

  useEffect(() => {
    if (phase !== "recording") return;
    const started = Date.now() - elapsed * 1000;
    const t = setInterval(() => setElapsed((Date.now() - started) / 1000), 250);
    return () => clearInterval(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [phase]);

  useEffect(() => () => cleanup(), []);

  function cleanup() {
    stopAudio.current();
    stopAudio.current = () => {};
    clearTimeout(quietTimer.current);
    if (ws.current && ws.current.readyState <= 1) ws.current.close(1000, "Page closed");
    ws.current = null;
  }

  function boostList(): string[] {
    const words = boost.split(/[\n,]/).map((w) => w.trim()).filter(Boolean);
    // The patient's name helps Sully spell it (a name it has never heard is the most common miss).
    const name = patientName.trim().split(/\s+/).filter((w) => w.length > 2);
    return [...new Set([...words, ...name])].slice(0, 100);
  }

  function sendPcm(samples: Int16Array) {
    if (ws.current?.readyState !== WebSocket.OPEN) return;
    ws.current.send(JSON.stringify({ audio: toBase64(samples) }));
    sentSamples.current += samples.length;
  }

  async function start() {
    setError(null);
    if (!patientName.trim()) return setError({ title: "Add the patient", message: "Enter the patient's name before you dictate." });
    if (source === "sample" && !chosen?.hasAudio) return setError({ title: "No recording", message: "This sample has no recording." });
    finalsRef.current = [];
    setFinals([]);
    setPartial("");
    setElapsed(0);
    sentSamples.current = 0;
    stats.current = { connectedAt: 0, partials: 0, firstFinalMs: 0, closeCode: 0 };
    setPhase("connecting");
    try {
      // Save the clinician's boost list for next time (it is theirs, not the patient's).
      const own = boost.split(/[\n,]/).map((w) => w.trim()).filter(Boolean);
      await api("/api/me", { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ wordBoost: own }) }).catch(() => undefined);

      // Prepare the audio first so the paid session starts only when there is something to send.
      let audio: { pcm?: Int16Array; buffer?: AudioBuffer } = {};
      if (source === "sample") {
        const res = await fetch(`/api/samples/${chosen!.slug}/audio`);
        if (!res.ok) throw new Error("Could not load the sample recording.");
        audio = await decodeTo16k(await res.arrayBuffer());
      }
      const mic = source === "mic" ? await navigator.mediaDevices.getUserMedia({ audio: { channelCount: 1, echoCancellation: true, noiseSuppression: true } }) : null;

      const t = await postJson<TokenResponse>("/api/stream/token", {});
      tokenCall.current = t.call;
      sessionBoost.current = boostList();
      const url = new URL(t.url);
      url.searchParams.set("account_id", t.accountId);
      url.searchParams.set("api_token", t.token);
      url.searchParams.set("sample_rate", String(SAMPLE_RATE));
      url.searchParams.set("encoding", "linear16");
      url.searchParams.set("language", "en");
      if (sessionBoost.current.length) url.searchParams.set("word_boost", JSON.stringify(sessionBoost.current));

      const socket = new WebSocket(url);
      ws.current = socket;
      socket.onmessage = (ev) => {
        const m = JSON.parse(String(ev.data)) as { type: string; status?: string; text?: string; is_final?: boolean; isFinal?: boolean; audio_start?: number; audio_end?: number; words?: Array<{ word: string; punctuated_word?: string; confidence?: number; start?: number; end?: number }>; error?: string; code?: string };
        if (m.type === "status" && m.status === "connected" && !stats.current.connectedAt) {
          stats.current.connectedAt = Date.now();
          setPhase("recording");
          if (mic) startMic(mic);
          else startSample(audio.pcm!, audio.buffer!);
        } else if (m.type === "transcript") {
          if (m.is_final ?? m.isFinal) {
            if (!stats.current.firstFinalMs) stats.current.firstFinalMs = Date.now() - stats.current.connectedAt;
            const seg: Segment = { text: m.text ?? "", start: m.audio_start, end: m.audio_end, words: (m.words ?? []).map((w) => ({ w: w.punctuated_word ?? w.word, c: w.confidence, start: w.start, end: w.end })) };
            finalsRef.current = [...finalsRef.current, seg];
            setFinals(finalsRef.current);
            setPartial("");
          } else {
            stats.current.partials++;
            setPartial(m.text ?? "");
          }
          if (ws.current && phaseRef.current === "finishing") closeSoon();
        } else if (m.type === "error") {
          setError({ title: "Sully Streaming error", message: `${m.error ?? "Unknown error"}${m.code ? ` (${m.code})` : ""}` });
        }
      };
      socket.onclose = (ev) => {
        stats.current.closeCode = ev.code;
        stopAudio.current();
        const problem = closeMessage(ev.code, ev.reason);
        if (problem && !finalsRef.current.length) {
          setError(problem);
          setPhase("idle");
          return;
        }
        if (finalsRef.current.length) void save();
        else {
          setPhase("idle");
          if (!problem && stats.current.connectedAt) setError({ title: "Nothing heard", message: "Sully did not hear any words. Check the microphone and try again." });
          else if (!stats.current.connectedAt) setError({ title: "Could not connect", message: "The stream closed before Sully was ready. Check your keys and network, then try again." });
        }
      };
    } catch (err) {
      cleanup();
      setPhase("idle");
      const e = asAppError(err);
      setError(e.title === "Something went wrong" && /Permission|NotAllowed/i.test(e.message) ? { title: "Microphone blocked", message: "Allow the microphone for this site in the browser, then try again." } : e);
    }
  }

  const phaseRef = useRef<Phase>("idle");
  useEffect(() => {
    phaseRef.current = phase;
  }, [phase]);

  function startMic(stream: MediaStream) {
    const ctx = new AudioContext();
    const blobUrl = URL.createObjectURL(new Blob([TAP_WORKLET], { type: "application/javascript" }));
    let pending = new Int16Array(0);
    let stopped = false;
    void ctx.audioWorklet.addModule(blobUrl).then(() => {
      if (stopped) return;
      const node = new AudioWorkletNode(ctx, "tap");
      ctx.createMediaStreamSource(stream).connect(node);
      node.port.onmessage = (e: MessageEvent<Float32Array>) => {
        const f = e.data;
        let peak = 0;
        for (let i = 0; i < f.length; i += 8) peak = Math.max(peak, Math.abs(f[i]));
        setLevel(peak);
        const chunk = downsample(f, ctx.sampleRate);
        const merged = new Int16Array(pending.length + chunk.length);
        merged.set(pending);
        merged.set(chunk, pending.length);
        let o = 0;
        for (; o + CHUNK_SAMPLES <= merged.length; o += CHUNK_SAMPLES) sendPcm(merged.slice(o, o + CHUNK_SAMPLES));
        pending = merged.slice(o);
      };
    });
    stopAudio.current = () => {
      stopped = true;
      stream.getTracks().forEach((tr) => tr.stop());
      void ctx.close();
      URL.revokeObjectURL(blobUrl);
      setLevel(0);
    };
  }

  function startSample(pcm: Int16Array, buffer: AudioBuffer) {
    // Play it out loud and send it at real-time speed, exactly like a microphone would.
    const ctx = new AudioContext();
    const src = ctx.createBufferSource();
    src.buffer = buffer;
    src.connect(ctx.destination);
    src.start();
    let o = 0;
    const timer = setInterval(() => {
      if (o >= pcm.length) {
        clearInterval(timer);
        finish();
        return;
      }
      const chunk = pcm.slice(o, o + CHUNK_SAMPLES);
      let peak = 0;
      for (let i = 0; i < chunk.length; i += 8) peak = Math.max(peak, Math.abs(chunk[i]) / 0x8000);
      setLevel(peak);
      sendPcm(chunk);
      o += CHUNK_SAMPLES;
    }, 100);
    stopAudio.current = () => {
      clearInterval(timer);
      try {
        src.stop();
      } catch {
        // already stopped
      }
      void ctx.close();
      setLevel(0);
    };
  }

  function closeSoon() {
    clearTimeout(quietTimer.current);
    quietTimer.current = setTimeout(() => ws.current?.close(1000, "Audio complete"), 2_000);
  }

  /** Stop: two seconds of silence so Sully finalizes the last words, then close after 2 s with no new message. */
  function finish() {
    if (phaseRef.current !== "recording") return;
    stopAudio.current();
    stopAudio.current = () => {};
    setPhase("finishing");
    phaseRef.current = "finishing";
    for (let i = 0; i < 20; i++) sendPcm(new Int16Array(CHUNK_SAMPLES));
    closeSoon();
    // Never wait more than 10 seconds for the last results.
    setTimeout(() => ws.current?.readyState === WebSocket.OPEN && ws.current.close(1000, "Audio complete"), 10_000);
  }

  async function save() {
    setPhase("saving");
    try {
      const seconds = sentSamples.current / SAMPLE_RATE;
      const { id } = await postJson<{ id: string }>("/api/dictations", {
        source: source === "sample" ? "sample" : "live",
        sample: source === "sample" ? sample : undefined,
        patientName,
        dob: dob || undefined,
        template,
        segments: finalsRef.current,
        seconds: Math.max(0, seconds - 2), // the 2 s of closing silence is not the clinician's audio
        tokenCall: tokenCall.current,
        session: { connectedMs: Date.now() - stats.current.connectedAt, closeCode: stats.current.closeCode, wordBoost: sessionBoost.current, messages: finalsRef.current.length + stats.current.partials, partials: stats.current.partials, firstFinalMs: stats.current.firstFinalMs },
      });
      router.push(`/dictations/${id}`);
    } catch (err) {
      setError(asAppError(err));
      setPhase("idle");
    }
  }

  async function upload() {
    setError(null);
    if (!patientName.trim()) return setError({ title: "Add the patient", message: "Enter the patient's name first." });
    if (!file) return setError({ title: "No recording", message: "Choose an audio file first." });
    setPhase("saving");
    try {
      const form = new FormData();
      form.append("audio", file);
      form.append("patientName", patientName);
      if (dob) form.append("dob", dob);
      form.append("template", template);
      const { id } = await api<{ id: string }>("/api/dictations", { method: "POST", body: form });
      router.push(`/dictations/${id}`);
    } catch (err) {
      setError(asAppError(err));
      setPhase("idle");
    }
  }

  async function openSaved() {
    setError(null);
    setPhase("saving");
    try {
      const { id } = await postJson<{ id: string }>("/api/dictations", { source: "saved", sample });
      router.push(`/dictations/${id}`);
    } catch (err) {
      setError(asAppError(err));
      setPhase("idle");
    }
  }

  const busy = phase !== "idle";
  const liveCost = (elapsed / 3600) * STREAM_PRICE_PER_HOUR;

  return (
    <div className="grid grid-cols-1 gap-6 lg:grid-cols-[380px_1fr]">
      <div className="flex flex-col gap-5 rounded-[16px] border border-fog bg-paper p-6">
        <div className="flex flex-col gap-2">
          <span className="text-[14px] font-medium">Audio</span>
          <div className="grid grid-cols-3 gap-2" role="radiogroup" aria-label="Audio source">
            {(
              [
                ["mic", "Microphone", Mic],
                ["sample", "Sample", Play],
                ["upload", "Upload", Upload],
              ] as const
            ).map(([key, label, Icon]) => (
              <button
                key={key}
                type="button"
                role="radio"
                aria-checked={source === key}
                disabled={busy}
                onClick={() => {
                  setSource(key);
                  if (key === "sample") pickSample(sample);
                }}
                className={`flex flex-col items-center gap-1 rounded-[16px] border px-2 py-3 text-[14px] ${source === key ? "border-ink bg-cream font-medium" : "border-fog hover:border-silver"}`}
              >
                <Icon aria-hidden className="h-4 w-4" strokeWidth={1.5} />
                {label}
              </button>
            ))}
          </div>
        </div>

        {source === "sample" ? (
          <Field label="Sample dictation" htmlFor="sample" hint={chosen ? `Tests: ${chosen.trap}` : undefined}>
            <Select id="sample" value={sample} disabled={busy} onChange={(e) => pickSample(e.target.value)}>
              {samples.map((s) => (
                <option key={s.slug} value={s.slug}>
                  {s.title}
                </option>
              ))}
            </Select>
          </Field>
        ) : null}

        <Field label="Patient name" htmlFor="patient">
          <Input id="patient" value={patientName} disabled={busy} onChange={(e) => setPatientName(e.target.value)} placeholder="e.g. Maria Santos" autoComplete="off" />
        </Field>
        <Field label="Date of birth (optional)" htmlFor="dob">
          <Input id="dob" type="date" value={dob} disabled={busy} onChange={(e) => setDob(e.target.value)} />
        </Field>
        <Field label="Template" htmlFor="template" hint="Say a heading to move to it: &quot;Findings.&quot; &quot;Go back to impression.&quot;">
          <Select id="template" value={template} disabled={busy} onChange={(e) => setTemplate(e.target.value as TemplateKey)}>
            {(Object.keys(templates) as TemplateKey[]).map((k) => (
              <option key={k} value={k}>
                {templates[k].label}
              </option>
            ))}
          </Select>
        </Field>
        {source !== "upload" ? (
          <Field label="Words to boost" htmlFor="boost" hint="One per line: names and rare medicines you say often. Sent to Sully Streaming as word_boost. The patient's name is added for this session.">
            <Textarea id="boost" rows={4} value={boost} disabled={busy} onChange={(e) => setBoost(e.target.value)} />
          </Field>
        ) : (
          <Field label="Recording" htmlFor="file" hint="WAV, MP3, M4A, WebM or FLAC, up to 50 MB. Sent to Sully Transcription ($0.30 per audio hour), then the job is deleted from Sully.">
            <Input id="file" type="file" accept="audio/*" disabled={busy} onChange={(e) => setFile(e.target.files?.[0] ?? null)} />
          </Field>
        )}

        <div className="flex flex-col gap-2">
          {source === "upload" ? (
            <Button onClick={upload} disabled={busy || demo}>
              {phase === "saving" ? <LoaderCircle aria-hidden className="h-4 w-4 animate-spin" strokeWidth={1.5} /> : <FileAudio aria-hidden className="h-4 w-4" strokeWidth={1.5} />}
              {phase === "saving" ? "Transcribing" : "Transcribe and file"}
            </Button>
          ) : phase === "recording" ? (
            <Button onClick={finish}>
              <Square aria-hidden className="h-4 w-4" strokeWidth={1.5} />
              Stop
            </Button>
          ) : (
            <Button onClick={start} disabled={busy || demo}>
              {busy ? <LoaderCircle aria-hidden className="h-4 w-4 animate-spin" strokeWidth={1.5} /> : source === "mic" ? <Mic aria-hidden className="h-4 w-4" strokeWidth={1.5} /> : <Play aria-hidden className="h-4 w-4" strokeWidth={1.5} />}
              {phase === "connecting" ? "Connecting" : phase === "finishing" ? "Finishing" : phase === "saving" ? "Saving" : source === "mic" ? "Start dictating" : "Stream the sample live"}
            </Button>
          )}
          {source === "sample" && chosen?.hasStream ? (
            <Button variant="secondary" onClick={openSaved} disabled={busy}>
              Open the saved result ($0)
            </Button>
          ) : null}
          {demo ? <p className="text-[12px] text-graphite">Demo mode: live dictation and uploads need your Sully keys. The saved sample results work without them.</p> : null}
        </div>
        {error ? <ErrorNotice error={error} /> : null}
      </div>

      <div className="flex min-h-[420px] flex-col gap-4 rounded-[16px] bg-cream p-6">
        <div className="flex flex-wrap items-center gap-3">
          <h2 className="text-[18px] font-medium">What Sully hears</h2>
          {phase === "recording" ? <Badge tone="sky">Live</Badge> : null}
          <span className="text-[14px] text-graphite">{formatSeconds(elapsed)}</span>
          <span className="text-[14px] text-graphite">Streaming so far ${liveCost.toFixed(4)}</span>
          <span className="ml-auto h-2 w-28 overflow-hidden rounded-full bg-fog" aria-hidden>
            <span className="block h-full bg-ink transition-[width] duration-100" style={{ width: `${Math.min(100, level * 140)}%` }} />
          </span>
        </div>
        {!finals.length && !partial ? (
          <div className="flex flex-1 flex-col items-center justify-center gap-3 text-center text-graphite">
            <Mic aria-hidden className="h-8 w-8" strokeWidth={1.5} />
            <p className="max-w-md text-[14px]">
              Final words show in black, words Sully may still change in grey. Say &quot;period&quot;, &quot;comma&quot;, &quot;new paragraph&quot;, &quot;scratch that&quot;, or a heading such as &quot;Impression&quot;. Formatting with Note Generation later costs ${NOTE_PRICE.toFixed(2)} per note.
            </p>
          </div>
        ) : (
          <div className="grid grid-cols-1 gap-4 xl:grid-cols-2">
            <div className="rounded-[16px] bg-paper p-5 text-[16px] leading-relaxed" aria-live="polite">
              <span>{finals.map((s) => s.text).join(" ")} </span>
              <span className="text-graphite/70">{partial}</span>
            </div>
            <div className="flex flex-col gap-3 rounded-[16px] bg-paper p-5">
              <span className="text-[12px] font-medium tracking-[0.02em] text-graphite uppercase">Filed so far (plain code)</span>
              {preview?.map((s) => (
                <div key={s.title} className="flex flex-col gap-1">
                  <span className="text-[14px] font-medium">{s.title}</span>
                  <p className="text-[14px] whitespace-pre-line text-graphite">{s.text}</p>
                </div>
              ))}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
