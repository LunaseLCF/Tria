# CV Enhancement — Competitive Analysis & Differentiation Strategy

> Research date: 2026-11-30. Sources: competitor pricing/product pages, third-party head-to-head reviews, ATS parse-rate tests (TechLinos, Apr–May 2026). Vendor self-reported metrics (e.g. "X× more interviews") are excluded as unaudited.

---

## 1. The short answer to "should this be a skill / a prompt / something else?"

**Neither a bare prompt nor a generic skill. Build it as a deterministic "enhancement pipeline" where the LLM is one stage, wrapped in an evidence-preservation contract and a human-in-the-loop review UI.**

Reasoning: every competitor's AI rewriting is a commodity (all use GPT-class models). The defensible difference is **what surrounds the model** — how you stop it inventing facts, how you let the user control the output, and how you connect it to the rest of the job search. Your product already has two of these pieces (structured profile facts + side-by-side accept/reject review); the remaining work is to formalize them into a reusable pipeline and add a score/trust layer.

Concretely, the priority order is:

| Priority | What to build | Why it's a moat |
|---|---|---|
| P0 | Evidence-preserving enhancement contract (already partly in place) + per-change accept/reject (already in place) | Anti-hallucination is the #1 user fear; Enhancv built its brand on exactly this |
| P1 | Two-score card: JD-match score + evidence-quality score | Competitors each show only one score; you can show both and explain the difference |
| P2 | "Fix parse first" diagnostic before any rewriting | Only tool that tells users *why* their score is low (format vs content) |
| P3 | Multilingual enhancement (EN/TH/CN) | Enhancv's 30+ language translation is a real regional moat; you already have i18n infra |
| P4 |Publish real ATS parse-rate benchmarks | The only auditable hard metric in this category |

---

## 2. Competitor landscape — three product routes

The six tools are **not competing on the same thing**. Knowing which route each takes tells you where the open space is.

| Tool | Route | Core differentiator | Score/check mechanism | ATS parse rate* | Price / mo |
|---|---|---|---|---|---|
| **Teal** | Job-search workspace (JD-match) | Chrome extension saves postings into a tracker; Match Mode scores a saved JD and highlights missing keywords; unlimited free tier | Per-JD keyword match | 92% | Free; Plus ~$29 |
| **Rezi** | ATS-first (JD-match) | Real-time ATS scoring while writing; 23-point checks vs pasted JD; keyword-gap analysis; **lifetime plan $129–149** | Rezi Score (content/format/optimization/best-practice) | **97% (highest)** | $29 |
| **Jobscan** | Pure diagnostics (JD-match, deep) | **Identifies which ATS the target company uses** (Workday/Greenhouse/Taleo) and tailors format advice; 12 yrs of ATS training data; deepest keyword catalog | Match Rate 0–100 + 30+ checks | 96% | $49.95 (highest) |
| **Enhancv** | Design-first + tailoring | **One-click tailoring: paste JD, rewrites headline/summary/bullets/skills, highlights every change for accept/reject**; 27-point checker; 30+ language resume translation; built-in tracker | 27 checks + ATS Job Match | 73% (lowest) | ~$17–25 |
| **Kickresume** | Design-first, budget | 40+ templates; 20k+ phrase library; start from job title alone; cover-letter + personal site generator | AI Checker | 81% | ~$8 annual |
| **Resume.ai** | Builder-first | Free AI generator; ATS-clean templates; daily free ATS checks | Daily ATS check | n/a | ~$19.99 |

\* ATS parse rate = average across Workday, Greenhouse, Lever, iCIMS with 3 identical resumes per tool (24 parses/tool). Below 85% usually means contact info/work history is partially lost. This is the **only independently reproducible quantitative metric** in the category.

### Moat strength, strongest first

1. **JD-match engine** — Jobscan's ATS-identification is a data-asset moat; hard to copy quickly.
2. **Tailoring + diff visualization** — Enhancv's per-change accept/reject is the most effective product-level mitigation of AI hallucination. **Your side-by-side comparison modal is already this pattern.**
3. **Workflow integration** — Teal's tracker turns a resume tool into a job-search CRM; retention comes from application records, not the document.
4. **Design/templates** — easiest to substitute (Canva), and in direct conflict with ATS compatibility (Enhancv 73%, Kickresume 81%).
5. **Language/localization** — Enhancv's 30+ languages is a genuine cross-border moat; your EN/TH/CN foundation is a head start.

---

## 3. What actually moves a resume score (use as rules, not vibes)

### There is no single "resume score"
Five incompatible systems exist. Optimizing the wrong one wastes the user's time:

- **Jobscan / Teal / Rezi** → keyword coverage against a specific JD.
- **Resume Worded** → language quality (quantified bullets, strong verbs), no JD needed.
- **Enhancv / Zety** → structure, grammar, completeness.

A Jobscan 58% and a Resume Worded 58 demand **different fixes**. If you show one number, users pull the wrong lever. → **Show two scores and name which is low.**

### Improvement actions ranked by typical point-lift (Q1 2026 engine data)

| Rank | Action | Typical lift | Moves which score |
|---|---|---|---|
| 1 | Add 5 missing JD keywords into summary + bullets | +15–22 | JD-match |
| 2 | Convert 2-column → single-column (fix parse) | +10–18 | ATS parse |
| 3 | Rewrite 3 weakest bullets with verb + metric + outcome | +7–12 | Evidence quality |
| 4 | Rewrite summary to name target role + 3 JD skills | +5–9 | Both |

**Ordering discipline: if score < 50, do NOT edit prose first — check parsing.** Sub-50 is most often a parse failure (two columns, header images, graphic skill bars, Canva PDFs).

