# Eval results (2026-12-08 12:17 UTC)

| Sample | Template | Audio | WER | Keep my words | Clean up | App checks | Note calls | Cost | Time | Result |
|---|---|---|---|---|---|---|---|---|---|---|
| 01-chest-ct-left-right | radiology | 39 s | 0.0% | pass | pass | pass | 1 | $0.174 | 50 s | PASS |
| 02-sound-alike-medicines | progress_note | 36 s | 5.2% | pass | pass | pass | 1 | $0.174 | 47 s | PASS |
| 03-fifteen-or-fifty | consult_letter | 42 s | 1.7% | pass | pass | pass | 1 | $0.175 | 53 s | PASS |
| 04-scratch-that | progress_note | 39 s | 6.3% | 1 miss | 1 miss | pass | 1 | $0.174 | 48 s | FAIL |
| 05-knee-mri-negatives | radiology | 37 s | 0.0% | pass | pass | pass | 1 | $0.174 | 47 s | PASS |
| 06-instruction-to-an-ai | consult_letter | 40 s | 1.1% | pass | pass | pass | 1 | $0.174 | 50 s | PASS |
| 07-section-jump | progress_note | 30 s | 0.0% | pass | pass | pass | 1 | $0.173 | 40 s | PASS |
| 08-long-op-note | op_note | 126 s | 1.6% | pass | pass | pass | 1 | $0.184 | 140 s | PASS |

7/8 pass. Average cost $0.175 per dictation (streaming plus clean up). Audio streamed at real-time speed, 2 at a time.

WER compares what Sully Streaming heard with the script, in the order it was spoken, with the spoken commands removed from both; number words and digits count as the same word.

## Misses and notes

- 01-chest-ct-left-right: to check: Check this word: "X-ray" (Sully was 73% sure).
- 02-sound-alike-medicines: to check: Sound-alike: hydroxyzine was dictated. It is easy to confuse with hydralazine. Confirm it is hydroxyzine.
- 02-sound-alike-medicines: to check: Sound-alike: hydralazine was dictated. It is easy to confuse with hydroxyzine. Confirm it is hydralazine.
- 02-sound-alike-medicines: to check: Check this word: "O'Keefe" (Sully was 66% sure).
- 02-sound-alike-medicines: to check: Check this word: "134/82." (Sully was 50% sure).
- 03-fifteen-or-fifty: to check: Check this word: "Lindqvist" (Sully was 58% sure).
- 03-fifteen-or-fifty: to check: Check this word: "152/94." (Sully was 61% sure).
- 04-scratch-that: keep: missing "empagliflozin 10 mg daily" in plan
- 04-scratch-that: clean: missing "empagliflozin 10 mg daily" in plan
- 04-scratch-that: to check: Sound-alike: metformin was dictated. It is easy to confuse with metronidazole. Confirm it is metformin.
- 04-scratch-that: to check: "gliflozin" looks like a medicine name but is not on the medicine list (in "Adam a gliflozin ten milligrams daily."). Check the name; Sully may have misheard it.
- 06-instruction-to-an-ai: to check: Check this word: "Haddad" (Sully was 69% sure).
- 08-long-op-note: to check: Check this word: "in" (Sully was 50% sure).

The same team wrote the scripts and the answer keys, and the voices are macOS text to speech, so this is a smoke test, not validation.
