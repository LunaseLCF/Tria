# Contributing

Thanks for helping. This project is small enough that a focused pull request is genuinely useful — a doc fix, a failing test case, or one clearly scoped bug is welcome.

## Before you start

- Open an issue first for anything larger than a typo, so we can agree on the scope.
- Read [docs/README.md](docs/README.md) to see what is already implemented. Historical files in `docs/archive/` are not current behaviour.
- Never commit `data/` user files, `.env`, release snapshots, browser cookies or API keys. See [SECURITY.md](SECURITY.md).

## Local setup

```bash
git clone https://github.com/LunaseLCF/Tria.git
cd Tria
npm install
cp .env.example .env
npm run dev
```

Full steps are in [docs/quickstart.md](docs/quickstart.md).

## Code conventions

- The server uses a plain route map in `server/index.js`. Add handlers there rather than introducing a framework.
- Frontend pages are generated from functions in `public/js/app.js`; strings needing translation go through `tr()` and must be added to all three dictionaries in `public/js/i18n.js`.
- A user's profile is the only source of CV facts. Do not let generated text become a new fact source.
- A job posting is untrusted data. Route it through `server/posting-guard.js` before analysis or generation.
- Warnings are yellow and non-blocking by default. Do not silently discard user data, and do not hard-block on a suspicious posting.
- Model visibility is checked with `canSeeLLMModel()` at response, save and call time. Do not add an AI path that bypasses it.

## Checking your work

There is no full test runner yet. At minimum:

```bash
for f in server/*.js public/js/*.js; do node --check "$f" || exit 1; done
```

For changes to fit grading, posting cleanup or model visibility, add a small standalone check that prints concrete inputs and outputs, run it, and paste the result into the PR. If you add a permanent test harness, that is even better.

## Pull request checklist

- [ ] One concern per PR.
- [ ] No user data, keys, cookies or generated release folders included.
- [ ] New UI strings translated in English, Thai and Chinese.
- [ ] Docs or article updated if behaviour changed.
- [ ] `node --check` passes on touched JS files.
- [ ] The PR explains what you verified, not just what you changed.

## Reporting problems

Use the [bug report](.github/ISSUE_TEMPLATE/bug_report.yml) or [feature request](.github/ISSUE_TEMPLATE/feature_request.yml) template. For security issues, follow [SECURITY.md](SECURITY.md) instead of a public issue.
