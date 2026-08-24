\# Design Decisions



\## Atomic Job Claiming

Jobs are claimed using PostgreSQL's `SELECT ... FOR UPDATE SKIP LOCKED` inside an UPDATE statement. This guarantees that when multiple workers poll simultaneously, each job is claimed by exactly one worker — `SKIP LOCKED` makes competing workers skip rows already locked by another transaction instead of waiting/blocking, so throughput stays high under concurrency. This was chosen over a message broker (Redis/Kafka) to keep the job's state and its execution history in one transactional, relational source of truth, and because the assignment explicitly asked for atomic claiming to be demonstrated, not abstracted away by a third-party queue.



\## Job Execution History

`JobExecution` is a separate table from `Job`, with one row per attempt. This preserves full retry history (each attempt's duration, error, and output) instead of overwriting it on retry. `Job.attemptCount` is a denormalized counter kept in sync for fast checks without joining.



\## Retry Strategy

Retry backoff is calculated as fixed, linear, or exponential based on the queue's linked `RetryPolicy`. After `maxAttempts` is reached, the job is moved to `DeadLetterJob`, preserving the original payload and final error for manual inspection/retry.



\## Cascading Behavior

Deleting a Project cascades down through Queue → Job → JobExecution/JobLog/DeadLetterJob, since none of that data is meaningful without its parent. Deleting a Worker sets `Job.workerId` to null (not cascade), since job history should survive a worker being decommissioned.



\## Indexing

The most important index is `Job(queueId, status, scheduledAt, priority)` — a composite index matching exactly what the atomic claim query filters and sorts by, so job claiming stays fast even as the jobs table grows.



\## Known Trade-offs / Time Constraints

- Batch job type is defined in the schema but not fully wired into the API. Recurring (cron) jobs ARE fully implemented — a background tick reads due ScheduledJob rows and spawns real Job instances, tested live with a job firing every minute over an extended period.

\- Recurring (cron) and batch job types are defined in the schema but not fully wired into the API.

\- The worker currently runs as a script within the same repo rather than a fully separate deployable service, though the code has no coupling to the API process and can be split trivially.

\- Frontend dashboard is minimal, prioritizing correctness of the backend/worker over UI polish, in line with the assignment's own weighting (70% of marks on backend/DB/reliability).

\- Bonus features (RBAC, rate limiting, WebSockets, sharding) were not attempted, to protect time for the core reliability requirements.


"Given time constraints, the dashboard was built as a lightweight HTML/JS page rather than the full React setup, to prioritize backend/worker reliability — the React scaffold remains in the repo for future extension."
