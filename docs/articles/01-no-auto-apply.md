# Why Tria has no one-click apply button

A lot of job-search software measures success by how many applications it sends. That is a tempting metric: it goes up immediately, it is easy to put on a dashboard, and it makes a demo look impressive.

It is also the wrong metric for the people we built this for.

When we asked which problems hurt most, the answers were not "I cannot send enough applications". They were:

1. I apply and hear nothing back.
2. The jobs I find are not right for me, or I cannot tell which ones are.
3. When an interview comes, I do not know what to say.

Sending faster does not fix any of those. It mostly makes them happen more often.

## What we chose instead

We built around three checkpoints before a submit button ever matters.

**Before applying: an honest fit report.** `POST /api/job-fit` reads the posting, derives what it actually asks for, then checks what your profile proves. It separates `strong`, `listed`, `gap` and `unknown`, and it refuses to call a missing fact a missing skill. When the evidence is too thin, it says so instead of producing a confident-looking number.

**While tailoring: keyword coverage without fabrication.** CV and cover-letter generation can reorder and rephrase real experience so a reader finds the relevant evidence quickly. It does not add a tool you have not used, a metric you cannot defend, or an employer you do not have. When AI enhancement proposes something new, `unverified[]` flags it in yellow and you decide.

**After applying: a tracker that reminds you.** Fit score and tone are stored with each application. A low-score entry is labelled **Not worth applying** rather than quietly disappearing into an "active" column. A 14-day follow-up nudge keeps a quiet application from being forgotten.

Interview preparation closes the loop. It receives the same fit evidence used before applying, so the STAR examples and questions are built from the same facts that made you a fit — not from a generic interview question bank.

## The boundary we keep

The application is submitted by you, on the platform, under your account. We do not automate that step.

That is partly practical: job boards change their markup, rate-limit aggressively, and have terms of service we do not control. More importantly, it is a product decision. A tool that submits on your behalf has to guess when "good enough" is good enough. Our fit report exists precisely because that guess is usually wrong.

## What we deliberately skipped

- **A complete funnel analytics product.** Useful later, but it would have delayed the three checkpoints above.
- **Dozens of new job providers.** More listings do not help if the match signal is weak.
- **Estimated metrics for CVs.** A plausible number is still an invention. We would rather show a yellow flag and ask you for the real figure.

None of these are "future plans" we expect you to wait for. They are cuts made so the current version solves a narrower problem well.

## The short version

A good job-search tool is not the one that sends the most. It is the one that helps you send fewer, better applications — and tells you plainly when an application is not worth it. That is why there is no auto-apply button here.

Read [Two-pass reading](02-two-pass-reading.md) for how the fit signal is built.
