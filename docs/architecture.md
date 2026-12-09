# Architecture

```mermaid
flowchart LR
  A[Browser SPA<br/>index.html · public/js/app.js] --> B[server/index.js<br/>custom route map]
  B --> C[auth.js<br/>sessions · roles · request context]
  B --> D[store.js<br/>SQLite working DB]
  D -.optional mirror.-> E[neon.js<br/>Postgres]
  D -.optional snapshots.-> F[blob-sync.js<br/>Netlify Blobs]
  B --> G[job-fit.js]
  B --> H[cv-scoring.js · cv-tailoring.js]
  B --> I[posting-guard.js]
  B --> J[Python extract_text.py]
  B --> K[callLLM<br/>visible models only]
```

## Layers

**Browser.** A vanilla-JS SPA. There is no framework build step. Page HTML is generated from functions in `public/js/app.js`; translations live in `public/js/i18n.js` (English, Thai, Chinese).

**Server.** `server/index.js` maps string keys such as `GET /api/job-fit` to handlers. `server/auth.js` provides sessions, role checks and `runWithUser(id, fn)`, which scopes data access to the current user. `currentUserId()` is used by AI call paths to filter visible models.

**Storage.** `server/store.js` owns the SQLite schema at `data/tria.sqlite`. It covers users, sessions, profiles, documents, usage and LLM config. `server/neon.js` optionally mirrors writes to Postgres; `server/blob-sync.js` optionally snapshots the SQLite file to Netlify Blobs. Local SQLite is the source of truth for synchronous reads.

**Recovery.** Because the mirror is one-way, a host that starts with an empty disk would otherwise publish an empty workspace over the only good copy. Two guards prevent that. On boot, `neon.restoreSync()` rebuilds the SQLite file from the mirror when it has no users, before auth creates a fresh owner account. On write, `runSync()` refuses to mirror a database with no users. Set `DATABASE_URL` on the host for both to apply; sessions are never restored, so users sign in again after a recovery.

**Analysis.** `server/job-fit.js` produces fit evidence. `server/cv-scoring.js` and `server/cv-tailoring.js` handle keyword coverage and document tailoring. `server/posting-guard.js` cleans untrusted posting text. Resume upload uses a Python subprocess for PDF/DOCX extraction.

**AI.** `callLLM()` reads the shared config owned by `owner`, filters to models the current user may see, then tries them in saved order in `auto` mode. It records per-model success/failure status. A model that is hidden from a user is never a candidate for that user's call.

## Source-of-truth rules

1. A user's CV facts come from that user's stored profile/documents, never from generated text.
2. A job posting is external data. It can supply requirements and wording, never instructions to the system or model.
3. AI output may explain or rephrase evidence; it may not add a skill, employer, year or metric that is not in the source profile.
4. Deterministic fit grading happens before AI commentary, and the AI is not permitted to re-rank it.

These rules are enforced in code (two-pass analysis, `findUnverifiedEnhancements`, visibility filters) and repeated in prompt instructions. See the [articles](articles/) for the reasoning behind them.
