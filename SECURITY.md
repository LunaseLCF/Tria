# Security policy

## Reporting a vulnerability

Please **do not** open a public issue for a security problem. Use GitHub's private vulnerability reporting on this repository, or contact the maintainer directly through GitHub. Include:

- affected endpoint or file;
- a minimal reproduction;
- the impact you observed;
- whether you tested against a local instance only.

Do not include real user data, API keys or session tokens in a report. Please give us a reasonable window to fix the issue before publishing details.

## Handling user data in this repository

- `data/` holds real local data and is ignored by git. Never commit it.
- `data/seed/tria.sqlite` is the only committed database. It contains schema and non-personal salary benchmarks only. Regenerate it with `DELETE` + `VACUUM` before publishing any updated copy.
- `release 1.0.x/` folders are local snapshots that may contain real users, API keys and `.env` files. They are ignored and must stay out of commits.
- Files matching `*_cookie.txt` are local browser captures and are ignored.
- `.env` is ignored. Use `.env.example` as the template.

## Deployment cautions

- Change the bootstrap owner password before exposing the app. Defaults exist only for first-run local use.
- Use HTTPS and set `COOKIE_SECURE=true` in production.
- Do not point `REPO_DIR` at a directory containing secrets; the Repo Browser exposes files under that path to authorised users.
- Job postings are untrusted input. Keep `server/posting-guard.js` in the path of any feature that sends posting text to a model.
- Review generated CVs and cover letters before use. The app does not auto-apply and does not guarantee acceptance by an ATS or employer.

## Scope

This policy covers the code in this public repository. It does not cover third-party job boards, LLM providers or any separate hosted instance.
