\# Distributed Job Scheduler



A backend system for scheduling and executing background jobs across multiple workers, with retry logic and dead-letter handling.



\## Tech Stack

\- Backend: Node.js, TypeScript, Express

\- Database: PostgreSQL (via Prisma ORM)

\- Worker: Standalone Node.js polling process



\## Setup Instructions



1\. Install PostgreSQL and create a database named `scheduler`.

2\. In `backend/`, create a `.env` file with:



DATABASE\_URL="postgresql://postgres:YOUR\_PASSWORD@localhost:5432/scheduler"

JWT\_SECRET="your-secret-key"



3\. Install dependencies:



cd backend

npm install

npx prisma migrate dev --name init



4\. Run the API server:



npx ts-node-dev src/app.ts



5\. In a separate terminal, run the worker:



npx ts-node-dev src/worker.ts





\## API Endpoints



\- POST /auth/register — create a user

\- POST /auth/login — get a JWT token

\- GET /auth/me — get current user (requires auth)

\- POST /organizations — create an organization

\- POST /projects — create a project under an organization

\- POST /queues — create a queue under a project (priority, concurrency, retry policy)

\- PATCH /queues/:id — update queue config (pause/resume, priority, concurrency)

\- POST /jobs — create a job (immediate or delayed)

\- GET /jobs?queueId=...\&status=... — list jobs with filtering + pagination



All protected routes require header: Authorization: Bearer <token>



\## Core Reliability Mechanism



Jobs are claimed atomically using PostgreSQL's SELECT ... FOR UPDATE SKIP LOCKED, which guarantees no two workers can ever claim the same job — even with multiple workers running concurrently. See design-decisions.md for details.

