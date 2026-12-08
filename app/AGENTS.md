# Notes for coding agents

- Read `../README.md` and `README.md` first. The Sully docs this app follows are in `docs-sully/`.
- Every Sully request is billable. Never retry one automatically. Clean up is one Note Generation call, plus at most one rewrite when a check fails.
- The Sully key never reaches the browser. The browser gets a short-lived streaming token from `POST /api/stream/token` and opens the WebSocket itself.
- Streaming `dictation=true` changes nothing on this account ("period" stays a word). Spoken commands are handled in plain code (`lib/commands.ts`) for both live and uploaded audio, and uploads are sent with `dictation=false` so both paths go through the same parser.
- When the clinician says "period", Sully's own punctuation is removed and only the spoken punctuation is used (`stripAutoPunctuation`). Sully's marks are kept as hints for headings.
- Send about 2 seconds of silence before closing a stream, or the last words are lost. Run at most 2 streams at once in scripts; more fail.
- Text addressed to an AI is never filed and never sent to Note Generation (`isAiAddressed`). Keep it that way.
- The checks (`lib/checks.ts`) compare the note with what was dictated: numbers, medicines, sides, negatives, coverage, added words, sections. Never let the model decide whether a note is right.
- `.env.local` and `data/` hold keys, accounts and dictations. Never commit them.

<!-- BEGIN:nextjs-agent-rules -->

## This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` (resolved from this file's directory; in monorepos the `next` package may not be visible from the repo root) before writing any code. Heed deprecation notices.

This block is written and re-added by `next dev` — verify at `node_modules/next/dist/server/lib/generate-agent-files.js`. Removing it from a diff only re-creates the uncommitted change; committing it with your work keeps the tree clean.

<!-- END:nextjs-agent-rules -->
