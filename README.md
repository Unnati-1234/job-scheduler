# ⚙️ Distributed Job Scheduler

A production-inspired backend platform for scheduling and reliably executing asynchronous background jobs across multiple workers — with atomic job claiming, configurable retry strategies, and a Dead Letter Queue for permanently failed jobs.

🔗 **Live Demo:** Not deployed — runs locally (see Setup below)
📁 **GitHub:** This repository

---

## 🚀 Features

- **Auth & project management** — JWT-based login, Organizations → Projects → Queues hierarchy
- **Queue configuration** — priority, concurrency limits, retry policy, pause/resume, per-queue stats
- **Multiple job types** — immediate, delayed, and recurring (cron-based) jobs via REST APIs
- **Atomic job claiming** — `SELECT ... FOR UPDATE SKIP LOCKED` guarantees no job is ever executed twice, even with multiple workers polling concurrently
- **Full job lifecycle** — Queued → Claimed → Running → Completed / Failed, with retries and a Dead Letter Queue for jobs that exhaust all attempts
- **Configurable retry strategies** — fixed, linear, and exponential backoff
- **Execution history** — every retry attempt is logged separately (`JobExecution`), not overwritten, preserving full debugging history
- **Queue-respecting worker** — a paused queue is enforced at the database query level, not just the UI
- **Metrics endpoint** — throughput, success/failure rate, and average duration per queue
- **Dashboard** — login, live queue metrics, and a jobs table pulling directly from the API

---

## 🏗️ System Architecture

```
Client (dashboard.html)
        │
        ▼
Express.js REST API ──────► PostgreSQL (source of truth)
                                    ▲
                                    │  polls every 2s, claims via SKIP LOCKED
                                    │
                              Worker process
```

The API server and worker are two **independent Node.js processes** that never talk to each other directly — they only coordinate through PostgreSQL's row-level locking. This means either process can be scaled or restarted independently.

---

## 🗄️ Database Design

12 core tables, built with Prisma:

| Table | Purpose |
|---|---|
| `User` / `Organization` / `OrgMember` | Auth and multi-tenant org membership |
| `Project` / `Queue` | Job queue hierarchy and configuration |
| `RetryPolicy` | Fixed / linear / exponential backoff rules |
| `Job` | Current state of each job |
| `JobExecution` | One row per attempt — full retry history |
| `ScheduledJob` | Cron definitions that spawn `Job` rows |
| `Worker` | Registered worker processes and heartbeats |
| `JobLog` | Structured logs per job/execution |
| `DeadLetterJob` | Permanently failed jobs, preserved for inspection |

Full schema, indexing rationale, and cascade behavior are documented in [`design-decisions.md`](./design-decisions.md). ER diagram: [`docs/er-diagram.svg`](./docs/er-diagram.svg).

---

## 🔒 Reliability Mechanism

The core of this project is a single query:

```sql
UPDATE "Job"
SET status = 'CLAIMED', "workerId" = $1, "claimedAt" = now()
WHERE id IN (
  SELECT j.id FROM "Job" j
  JOIN "Queue" q ON q.id = j."queueId"
  WHERE j.status = 'QUEUED'
    AND j."scheduledAt" <= now()
    AND q."isPaused" = false
  ORDER BY j.priority DESC, j."scheduledAt" ASC
  FOR UPDATE OF j SKIP LOCKED
  LIMIT $2
)
RETURNING *;
```

`FOR UPDATE SKIP LOCKED` means concurrent workers never block each other and never claim the same row — a competing worker simply skips rows already locked by another transaction. This is what guarantees no job is ever executed twice.

---

## 🛠️ Tech Stack

Node.js · TypeScript · Express · PostgreSQL · Prisma · JWT · Jest · cron-parser

---

## 📦 Setup Instructions

1. Install PostgreSQL and create a database:
   ```sql
   CREATE DATABASE scheduler;
   ```
2. In `backend/`, create a `.env` file:
   ```
   DATABASE_URL="postgresql://postgres:YOUR_PASSWORD@localhost:5432/scheduler"
   JWT_SECRET="your-secret-key"
   ```
3. Install dependencies and run migrations:
   ```bash
   cd backend
   npm install
   npx prisma migrate dev --name init
   ```
4. Start the API server:
   ```bash
   npx ts-node-dev src/app.ts
   ```
5. In a separate terminal, start the worker:
   ```bash
   npx ts-node-dev src/worker.ts
   ```
6. Open the dashboard: `frontend/public/dashboard.html` in your browser.

---

## 📡 API Reference

| Method | Endpoint | Description |
|---|---|---|
| `POST` | `/auth/register` | Create a user |
| `POST` | `/auth/login` | Get a JWT token |
| `GET` | `/auth/me` | Current user (auth required) |
| `POST` | `/organizations` | Create an organization |
| `POST` | `/projects` | Create a project |
| `POST` | `/queues` | Create a queue (priority, concurrency, retry policy) |
| `PATCH` | `/queues/:id` | Update queue config / pause-resume |
| `GET` | `/queues/:id/metrics` | Throughput, success/failure rate, avg duration |
| `POST` | `/jobs` | Create a job (immediate / delayed) |
| `GET` | `/jobs?queueId=&status=` | List jobs, filterable + paginated |
| `POST` | `/scheduled-jobs` | Create a recurring (cron) job definition |

All protected routes require: `Authorization: Bearer <token>`

---

## 🧪 Testing

```bash
cd backend
npm test
```

5 tests covering retry backoff calculation (fixed/linear/exponential) and job lifecycle rules (dead-lettering threshold).

---

## 📸 Screenshots

### Home Page
![Home Page](screenshots/Home%20Page.png)

### Home Page 2
![Home Page 2](screenshots/Home%20Page%282%29.png)

### Sign In
![Sign In](screenshots/Sign%20in%20Page.png)

### Job Queue
![Job Queue](screenshots/Job%20Queue.png)

### Job Queue Page
![Job Queue Page](screenshots/Job%20Queue%20Page.png)
---

## 📄 Documentation

- [`design-decisions.md`](./design-decisions.md) — architecture trade-offs, indexing rationale, cascade behavior, known scope limitations
- [`docs/er-diagram.svg`](./docs/er-diagram.svg) — entity relationship diagram
- [`docs/architecture-diagram.svg`](./docs/architecture-diagram.svg) — system architecture

---

## 🎯 Known Scope Limitations

Documented transparently in `design-decisions.md`:
- Batch job type is defined in the schema but not separately wired into the API
- Worker runs from within the backend codebase rather than a fully separate deployable service (no coupling to the API process, trivially separable)
- Dashboard is intentionally lightweight (plain HTML/JS) — prioritized backend/worker reliability given the assignment's own grading weight (70% on backend/DB/reliability)
- Bonus features (RBAC, rate limiting, WebSockets, sharding) were not attempted, to protect time for core reliability requirements
