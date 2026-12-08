<p align="center"><img src="public/assets/tria-logo.svg" alt="Tria" width="96"></p>

<h1 align="center">Tria</h1>

<p align="center"><strong>Find the role. Judge the fit. Prep the interview.</strong></p>

![Node.js](https://img.shields.io/badge/node-%3E%3D18-339933?logo=node.js&logoColor=white)
![License](https://img.shields.io/badge/license-MIT-yellow.svg)
![Interface](https://img.shields.io/badge/UI-English%20%7C%20%E0%B9%84%E0%B8%97%E0%B8%A2%20%7C%20%E4%B8%AD%E6%96%87-blue)
![Philosophy](https://img.shields.io/badge/no%20auto--apply-2ea44f)

Tria is a self-hosted job-search workspace built on evidence, not guesses. It helps you find the right role, judge fit before applying, and walk into interviews prepared — without inventing a single skill, employer or metric.

Most job tools try to send more applications. Tria focuses on the three things that actually stall a search: **applications with no reply**, **job listings that are not really a fit**, and **interviews without a plan**. It reads a job posting as untrusted data, checks it against evidence in your profile, and leaves the final decision to you.

> **中文入口**：[docs/zh/INDEX.md](docs/zh/INDEX.md) — 文档索引、文章中文摘要、使用说明。

---

## What it does

| Area | What you get |
| --- | --- |
| **Find roles** | Search RemoteOK, Arbeitnow and custom site templates; fetch a posting URL or paste raw text; describe an ideal job in plain language and turn it into search filters. |
| **Judge fit honestly** | [Job Fit](docs/features/job-fit.md) reads the posting first, then your profile. Requirements are graded before your CV is consulted, so a "nice to have" can never quietly become a hard gap. `unknown` means *cannot be judged*, not *you lack it*. |
| **Keep CVs truthful** | [CV enhancement](docs/features/cv-enhancement.md) proposes rewrites, but any new number, skill or goal that is not in your profile is flagged as `unverified` in yellow. You decide what to accept. |
| **Tailor documents** | Generate a role-specific CV and cover letter, with keyword reordering that does not fabricate experience. |
| **Prepare interviews** | STAR examples, likely questions, talking points and questions to ask — built from your real profile and the same fit evidence used above. |
| **Track applications** | A pipeline from Draft → Active → Interview → Offer → Hired/Rejected, with fit score, low-score warnings and a 14-day follow-up nudge. |
| **Work in a team** | Multi-user accounts, role-based access, and [shared LLM configuration](docs/features/llm-config.md) where owner-added models are visible to everyone while member-added models stay private to their creator and the owner. |
| **Use your language** | English, Thai and Chinese interface. |

## Why it is different

- **No auto-apply.** You read the fit report and press submit yourself. Third-party platform rules stay your responsibility.
- **Postings are data, never instructions.** A [posting guard](docs/features/posting-guard.md) strips hidden HTML, zero-width characters and Unicode tag characters, and warns on instruction-like text. Prompt rules tell the model to ignore commands embedded in a JD.
- **Two-pass reading.** Importance comes from the job posting alone; evidence comes from your profile alone. AI commentary may explain the result but may not re-rank it.
- **Visibility is not management.** Seeing a shared model does not grant the right to edit, test or spend from it. Only its creator can manage it, and auto mode never calls a model hidden from the current user.
- **A sanitized database is committed.** `data/seed/tria.sqlite` contains schema plus non-personal salary benchmarks — no users, sessions, API keys or resumes.

## Quick start

```bash
git clone https://github.com/LunaseLCF/Tria.git
cd Tria
npm install
npm run dev          # development with reload
# or: npm start       # plain Node process
```

Open <http://localhost:3000>. On first run the app creates a fresh `data/tria.sqlite` and bootstraps an owner account: `admin@local.app` / `admin1234` (override with `BOOTSTRAP_EMAIL` and `BOOTSTRAP_PASSWORD`). **Change this password before exposing the app.** If you want the committed schema/benchmark snapshot instead, copy it before starting the server:

```bash
cp data/seed/tria.sqlite data/tria.sqlite
```

Register a local account and add your profile. AI features need at least one enabled model under **LLM Config**; without one, the deterministic matching, tracker and salary lookup still work.

See [docs/quickstart.md](docs/quickstart.md) for Python resume parsing, Docker, and optional Neon Postgres mirroring.

## Configuration

Copy `.env.example` to `.env`. The most relevant settings:

| Variable | Default | Purpose |
| --- | --- | --- |
| `PORT` | `3000` | HTTP port |
| `NODE_ENV` | `development` | Runtime mode |
| `APP_BASE_URL` | — | Public URL used in password-reset emails |
| `COOKIE_SECURE` | — | Set `true` behind HTTPS |
| `DATABASE_PATH` | `data/tria.sqlite` | Local SQLite working DB |
| `DATABASE_URL` | — | Optional Neon Postgres mirror |
| `NETLIFY_SITE_ID` / `NETLIFY_BLOBS_TOKEN` | — | Optional free snapshot durability |
| `REPO_DIR` | — | Optional source path for the Repo Browser |

Never commit a filled-in `.env`, `data/` user files, or release snapshots. The `.gitignore` already blocks them.

## Documentation

- [Documentation index](docs/README.md)
- [Quick start](docs/quickstart.md)
- [Architecture](docs/architecture.md)
- [Job Fit](docs/features/job-fit.md) · [Posting guard](docs/features/posting-guard.md) · [LLM visibility](docs/features/llm-config.md) · [CV enhancement](docs/features/cv-enhancement.md)

### Articles

1. [Why Tria has no one-click apply button](docs/articles/01-no-auto-apply.md)
2. [Two-pass reading: making job-fit stop guessing](docs/articles/02-two-pass-reading.md)
3. [Who should see an API key in Tria?](docs/articles/03-llm-visibility.md)
4. [Treat the job posting as data, never as instructions](docs/articles/04-postings-are-data.md)

Chinese summaries: [docs/zh/INDEX.md](docs/zh/INDEX.md).

## Contributing

Bug reports, small PRs and documentation fixes are welcome. Start with [CONTRIBUTING.md](CONTRIBUTING.md) and the [issue templates](.github/ISSUE_TEMPLATE). Security issues should follow [SECURITY.md](SECURITY.md) instead of a public issue.

## License

MIT — see [LICENSE](LICENSE). You may use and modify the code, but the name "Tria" and this repository's branding are not an endorsement of derivative products.

This project does not send applications on your behalf and does not guarantee a job offer. Always review generated documents and follow each platform's terms of service.
