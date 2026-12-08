# Quick start

## 1. Requirements

- Node.js >= 18
- Python 3.8+ **only** if you want PDF/DOCX resume extraction (`pypdf`, `python-docx`)
- npm

## 2. Install and run

```bash
git clone https://github.com/LunaseLCF/Tria.git
cd Tria
npm install
cp .env.example .env
npm run dev
```

Visit <http://localhost:3000>.

On a fresh database the app creates an owner account:

```text
email: admin@local.app
password: admin1234
```

Set `BOOTSTRAP_EMAIL` and `BOOTSTRAP_PASSWORD` in `.env` before first run to choose your own credentials. Change the password before exposing the app to a network.

Use `npm start` instead of `npm run dev` if you do not want file watching.

## 3. Optional: start from the committed seed database

The app creates its schema automatically. If you also want the committed salary benchmarks, copy the sanitized seed **before** the first server start:

```bash
cp data/seed/tria.sqlite data/tria.sqlite
```

The seed contains schema plus non-personal benchmark data only. It has no users, sessions, API keys or resumes, so you will still register/bootstrapped as a new owner.

## 4. Add an LLM (optional)

AI features need at least one enabled model. Go to **LLM Config**, save a provider, model and API key, then pick it or leave the mode on `auto`. Without a model, job matching, salary lookup, the tracker and CV analysis still work; only AI-generated reports are unavailable.

See [LLM visibility](features/llm-config.md) for what other members can see.

## 5. Docker

```bash
docker build -t tria .
docker run -d -p 3000:3000 -v "$(pwd)/data:/app/data" --name tria tria
```

See `Dockerfile` and `docker-compose.yml` for the full setup.

## 6. Optional: Neon Postgres mirror

Set `DATABASE_URL` to a pooled Neon connection string, then run:

```bash
node scripts/neon-setup.js
node scripts/neon-setup.js --stats
```

After setup, local writes are mirrored to Neon. The local SQLite file stays the synchronous working store.

## 7. Troubleshooting

| Symptom | Check |
| --- | --- |
| `No enabled LLM model configured` | Add and enable a model in LLM Config, or check that hidden/private models are not the only ones enabled. |
| Resume upload fails | Install Python dependencies for `server/extract_text.py` and make sure Python 3.8+ is on `PATH`. |
| Login fails on a fresh install | The owner account is only created when the users table is empty. Check `BOOTSTRAP_EMAIL` / `BOOTSTRAP_PASSWORD`. |
| Reset email never arrives | With no `SMTP_HOST`, emails are written to `data/outbox/` instead. |
