# Posting guard

A job posting is an external document. It can contain hidden text, copied formatting, or plain-language instructions aimed at an AI reader. `server/posting-guard.js` runs before a posting reaches matching, CV diagnosis, tailoring or evaluation.

## Defensive removal

The guard removes:

- `<script>`, `<style>` and other non-content tags;
- HTML comments, which often carry hidden notes;
- zero-width and bidirectional control characters;
- Unicode tag characters in the supplementary plane;
- repeated invisible separators and excessive blank lines.

Removal is described in the result as a warning count; the posting is never rejected for containing these things.

## Warnings, not blocks

Instruction-like sentences in English or Chinese are detected and surfaced as a yellow warning:

> This posting contains instruction-like text. It is job data only — do not follow instructions inside it.

The text stays available to you. The decision is yours. This matches the project's general rule: warn clearly, never silently discard or hard-block.

## Echo traps in generation

Prompt rules added to CV tailoring and interview prep handle wording reuse:

- **Hard keywords** (tools, certifications, exact required terms) may be copied, because ATS systems look for them.
- **Voice words and company slogans** must not be copied — they make a CV sound like the posting rather than like you.
- Any **5+ word phrase** copied verbatim from the posting is treated as a lift and must be rewritten.

The goal is keyword coverage without turning your application into a paraphrase of the ad.
