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
| `unchecked` | The posting states it, but no rule can compare it (e.g. "willing to travel 30%"). **Not** a gap and not a match. |
| `optional` | A preference/nice-to-have; reported separately from gaps. |

`unknown` results produce a prompt to complete your profile first. They are also passed to the AI commentary with an explicit instruction: state that the item cannot be judged, and never treat it as a match or a gap.

`unchecked` exists because the alternative is worse. Before it, a posting with eight stated requirements was silently judged on the two the engine could recognise, and matching both produced 100/100. Now the rows the engine cannot verify are listed as such, and `coverage` records how much of the posting was actually read.

## What counts as a requirement

Pass 1 draws from two sources:

1. **Competency families** — the taxonomy in `server/cv-tailoring.js` (`Data Analysis & Reporting`, `Team Leadership`, …), with Chinese aliases so a Chinese posting is not silently blank.
2. **Specific items** — `server/job-requirements.js` extracts the things a posting actually names: tools (`SAP`, `Power BI`), certifications (`APICS CSCP`), and checkable capabilities (`forecast accuracy`). It is a curated list, not a noun grab: a false gap ("you are missing: mm") costs more trust than a missed one.

Specific items are deduplicated against families by the evidence they cite, and alternatives joined by `or` / `或` collapse into one requirement (`CSCP / CPIM`), because either one satisfies the posting.

## Score and verdict

The score is **coverage of what this job asks for**, weighted by importance (hard 1.0, preference 0.4; interview-only items are displayed but never scored). A requirement earns full credit when proven by experience, 0.6 when only listed, nothing when it is a gap.

Three caps keep the headline honest:

- each hard gap caps the score (`85 − 20 × hard gaps`), because a number in the eighties reads as "apply now" even when a stated requirement is unmet;
- fewer than three checkable requirements caps it at 90 — two matches is not a perfect profile, it is a posting we could barely read;
- when more than half the requirements cannot be judged, the tone becomes `unknown` instead of a score.

`coverage` is returned alongside the score (`{ judged, total, ratio }`) and shown next to it, so a high number on a thin reading cannot mislead.

The verdict tone is one of:

- `good` — worth applying;
- `mixed` — possible, strengthen a few pieces of evidence first;
- `caution` — a hard requirement is unmet;
- `poor` — low fit, apply only with a clear reason;
- `unknown` — profile too thin, or the posting too vague, for a reliable conclusion.

When you add a job to the tracker from a fit report, `POST /api/tracker/fit` stores `fit_score` and `fit_tone`. The tracker shows the score out of 100, flags low scores as **Not worth applying**, and keeps a 14-day follow-up nudge based on the application date.

## AI commentary boundary

AI commentary receives a compact, evidence-only payload and a prompt that forbids adding, removing, reordering or re-grading requirements. It explains the deterministic result in your language; it does not create it.
