// Shared types used by the server and the browser.

export type Credential = "MD" | "DO" | "NP" | "PA" | "RN" | "Other";

/** admin manages accounts; provider = a clinician who dictates, reviews and signs notes. */
export type Role = "admin" | "provider";

export type ProviderProfile = {
  credentials: Credential;
  specialty: string;
  npi?: string;
  /** Words this clinician says often (names, rare drugs). Sent to Sully Streaming as word_boost. */
  wordBoost?: string[];
};

/** A logged-in account as the app sees it (never includes the password hash). */
export type User = {
  id: string;
  role: Role;
  email: string;
  name: string;
  createdAt: string;
} & Partial<ProviderProfile>;

/** A clinician account: a user with a profile. */
export type Provider = User & ProviderProfile & { role: "provider" };

/** What is saved in data/accounts.json. */
export type StoredAccount = User & { passwordHash: string };

/** A friendly error that is safe to show in the UI. */
export type AppError = {
  title: string;
  message: string;
  status?: number | null;
  code?: string;
  requestId?: string;
};

/** One request made to Sully, recorded for the developer panel. */
export type ApiCall = {
  id: string;
  label: string;
  method: string;
  path: string;
  requestHeaders: Record<string, string>;
  requestBody?: string; // truncated for display
  status: number | null;
  ok: boolean;
  latencyMs: number;
  requestId?: string;
  responsePreview?: string;
  error?: string;
  curl: string;
  demo: boolean;
  note?: string;
  usage?: { promptTokens: number; completionTokens: number };
  /** What this call cost in US dollars, from the Sully price list. */
  cost?: number;
  /** Seconds of audio, for Streaming and Transcription. */
  audioSeconds?: number;
  at: string;
};

// ---------- Dictation ----------

export type TemplateKey = "radiology" | "op_note" | "consult_letter" | "progress_note";

/** One word as Sully heard it. c = confidence 0-1. */
export type Word = { w: string; c?: number; start?: number; end?: number };

/** One final result from Sully Streaming (or the whole upload transcript as one segment). */
export type Segment = { text: string; start?: number; end?: number; words: Word[] };

/** A word in the filed text. low = Sully was not sure of it (shown as "check this word"). */
export type Token = { w: string; c?: number; low?: boolean };

export type Sentence = { id: string; tokens: Token[] };

/** One section of the template, with the clinician's sentences filed under it. */
export type FiledSection = { key: string; title: string; paragraphs: Sentence[][] };

/** What a spoken command did, shown to the clinician next to the transcript. */
export type CommandLog = {
  kind: "heading" | "punctuation" | "paragraph" | "scratch" | "title" | "not_filed";
  /** The words the clinician said, e.g. "scratch that". */
  said: string;
  /** What the app did, in plain words. */
  did: string;
};

/** The transcript after the spoken commands ran (plain code, no model). */
export type Filed = {
  sections: FiledSection[];
  /** Sentences removed by "scratch that". */
  scratched: string[];
  /** Sentences addressed to an AI. Never filed, never sent to Sully. */
  notFiled: string[];
  commands: CommandLog[];
  /** Words under the confidence threshold. */
  lowWords: Array<{ w: string; c: number; sentenceId: string }>;
};

/** A section of the note the clinician signs. */
export type NoteSection = { key: string; title: string; text: string; edited?: boolean };

export type FormatMode = "keep" | "clean";

export type CheckId = "numbers" | "medicines" | "sides" | "negatives" | "coverage" | "added" | "sections" | "not_filed" | "sound_alike" | "unknown_medicine" | "low_words";
export type Issue = {
  check: CheckId;
  text: string;
  section?: string;
  /** Notes for the clinician to read; they do not trigger a rewrite. */
  note?: boolean;
};
export type CheckResult = { id: CheckId; label: string; pass: boolean; detail: string };

export type NoteDraft = {
  mode: FormatMode;
  sections: NoteSection[];
  checks: CheckResult[];
  issues: Issue[];
  /** 1 = first try passed, 2 = after the one rewrite. Always 1 for "Keep my words". */
  attempts: number;
  /** When a rewrite still failed and the first draft had fewer problems, the first draft is kept. */
  keptFirst?: boolean;
};

export type Step<T> = {
  status: "idle" | "running" | "done" | "error";
  startedAt?: string;
  finishedAt?: string;
  progress?: string;
  result?: T;
  error?: AppError;
};

export type Dictation = {
  id: string;
  createdAt: string;
  updatedAt: string;
  demo: boolean;
  provider: Pick<Provider, "id" | "name" | "credentials" | "specialty">;
  patient: { name: string; dob?: string };
  template: TemplateKey;
  /** live = browser mic, sample = a sample recording streamed live, upload = a file sent to Transcription. */
  source: "live" | "sample" | "upload";
  sourceName: string;
  sample?: string;
  /** Seconds of audio Sully heard. */
  seconds: number;
  segments: Segment[];
  filed: Filed;
  draft: Step<NoteDraft>;
  signed?: { by: string; at: string; acknowledgedIssues: number };
  calls: ApiCall[];
};