### Bullet writing: XYZ, not STAR
- **XYZ** (Laszlo Bock, ex-Google): *Accomplished [X], as measured by [Y], by doing [Z]* — result first, because recruiters scan top-down.
- **STAR** is a *behavioral interview answer* framework (60–90s spoken), not a resume-bullet structure.
- Formula: `strong verb + object/problem + method + quantified result`.
- Strong verbs (2026): shipped, owned, led, built, scaled, automated, migrated, instrumented, mentored, decided.
- Avoid: leveraged, spearheaded, utilized, facilitated, drove, "responsible for" (not a verb; signals responsibility-focused).
- Length: 1–2 lines; 2–4 bullets per role; >5–6 dilutes impact. One outcome per bullet.
- **Not every bullet needs a number** — don't fabricate. When no metric exists, name scope/complexity/deliverable instead ("internal doc portal used daily by 50+ people").

### ATS-safe format hard rules (turn into a checklist)
- Single column, normal text flow, standard section names, consistent org/title/date structure.
- Name & contact in body — **not** header/footer/text box. No image PDFs, tables, sidebars, graphics, photos, skill bars.
- Text-layer PDF; verify A4, unencrypted, embedded fonts, `pdftotext` reading order. Provide DOCX when the system asks for it. Never claim "PDF works for all ATS".

### Trust warning
"75% of resumes rejected by ATS" comes from a 2012 vendor claim with no published method. 2025 recruiter surveys say their ATS does not auto-reject on format/keywords. Real killers are **knockout questions** (work authorization, license, location) and **sameness**. Never show users "60% pass rate" or "5× more interviews" — that's a credibility risk.

---

## 4. Concrete spec for your product

### A. Formalize the enhancement pipeline ("make it a skill" done right)

```
profile facts (structured, already have)
   → [Stage 1] QUANTIFY CHECK: which bullets lack a verifiable outcome?
   → [Stage 2] EVIDENCE-PRESERVING REWRITE (LLM, contract-bound)
   → [Stage 3] DIFF ENGINE (already have: diffProfileDetails)
   → [Stage 4] SIDE-BY-SIDE REVIEW + per-change accept/reject (already have)
   → [Stage 5] SCORE: JD-match + evidence-quality (new)
```

Keep the LLM prompt as a **versioned, testable artifact** (a `prompt` constant in code with a version tag), not an ad-hoc string. Add regression cases: "given profile with no metrics, output must not contain digits not present in input."

Strengthen the current system prompt with explicit contracts already implied by your code:

- Preserve every company name, title, date, number **verbatim**; do not add facts.
- For unknown metrics, insert a placeholder the user fills in (e.g. `[X%]`) — **never invent** (Enhancv does exactly this).
- Prefer XYZ; result first; strong verbs only from an allow-list.
- Return `changes[]` with concrete before/after copied from the input (your code already normalizes this).

### B. Two-score card (P1)

- **JD-Match Score** — requires a target job posting (you already store `job_posting` per tracker entry). Keyword coverage of hard skills/tools from JD in the resume.
- **Evidence-Quality Score** — JD-independent: % bullets with an outcome, verb strength, personal attribution, section completeness.
- Explicitly tell the user which lever applies: "Low match → add these 5 keywords"; "Low evidence → rewrite these 3 bullets".
- **Do not show a single blended number** (that's the category's universal mistake).

### C. "Fix parse first" diagnostic (P2)

Before enhancing, run a format check on the generated LaTeX/PDF path you already produce:
- single-column, standard section names, contact in body, no image-only elements, text-layer output.
- If issues found, gate rewriting: "Your layout will lose data in Workday — fix this first, then enhancement will count."

### D. Multilingual enhancement (P3)

Your three-language i18n + `languageDirective()` in the LLM calls is a real foundation. Extend the enhancer so "Enhance with AI" can target EN/TH/CN output, and advertise it. This is Enhancv's cross-border moat at a fraction of their scope.

### E. Publish parse-rate benchmarks (P4)

Run your generated resumes through Workday/Greenhouse/Lever/iCIMS-style parsers (or `pdftotext` + a parser library), publish the number. In this category it's the only hard, comparable metric — Rezi's 97% vs Enhancv's 73% is precisely the "are you really ATS-native" dividing line.

### F. Business-model note

The whole category gates downloads/scans behind payment. Teal's "widest free tier, monetize via Plus" has the best retention. If you add paid tiers, keep enhancement review free and charge for volume/export — that maximizes trust and habit formation.

---

## 5. What you already have (so don't rebuild it)

| Capability | Competitor equivalent | Your status |
|---|---|---|
| Structured profile facts, no invented data | Enhancv "grounded in your real experience" | ✅ `compactProfileFacts` + prompt contract |
| Side-by-side current vs enhanced, per-field accept/reject | Enhancv one-click tailoring diff | ✅ `diffProfileDetails` + comparison modal |
| AI rewrite with before/after + reason | Resume Worded line rewrites | ✅ `changes[]` with `why`/`example` |
| Local fallback when LLM unavailable | — | ✅ `localEnhanceProfile` |
| Three-language UI + language-aware LLM output | Enhancv 30+ languages | ✅ i18n + `languageDirective` (extend to output) |
| Tracker with saved job postings | Teal / Enhancv tracker | ✅ per-entry `job_posting` (use as JD source for match score) |
| Two-score card, parse diagnostic, published parse rates | — | ❌ Open space — build next |

**Bottom line:** your enhancement UX is already aligned with the category's best practice (controlled, transparent, anti-hallucination). The highest-leverage next step is **not a better prompt** — it's the **two-score card + parse-first diagnostic**, which turns your existing tracker and profile data into a diagnostic advantage none of the six tools combine in one place.
