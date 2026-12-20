# Demo Judge Checklist (one page)

## Start (judge-day machine, ~5 min before)
```powershell
.\scripts\start_demo.ps1        # compose stack + ngrok, waits for /healthz, prints public URL
```
Prereqs: Docker Desktop running · ngrok authenticated (`ngrok config check`) · `.env` has
`DEMO_MODE_ENABLED=true` and a real `OPENROUTER_API_KEY=` (or admin-panel AI tutor config).

## URLs
- Site: https://thinkbuddy-web.vercel.app
- Gateway health (local): http://127.0.0.1:8000/healthz
- Site health: https://thinkbuddy-web.vercel.app/api/health → expect `{"status":"ok",...}`

## If the ngrok URL changed
Update Vercel `BACKEND_GATEWAY_URL` (Production + Preview) to the new tunnel URL, then redeploy
production (`vercel promote` the new preview). The script prints a reminder only when it changed.
Free-plan static domain: ngrok dashboard → Cloud Edge → Domains → reserve the 1 free static
domain, then run `ngrok http 8000 --domain=<your-domain>`.

## Judge steps
1. Open the site → **Demo Student** (or Demo Parent) button under the login form.
2. Confirm the amber 🎓 demo banner at the top.
3. Today view → start a study task / practice quiz (works offline of LLM).
4. AI Chat: ask a textbook question (e.g. “সালোকসংশ্লেষণ কী?”) → expect streamed reply + citations.
   - Demo cap: 25 AI calls per 2-hour demo session, then a Bangla “limit reached” message.
5. Parent flow: log out → **Demo Parent** → dashboard shows the linked demo student.

## Verify 1 hour before
- [ ] `docker compose ps` — core/gateway/postgres/redis/qdrant healthy
- [ ] `alembic current` (in core, `PYTHONPATH=/app`) = `0036_demo_mode_is_demo_flag (head)`
- [ ] Seed: `python scripts/seed_demo.py` in core container; reset works: `--reset`
- [ ] Public demo login succeeds; banner visible; one AI chat reply streams with citations
- [ ] `/api/health` green; kill ngrok briefly → UI shows Bangla “server waking up” error, not a crash page
- [ ] LLM config present: `ai_tutor_configs` has enabled row (`--seed-llm-config`, key from `.env` only)
- [ ] Vercel env: `BACKEND_GATEWAY_URL` = current tunnel, `NEXT_PUBLIC_DEMO_MODE=true`

## Data note
The live DB during demo is the **local compose Postgres — not Neon**. It already has all
migrations through 0036 and the demo seed. On the VPS: point `DATABASE_URL` at the VPS/Neon
Postgres, run `alembic upgrade head`, re-run the demo seed, and set `DEMO_MODE_ENABLED=true`
only on that host's env file. Never commit `.env` or keys.

## Switch demo off afterwards
1. Vercel: remove/set `NEXT_PUBLIC_DEMO_MODE=false` (Production + Preview) → redeploy.
   (Buttons disappear; BFF demo route also 404s without the flag.)
2. Backend: set `DEMO_MODE_ENABLED=false` in `.env`, `docker compose up -d core`.
3. Optional cleanup: `python scripts/seed_demo.py --reset` (deletes demo users + their data).
4. Stop tunnel: `ngrok quit`.
