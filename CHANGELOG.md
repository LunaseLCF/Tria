# Changelog

Notable changes to this repository. This file describes the public code, not any private deployment's data.

## Unreleased

### Added

- Sanitized `data/seed/tria.sqlite`: schema plus non-personal salary benchmarks. User, session, API key and resume tables are empty and the file is vacuumed so deleted bytes are not recoverable.
- `server/posting-guard.js`: strips hidden HTML, invisible characters and Unicode tag characters; warns on instruction-like posting text without blocking.
- `POST /api/tracker/fit`: stores fit score and tone with an application; tracker shows fit out of 100 and a **Not worth applying** hint for low scores.
- 14-day follow-up nudge in the tracker based on the application date.
- `unverified[]` warnings for new numbers, skills and goals proposed by AI profile enhancement. New-number warnings now also show quantifiable dimensions (volume, time, money, rate, scope) and a basis reminder — verify from your own records or state the assumption, never keep a model-invented figure (English / ไทย / 中文).
- Echo-trap prompt rules: hard keywords may be reused, voice words and slogans may not, and 5+ word lifts must be rewritten.
- Interview prep consumes job-fit evidence and includes it in the cache key.
- Documentation set: [docs/](docs/README.md), four [articles](docs/articles/), [中文索引](docs/zh/INDEX.md), contribution and security files.
- Tria logo (`public/assets/tria-logo.svg`) and favicon (`public/favicon.svg`) across the landing page, auth pages and app shell.

### Changed

- LLM visibility: owner-added models are visible to every member; member-added models are visible only to their creator and the owner. Response filtering, save-time merge, `callLLM()` candidate filtering and active-model rules all enforce this.
- Job fit now uses an explicit two-pass flow: importance from the posting first, evidence from the profile second. AI commentary may not re-grade requirements.
- Fixed preference-tier detection so `Nice to have ...` / `优先` is no longer graded as a hard requirement.
- Landing page and translations no longer contain pricing tiers, monthly allowances or "20 free parses" wording.
- `package.json` repository URL corrected to `LunaseLCF/Tria`; MIT `LICENSE` added.
- Browser cookie captures removed from git tracking and ignored.
- Product renamed from `AI Job Search` to **Tria** across the UI, docs, emails and browser extension. The working DB and committed seed are now `tria.sqlite`; the old `careercompass.sqlite` is kept only as a local backup.
- Logout now replaces the history entry and re-checks the session when a page is restored from the browser back/forward cache, so the Back button can no longer show a cached authenticated workbench.
- `package.json` description now states the Tria positioning (`Find the role. Judge the fit. Prep the interview.`).
- `/favicon.ico` now serves the Tria mark (`public/favicon.svg`) instead of a hard-coded legacy three-bar icon.
- Removed the duplicated top-level `assets/` directory (identical to `public/assets/`) and the redundant `login_page` file (identical to `login_page_ref.jpg`), cutting ~1600 duplicate tracked files.

## 1.1.0

- Multi-user accounts with role-based access, application tracker, CV/cover-letter generation, interview prep, salary lookup and multi-language UI.
