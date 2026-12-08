import path from "node:path";

/** Local JSON store for accounts, dictations and API call logs (gitignored). */
export const DATA_DIR = path.join(process.cwd(), "data");

/** Sample dictations shipped with the kit (script, answer key, audio). */
export const TEST_DATA_DIR = path.join(process.cwd(), "test-data");

/** Upload size limit (Sully Transcription accepts up to 100 MiB). */
export const MAX_UPLOAD_BYTES = 50 * 1024 * 1024;
/** How long the upload route waits for Transcription to finish. */
export const TRANSCRIBE_WAIT_MS = 240_000;

/** The letterhead on the printed note (fixed app text). */
export const CLINIC_FILE = path.join(process.cwd(), "config", "clinic.json");
/** Templates: sections and the words that move the text to each one. */
export const TEMPLATES_FILE = path.join(process.cwd(), "config", "templates.json");
/** Check settings: confidence threshold, allowed grammar words, sound-alike medicines. */
export const CHECK_RULES_FILE = path.join(process.cwd(), "config", "check-rules.json");
/** Medicine names the checks look for. */
export const MEDICINES_FILE = path.join(process.cwd(), "config", "medicines.txt");

/** Sully prices (US dollars) used for the cost shown next to each call. */
export const PRICES = {
  streamingPerHour: 0.39,
  transcriptionPerHour: 0.3,
  notePerRequest: 0.17,
};

export type SullyConfig = {
  accountId: string;
  apiKey: string;
  baseUrl: string;
  demo: boolean;
};

/** Reads Sully settings from .env.local. Without an API key the app runs in demo mode. */
export function getSullyConfig(): SullyConfig {
  const apiKey = (process.env.SULLY_API_KEY ?? "").trim();
  const accountId = (process.env.SULLY_ACCOUNT_ID ?? "").trim();
  const baseUrl = ((process.env.SULLY_API_BASE_URL ?? "").trim() || "https://api.sully.ai").replace(/\/+$/, "");
  return { accountId, apiKey, baseUrl, demo: apiKey === "" };
}

export function isDemoMode(): boolean {
  return getSullyConfig().demo;
}
