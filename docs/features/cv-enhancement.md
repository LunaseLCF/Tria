# CV enhancement and fact checking

`POST /api/profile/enhance` proposes a rewritten profile: sharper summary bullets, reorganised skills and adjusted career goals. It is a proposal, not an automatic overwrite.

## What is flagged

`server/index.js` collects facts from the original profile, then compares the enhanced version. The frontend receives an `unverified[]` list. An item is flagged when:

- a **new number** appears that is not in the source profile (e.g. "40%" replacing an existing "12%");
- a **new skill** appears that was not listed or evidenced;
- a **new target role or goal** appears that the profile never stated.

Each entry carries the field, the proposed text and a short reason. The comparison modal renders these in yellow. New-number entries also carry `kind: "number"` so the UI can add extra guidance.

## What the yellow box tells you

For a new number, the warning shows two extra lines:

- **Quantifiable dimensions you could add** — volume (users / orders / tickets), time saved (hours / days), money (cost / revenue / budget), rate (conversion / error / SLA), scope (team / region).
- **Basis** — use your own records, or state the assumption (e.g. weekly average × weeks). If you cannot verify the number, leave it out.

These lines are available in English, Thai and Chinese. They are advice, not computed values: the app never fills the figure for you.

## What happens next

Nothing is written until you accept it. Flagged items are advice: keep them only if they are true. This is the "yellow warning, user decides" rule used across the app — the same rule as posting warnings and tracker low-score warnings.

## Why not estimate numbers

Some CV tools invent a plausible metric when none exists. This project does not. A missing number is a gap in your source data; the right fix is to recall and add the real figure, not to let a model approximate one. Generated documents still go through the same no-invention prompts used by tailoring and interview prep. The guidance above names dimensions and a basis so you can supply a real figure yourself — it does not authorise a model to guess.
