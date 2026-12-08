# Dictation app

The Next.js app for the [Dictation Kit](../README.md).

## Setup

```bash
cp .env.example .env.local
npm install
npm run dev
```

Open http://localhost:3000. Without a Sully key the app runs in **demo mode**: the 8 sample dictations replay a recorded live run (the words Sully streamed, with their timings and confidence, and the cleaned-up note), and no Sully request is sent. The microphone and uploads need a key.

| Variable | What it does |
|---|---|
| `SULLY_ACCOUNT_ID`, `SULLY_API_KEY` | Your Sully API credentials from [dashboard.api.sully.ai](https://dashboard.api.sully.ai). Leave the key empty for demo mode. |
| `SULLY_API_BASE_URL` | `https://api.sully.ai` |
| `SESSION_SECRET` | Signs the session cookie. Use `openssl rand -hex 32`. |
| `ADMIN_EMAIL`, `ADMIN_PASSWORD` | The admin account created on first run. |

The templates and their spoken headings are in [`config/templates.json`](config/templates.json). The check settings (the confidence below which a word is marked, sound-alike medicine pairs, the words a cleaned-up note may add) are in [`config/check-rules.json`](config/check-rules.json), and the medicine names the checks know are in [`config/medicines.txt`](config/medicines.txt). The organization name printed on the note is in [`config/clinic.json`](config/clinic.json). All are written for this kit; have a clinician review them.

## Logins

| Role | Default login | Can do |
|---|---|---|
| Admin | `admin@example.com` / `change-me` | Manage clinician accounts, view every dictation (read only) |
| Clinician | `dr.rivera@example.com` / `change-me` | Dictate, upload audio, format, edit, sign, print, set their words to boost |

Change both passwords before anyone else can reach the app.

## Spoken commands

| Say | What happens |
|---|---|
| A heading at the start of a sentence ("Findings", "Impression colon", "Plan") | The next words go under that heading |
| "Go back to findings", "switch to plan" | Moves to that heading at any point |
| "Period", "comma", "colon", "question mark" | Punctuation. Once you say "period", Sully's own punctuation is dropped and only yours is used |
| "New paragraph", "new line" | Starts a new paragraph |
| "Scratch that", "delete that" | Removes the sentence you are dictating, or the last one |
| "Radiology report", "operative note" at the start | The template's spoken title is skipped |

Text dictated before any heading goes under **Other dictation**. A sentence that gives instructions to an AI is never filed and never sent to Sully; the clinician sees it in a box.

## Where things are

| Path | What it is |
|---|---|
| `components/dictation/NewDictation.tsx` | Step 1: the mic, a sample or an upload; the streaming token, the WebSocket, grey partial words and black final words, the live filing preview and cost |
| `lib/audio.ts` | Browser audio: the AudioWorklet tap, downsampling to 16 kHz, decoding a sample or file |
| `lib/commands.ts` | Step 2: spoken headings, jumps, punctuation, paragraphs, "scratch that", the template title, text addressed to an AI |
| `lib/normalize.ts` | Number words to digits, units, "138 over 86" to 138/86, the words the checks compare |
| `lib/note.ts` | Step 3: "Keep my words" (plain code) and "Clean up" (Sully Note Generation, one rewrite if a check fails) |
| `lib/checks.ts` | Step 4: numbers, medicines, sides, negatives, coverage, added words, sections, not filed, sound-alike medicines, unknown medicines, low-confidence words |
| `lib/diff.ts` | Step 5: the word diff between what was dictated and the note |
| `components/dictation/DictationView.tsx` | Steps 5 and 6: transcript and note side by side, checks, edit, sign, copy for the EHR, the API calls panel |
| `lib/sully.ts`, `lib/stream.ts` | The Sully requests (streaming token, Transcription v2 upload, Note Generation v3) and their cost |
| `app/(print)/print/[id]` | The printable note |
| `test-data/dictations/` | 8 synthetic dictations: the script, the audio (an AI voice), and what the note must and must not say |
| `scripts/unit.ts` | Offline grading of the recorded runs (`npm run test:unit`, no keys, $0) |
| `scripts/eval.ts` | The live eval: streams each sample at real-time speed through Sully (needs keys and a running app) |
| `docs-sully/` | The Sully docs pages this app was built from |

## Eval

```bash
npm run dev -- --port 3140             # in one terminal, with your keys in .env.local
npm run eval                           # all 8; --only 01,05 for some; --record-demo to save demo runs
```

It needs `ffmpeg` on your PATH to turn the sample audio into 16 kHz PCM. Results go to `eval/RESULTS.md`.
