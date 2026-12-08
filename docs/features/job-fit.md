# Job Fit

`POST /api/job-fit` answers one question: **given this posting, what does my profile actually prove?**

## Two passes, in this order

**Pass 1 — posting only.** Requirements and their importance are derived from the job description before your profile is read. Importance is `hard`, `wishlist` or `interview` (a topic to verify at interview). This pass is owned by `classifyCondition()` in `server/job-fit.js`.

**Pass 2 — profile only.** Each requirement is matched against evidence in your profile: a bullet with a number is strongest, then a project/experience bullet, then language or education records, then a bare skill-list entry. This pass fills `matches`, `gaps` and `unknowns` — it never changes importance assigned in pass 1.

That separation is what stops a "nice to have" from being reported as a missing hard requirement just because the profile lacks it.

## Evidence vocabulary

| Result | Meaning |
| --- | --- |
| `strong` | A real experience or education/language record supports it. |
| `listed` | The skill is listed, but there is no experience bullet proving it. |
| `gap` | The posting asks for it and your profile has no evidence. |
| `unknown` | Your profile does not contain enough data to judge. **Not** a gap. |
| `optional` | A preference/nice-to-have; reported separately from gaps. |

`unknown` results produce a prompt to complete your profile first. They are also passed to the AI commentary with an explicit instruction: state that the item cannot be judged, and never treat it as a match or a gap.

## Score and verdict

The deterministic score starts from strong matches (full weight) and listed matches (half weight), subtracts hard gaps more heavily than soft gaps, and is clamped to 0–100. The verdict tone is one of:

- `good` — worth applying;
- `mixed` — possible, strengthen a few pieces of evidence first;
- `caution` — a hard requirement is unmet;
- `poor` — low fit, apply only with a clear reason;
- `unknown` — profile too thin for a reliable conclusion.

When you add a job to the tracker from a fit report, `POST /api/tracker/fit` stores `fit_score` and `fit_tone`. The tracker shows the score out of 100, flags low scores as **Not worth applying**, and keeps a 14-day follow-up nudge based on the application date.

## AI commentary boundary

AI commentary receives a compact, evidence-only payload and a prompt that forbids adding, removing, reordering or re-grading requirements. It explains the deterministic result in your language; it does not create it.
