# Two-pass reading: making job-fit stop guessing

Ask a model to "compare this CV with this job description" in one prompt and it will happily produce a neat table. The trouble is that the table quietly answers two different questions at once:

1. What does the job actually require, and how important is each item?
2. What does this candidate actually prove?

If the model sees the CV first, the second question contaminates the first. A "nice to have" becomes a hard gap because the CV happens to lack it. A requirement the candidate already meets gets promoted to critical. The output looks authoritative, but the importance column was never really derived from the posting.

We split the work into two passes.

## Pass 1 — posting only

`classifyCondition()` in `server/job-fit.js` reads the job text before any profile data is loaded. It grades each requirement as:

- `hard` — must-have;
- `wishlist` — preference or bonus;
- `interview` — something to verify in conversation rather than reject on.

The grade comes from wording and its local context: "must have", "required", "优先", "加分", "nice to have", "bonus", and so on. Once this pass finishes, the grades are frozen.

This is the part most easy to get wrong. While testing we found that `Nice to have data analysis` was graded `hard`. The matcher was looking for a canonical family name such as *Data Analysis & Reporting*, which does not appear verbatim in the posting, so no preference context was ever found. We fixed it by matching skill aliases against the posting wording and by checking a tighter context window around each requirement. The same fixture now grades correctly, and a Chinese variant (`必须会数据分析，项目管理优先。`) keeps `*project management*` as `wishlist` instead of letting the adjacent preference word demote a genuine must-have.

## Pass 2 — profile only

With importance frozen, `evidenceIndex()` and `findEvidence()` examine the profile. Evidence is ranked, not merely counted:

1. a project or experience bullet containing a number;
2. any experience or project bullet;
3. language or education records;
4. a bare entry in the skills list.

The result is one of several states, and the distinction matters:

| State | Meaning |
| --- | --- |
| `strong` | Real experience backs the requirement. |
| `listed` | The skill is listed, but no bullet proves it. |
| `gap` | The posting asks for it and the profile has nothing. |
| `unknown` | There is not enough profile data to judge. |
| `optional` | A preference, reported outside the gap list. |

`unknown` is deliberately not a gap. If a profile has no skill data and no experience data, saying "you are missing Python" is dishonest — we simply cannot tell. The report asks you to complete the profile first.

## Keeping AI commentary in its lane

A deterministic result is not very readable, so a second step explains it in the user's language. That step receives a compact, evidence-only payload and an explicit instruction: do not add, remove, reorder or re-grade requirements; do not treat `cannotJudge` items as matches or gaps; do not invent skills, employers or numbers.

The AI explains the answer. It does not compute the answer.

## Why this matters to a job seeker

A fit report that grades importance from the CV is self-fulfilling: it will always find that you match what you already have. A report that fixes importance from the posting first can tell you something uncomfortable — that a role wants something you cannot evidence, or that a missing item is only a preference and should not stop you applying.

That uncomfortable, accurate signal is the whole point. See [the implementation](../features/job-fit.md) for the score and verdict rules.
