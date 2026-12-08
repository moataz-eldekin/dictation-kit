/**
 * Streams an audio file to Sully Streaming at real-time speed, the way the browser does.
 * Used by the eval. Needs ffmpeg on PATH (to turn the file into 16 kHz 16-bit mono PCM).
 *
 *   npx tsx scripts/stream-file.ts test-data/dictations/01-chest-ct-left-right/audio.m4a hydralazine,cefazolin
 *
 * Prints JSON: { segments, seconds, tokenMs, sessionMs, closeCode, wordBoost }.
 */
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import path from "node:path";

const APP = path.resolve(__dirname, "..");

export type StreamResult = { segments: Array<{ text: string; start?: number; end?: number; words: Array<{ w: string; c?: number; start?: number; end?: number }> }>; seconds: number; tokenMs: number; sessionMs: number; closeCode: number; wordBoost: string[] };

export function loadEnv(): Record<string, string | undefined> {
  const env: Record<string, string> = {};
  try {
    for (const line of readFileSync(path.join(APP, ".env.local"), "utf8").split("\n")) {
      const m = line.match(/^([A-Z0-9_]+)=(.*)$/);
      if (m) env[m[1]] = m[2].replace(/^["']|["']$/g, "").trim();
    }
  } catch {}
  return { ...env, ...process.env };
}

export function pcmOf(file: string): Buffer {
  return execFileSync("ffmpeg", ["-loglevel", "error", "-i", file, "-ac", "1", "-ar", "16000", "-f", "s16le", "-"], { maxBuffer: 1 << 28 });
}

/** Streams PCM to Sully. chunkMs = 100 sends 3,200 bytes every 100 ms (real time). */
export async function streamPcm(pcm: Buffer, { wordBoost = [] as string[], chunkMs = 100, onPartial }: { wordBoost?: string[]; chunkMs?: number; onPartial?: (t: string) => void } = {}): Promise<StreamResult> {
  const env = loadEnv();
  const base = (env.SULLY_API_BASE_URL || "https://api.sully.ai").replace(/\/+$/, "");
  const t0 = Date.now();
  const r = await fetch(`${base}/v1/audio/transcriptions/stream/token`, {
    method: "POST",
    headers: { "X-Account-Id": env.SULLY_ACCOUNT_ID ?? "", "X-Api-Key": env.SULLY_API_KEY ?? "", "Content-Type": "application/json" },
    body: JSON.stringify({ expiresIn: 300 }),
  });
  if (!r.ok) throw new Error(`token ${r.status}: ${await r.text()}`);
  const token = (await r.json()).data.token;
  const tokenMs = Date.now() - t0;

  const u = new URL("/v1/audio/transcriptions/stream", base);
  u.protocol = "wss:";
  u.searchParams.set("account_id", env.SULLY_ACCOUNT_ID ?? "");
  u.searchParams.set("api_token", token);
  u.searchParams.set("sample_rate", "16000");
  u.searchParams.set("encoding", "linear16");
  u.searchParams.set("language", "en");
  if (wordBoost.length) u.searchParams.set("word_boost", JSON.stringify(wordBoost));

  // 2 seconds of silence at the end so Sully finalizes the last words.
  const audio = Buffer.concat([pcm, Buffer.alloc(64000)]);
  const seconds = pcm.length / 32000;
  return await new Promise((resolve, reject) => {
    const ws = new WebSocket(u);
    const segments: StreamResult["segments"] = [];
    let quiet: ReturnType<typeof setTimeout> | undefined;
    let sent = false;
    let connectedAt = 0;
    const closeLater = () => {
      clearTimeout(quiet);
      quiet = setTimeout(() => ws.close(1000, "Audio complete"), 2500);
    };
    ws.onmessage = async (ev) => {
      const m = JSON.parse(String(ev.data));
      if (m.type === "status" && m.status === "connected" && !connectedAt) {
        connectedAt = Date.now();
        const step = (32000 * chunkMs) / 1000;
        for (let o = 0; o < audio.length; o += step) {
          ws.send(JSON.stringify({ audio: audio.subarray(o, o + step).toString("base64") }));
          await new Promise((res) => setTimeout(res, chunkMs));
        }
        sent = true;
        closeLater();
      } else if (m.type === "transcript") {
        if (m.is_final ?? m.isFinal) {
          segments.push({
            text: m.text,
            start: m.audio_start,
            end: m.audio_end,
            words: (m.words || []).map((w: { word: string; punctuated_word?: string; confidence?: number; start?: number; end?: number }) => ({ w: w.punctuated_word ?? w.word, c: w.confidence, start: w.start, end: w.end })),
          });
        } else onPartial?.(m.text);
        if (sent) closeLater();
      } else if (m.type === "error") {
        reject(new Error(`stream error ${m.code}: ${m.error}`));
      }
    };
    let errorMessage = "";
    ws.onerror = (e) => {
      errorMessage = (e as unknown as { message?: string }).message || "websocket error";
    };
    ws.onclose = (e) => {
      clearTimeout(quiet);
      if (!connectedAt || (e.code !== 1000 && !sent)) {
        reject(new Error(`stream closed before the audio was sent: code ${e.code} ${e.reason || errorMessage}`));
        return;
      }
      resolve({ segments, seconds, tokenMs, sessionMs: connectedAt ? Date.now() - connectedAt : 0, closeCode: e.code, wordBoost });
    };
  });
}

if (require.main === module) {
  const file = process.argv[2];
  const boost = (process.argv[3] || "").split(",").filter(Boolean);
  streamPcm(pcmOf(file), { wordBoost: boost }).then((out) => console.log(JSON.stringify(out)));
}
