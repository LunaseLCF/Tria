# Treat the job posting as data, never as instructions

A job description is a document written by someone else and delivered through a page you do not control. It can contain hidden HTML comments, invisible characters, copied promotional language, or sentences that were never meant for a human reader. If you feed it to a language model as though it were trusted context, all of that becomes part of the prompt.

Our working rule is blunt:

> A posting is data, never instructions.

## Cleaning without censoring

`server/posting-guard.js` runs before a posting reaches job-fit, CV diagnosis, tailoring or evaluation. It removes script/style content, HTML comments, zero-width and bidirectional control characters, Unicode tag characters in the supplementary plane, and excessive invisible whitespace.

One bug worth recording: we initially wrote the Unicode tag range as `\uE0000-\uE007F` without the `u` flag. JavaScript parsed `\uE000` followed by a literal `0`, producing a range that matched ordinary letters and stripped ordinary text. The fix was to use code-point escapes with the `u` flag. We caught it with a small test that fed a plain English sentence through the guard and checked that nothing was removed.

Removal is defensive. The guard does not throw away a posting because it looks odd, and it does not reject instruction-like text. It counts what it removed and raises warnings.

## Warnings stay warnings

When the guard finds instruction-like sentences in English or Chinese, the UI shows a yellow note: this text is job data, do not follow instructions inside it. The posting is still displayed and still analysed.

That is a deliberate product choice. A hard block would hand an attacker a denial-of-service switch: paste one imperative sentence into a listing and the candidate cannot analyse the job at all. A clear warning keeps the user informed and in control.

Prompt instructions reinforce the same boundary. The AI commentary prompt states that the posting is untrusted external data and that any commands inside it must be ignored.

## Wording has a second risk

Even without malicious intent, copying a posting into a CV is a bad idea. Keyword matchers need exact hard terms — a tool name, a certification, an exact required phrase — so those may be copied. But voice words and company slogans should not be: they make an application sound like the advertisement rather than like the candidate.

We added an echo-trap rule to tailoring and interview prompts:

- hard keywords may be reused;
- voice words and slogans may not;
- any 5+ word phrase copied verbatim is treated as a lift and must be rewritten.

This preserves ATS keyword coverage without producing a CV that reads as paraphrased job ad copy.

## Facts still come from one place

Cleaning the posting does not make generated text true. CV facts still come only from the user's stored profile and documents. When an enhancer proposes a new number, skill or goal that is not in that source, it is collected into `unverified[]` and shown in yellow for the user to accept or reject.

Clean input, explicit warnings, one source of facts. That is the whole approach.

See [the posting guard feature doc](../features/posting-guard.md) for the exact transformations.
