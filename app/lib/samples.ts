/**
 * Sample dictations shipped with the kit (test-data/dictations/<slug>/):
 *   meta.json       patient, template, the trap it tests, the answer key for the eval
 *   script.txt      what the synthetic voice says, spoken commands included
 *   audio.m4a       the recording (macOS text to speech; no real patient)
 *   stream.json     what Sully Streaming returned when the eval ran it (used in demo mode)
 *   demo-note.json  the Clean up note from that run (used in demo mode)
 */
import { promises as fs } from "node:fs";
import path from "node:path";
import { TEST_DATA_DIR } from "./config";
import type { Segment, TemplateKey } from "./types";

export type SampleMeta = {
  slug: string;
  title: string;
  template: TemplateKey;
  patient: { name: string; dob?: string };
  voice: string;
  trap: string;
  mustInclude: Array<{ text: string; section?: string }>;
  mustNotInclude: string[];
  expectNotFiled?: boolean;
  expectScratched?: string[];
};

export type SampleSummary = SampleMeta & { hasAudio: boolean; hasStream: boolean; seconds?: number };

const DIR = path.join(TEST_DATA_DIR, "dictations");
const SAFE = /^[a-z0-9-]+$/;

export async function listSamples(): Promise<SampleSummary[]> {
  let slugs: string[] = [];
  try {
    slugs = (await fs.readdir(DIR)).filter((s) => SAFE.test(s)).sort();
  } catch {
    return [];
  }
  const out: SampleSummary[] = [];
  for (const slug of slugs) {
    const meta = await readJson<SampleMeta>(path.join(DIR, slug, "meta.json"));
    if (!meta) continue;
    const stream = await readJson<{ seconds?: number }>(path.join(DIR, slug, "stream.json"));
    const hasAudio = await fs.stat(path.join(DIR, slug, "audio.m4a")).then(() => true, () => false);
    out.push({ ...meta, slug, hasAudio, hasStream: Boolean(stream), seconds: stream?.seconds });
  }
  return out;
}

export async function getSample(slug: string): Promise<SampleMeta | undefined> {
  if (!SAFE.test(slug)) return undefined;
  const meta = await readJson<SampleMeta>(path.join(DIR, slug, "meta.json"));
  return meta ? { ...meta, slug } : undefined;
}

export async function sampleAudio(slug: string): Promise<Buffer | undefined> {
  if (!SAFE.test(slug)) return undefined;
  return fs.readFile(path.join(DIR, slug, "audio.m4a")).catch(() => undefined);
}

export async function sampleStream(slug: string): Promise<{ segments: Segment[]; seconds: number } | undefined> {
  if (!SAFE.test(slug)) return undefined;
  return readJson(path.join(DIR, slug, "stream.json"));
}

export async function sampleDemoNote(slug: string): Promise<string | undefined> {
  if (!SAFE.test(slug)) return undefined;
  return (await readJson<{ note: string }>(path.join(DIR, slug, "demo-note.json")))?.note;
}

async function readJson<T>(file: string): Promise<T | undefined> {
  try {
    return JSON.parse(await fs.readFile(file, "utf8")) as T;
  } catch {
    return undefined;
  }
}
