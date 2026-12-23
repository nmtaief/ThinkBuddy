# ThinkBuddy — Architecture Map

One-page map of where things live and who owns state, so new features land
in the existing structure instead of growing a parallel one. Deeper design
docs are in `docs/` (start with `docs/01_ARCHITECTURE.md`); this file is the
practical "where do I put this?" index. Updated 2026-12-23 (PR #136).

## Runtime shape

```
Browser
  └─ web/  Next.js app (Vercel, production only — previews OFF until after
  │        the 2026-12-26 competition)
  │   ├─ src/app/            routes + BFF API routes (src/app/api/*)
  │   ├─ src/components/     UI, grouped by audience (student/ parent/
  │   │                      auth/ layout/ fx/)
  │   ├─ src/lib/            logic separated from UI (see below)
  │   └─ src/hooks/          React hooks (useVoiceBuddy)
  └─ BFF proxy (src/app/api/proxy, src/lib/upstream.ts, src/lib/session.ts)
       └─ gateway/  FastAPI gateway (auth, rate/body caps, routing)
            └─ core/  FastAPI core (chat/Buddy, curriculum, routine,
                      revision, admin, auth, families, HSC, …)
                 ├─ Neon Postgres   users, routine, progress, admin config
                 ├─ Upstash Redis   Buddy answer cache, sessions
                 └─ Graph KB v6     67 books, loaded from GRAPH_KB_URL
                                    (Google Drive) — never downgrade
rag/        graph retrieval + ingest tooling behind core/chat
workers/    Celery background jobs (planner, quiz, notifications, cleanup)
android/    Android shell        packages/shared/  shared contracts
tests/      backend tests        web/tests/        web unit + Playwright
```

## Frontend logic separation (`web/src/lib/`)

Components render; `lib/` decides. New non-trivial logic goes in `lib/`,
not inside a component file.

| Area | Module(s) |
|---|---|
| API/session | `api-client.ts`, `session.ts`, `upstream.ts`, `admin-auth.ts` |
| Theme | `theme.ts` — single owner of light/dark read/apply/persist |
| Exam target | `exam-target.ts` — countdown + timetable entry from stored exam |
| Storage keys | `storage-keys.ts` — registry of every `tb_*` localStorage key |
| Routine/study loop | `routine-sync.ts`, `allocation-engine.ts`, `revision-queue-engine.ts`, `exam-mode-engine.ts` |
| Curriculum/quiz | `curriculum-data.ts`, `curriculum-study-engine.ts`, `qbank-subjects.ts`, `cq-topic-mapping.ts`, `quiz-help.ts`, `broad-questions-data.ts` |
| Notes/revision | `study-notes.ts`, `revision-cards.ts`, `deep-explanation-engine.ts` |
| i18n/types | `i18n.ts`, `types.ts` |
| Admin export | `admin-export.js` (plain JS, unit-tested) |

`src/app/page.tsx` is the shell/orchestrator: auth gate, tab routing,
theme/lang state, today-data loading. Feature UI lives in
`components/student/*` and `components/parent/*`; a new feature goes
inside the existing section it belongs to (e.g. study-loop features inside
Syllabus & Routine), not in a new top-level panel.

## State ownership

| State | Owner | Notes |
|---|---|---|
| Account, routine, progress, notes | Neon via core API | Source of truth; browser copies are mirrors |
| Buddy answer cache | Redis (30d) | Repeat question = 0 tokens; "bujhlam na" bypasses |
| Session | BFF cookies (`lib/session.ts`) | Never in localStorage |
| Theme / language | `lib/theme.ts`, `tb_theme` / `tb_lang` | Light default; layout.tsx bootstrap copy stays inline (no flash) |
| Exam target | `lib/exam-target.ts`, `tb_exam_date`/`tb_exam_name` | Written only by onboarding wizard |
| Routine mirror | `lib/routine-sync.ts`, `tb_study_loop_*`, `tb_active_schedule` | Synced from backend payload |
| Chat | `AIChatView` component state + `tb_buddy_prefill` hand-off | Prefill key owned by `lib/quiz-help.ts` |
| Progress counters | `tb_streak_days`, `tb_study_minutes_today`, `tb_completed_task_ids_<date>` | TodayView/ProgressView |
| Everything else `tb_*` | `lib/storage-keys.ts` registry | One spelling, one owner per key |

Rules for new state: pick the row it belongs to; if it's browser state,
add the key to `storage-keys.ts` first and import it — no new raw
`localStorage.getItem("tb_…")` literals. If two components need it, it
belongs in `lib/`, not copied into both.

## Known debt (post-competition, deliberately not touched before Dec 26)

- God components: `StudentOnboardingWizard` (~2.0k lines),
  `StudySessionRoomView` (~1.7k), `AIChatView` (~1.2k) — split by
  sub-view/hook when there's time to re-verify visually.
- Many older call sites still use raw `tb_*` literals; migrate them to
  `storage-keys.ts` opportunistically when editing those files.
- Study-loop score sync fetch is duplicated in quiz/today/session views;
  extract to `lib/` with the next change there.
- Root has legacy dirs (`api/`, `apps/`, `services/`, `design/`,
  `docs-generated/`, `reports/`) — audit before deleting; some may feed
  scripts. Orphaned web components were removed in PR #136
  (LandingPage, AdminAITutorView, AnalyticsDashboard, english-writing-tutor,
  mastery-read-interface — 3,011 lines, zero references).
