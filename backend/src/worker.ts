import { randomUUID } from "crypto";

import prisma from "./db/prisma";
import { recoverStaleJobs } from "./services/workerRecovery.service";

const WORKER_ID = randomUUID();
const HOSTNAME = `worker-${process.pid}`;
const POLL_INTERVAL_MS = 2000;
const CLAIM_LIMIT = 3;

let isShuttingDown = false;

async function registerWorker() {
  await prisma.worker.create({
    data: {
      id: WORKER_ID,
      hostname: HOSTNAME,
      status: "IDLE",
    },
  });

  console.log(`Worker registered: ${WORKER_ID}`);
}

async function claimJobs(limit: number) {
  const jobs = await prisma.$queryRawUnsafe<any[]>(
    `
    WITH eligible_jobs AS (
      SELECT j.id
      FROM "Job" j
      JOIN "Queue" q
        ON q.id = j."queueId"
      WHERE j.status = 'QUEUED'
        AND j."scheduledAt" <= now()
        AND q."isPaused" = false
        AND (
          SELECT COUNT(*)
          FROM "Job" running_job
          WHERE running_job."queueId" = j."queueId"
            AND running_job.status IN ('CLAIMED', 'RUNNING')
        ) < q."concurrencyLimit"
        AND NOT EXISTS (
          SELECT 1
          FROM "JobDependency" dependency
          JOIN "Job" dependency_job
            ON dependency_job.id = dependency."dependsOnJobId"
          WHERE dependency."jobId" = j.id
            AND dependency_job.status <> 'COMPLETED'
        )
      ORDER BY
        j.priority DESC,
        j."scheduledAt" ASC,
        j."createdAt" ASC
      FOR UPDATE OF j SKIP LOCKED
      LIMIT $1
    )
    UPDATE "Job" j
    SET
      status = 'CLAIMED',
      "workerId" = $2,
      "claimedAt" = now()
    FROM eligible_jobs e
    WHERE j.id = e.id
    RETURNING j.*;
    `,
    limit,
    WORKER_ID
  );

  return jobs;
}

function calculateBackoffMs(
  strategy: string,
  baseDelayMs: number,
  maxDelayMs: number | null,
  attemptNo: number
) {
  let delayMs: number;

  switch (strategy) {
    case "FIXED":
      delayMs = baseDelayMs;
      break;

    case "LINEAR":
      delayMs = baseDelayMs * attemptNo;
      break;

    case "EXPONENTIAL":
    default:
      delayMs =
        baseDelayMs * Math.pow(2, attemptNo - 1);
      break;
  }

  if (maxDelayMs !== null) {
    delayMs = Math.min(delayMs, maxDelayMs);
  }

  return delayMs;
}

async function executeJob(job: any) {
  const attemptNo = job.attemptCount + 1;
  const startedAt = new Date();

  const runningJob = await prisma.job.updateMany({
    where: {
      id: job.id,
      status: "CLAIMED",
      workerId: WORKER_ID,
    },
    data: {
      status: "RUNNING",
      startedAt,
    },
  });

  if (runningJob.count === 0) {
    console.log(
      `Job ${job.id} was no longer available for execution`
    );
    return;
  }

  const execution = await prisma.jobExecution.create({
    data: {
      jobId: job.id,
      attemptNo,
      status: "RUNNING",
      startedAt,
      workerId: WORKER_ID,
    },
  });

  console.log(
    `Executing job ${job.id}, attempt ${attemptNo}`
  );

  try {
    await new Promise<void>((resolve) => {
      setTimeout(resolve, 100);
    });

    const finishedAt = new Date();

    const durationMs =
      finishedAt.getTime() - startedAt.getTime();

    const output = {
      success: true,
      jobId: job.id,
      workerId: WORKER_ID,
      completedAt: finishedAt.toISOString(),
    };

    await prisma.$transaction([
      prisma.jobExecution.update({
        where: { id: execution.id },
        data: {
          status: "SUCCEEDED",
          finishedAt,
          durationMs,
          output,
        },
      }),

      prisma.job.update({
        where: { id: job.id },
        data: {
          status: "COMPLETED",
          completedAt: finishedAt,
          attemptCount: attemptNo,
          workerId: null,
        },
      }),

      prisma.jobLog.create({
        data: {
          jobId: job.id,
          executionId: execution.id,
          level: "INFO",
          message: `Job completed successfully on attempt ${attemptNo}`,
        },
      }),
    ]);

    console.log(
      `Job ${job.id} completed successfully`
    );
  } catch (error) {
    const finishedAt = new Date();

    const durationMs =
      finishedAt.getTime() - startedAt.getTime();

    const errorMessage =
      error instanceof Error
        ? error.message
        : "Unknown job execution error";

    await prisma.jobExecution.update({
      where: { id: execution.id },
      data: {
        status: "FAILED",
        finishedAt,
        durationMs,
        error: errorMessage,
      },
    });

    await prisma.jobLog.create({
      data: {
        jobId: job.id,
        executionId: execution.id,
        level: "ERROR",
        message: `Job execution failed: ${errorMessage}`,
      },
    });

    const queue = await prisma.queue.findUnique({
      where: { id: job.queueId },
      include: { retryPolicy: true },
    });

    const retryPolicy = queue?.retryPolicy;

    const maxRetries =
      retryPolicy?.maxRetries ?? job.maxAttempts;

    const newAttemptCount = attemptNo;

    if (newAttemptCount >= maxRetries) {
      await prisma.$transaction([
        prisma.job.update({
          where: { id: job.id },
          data: {
            status: "DEAD_LETTERED",
            attemptCount: newAttemptCount,
            workerId: null,
          },
        }),

        prisma.deadLetterJob.create({
          data: {
            jobId: job.id,
            originalPayload: job.payload,
            finalError: errorMessage,
            attemptCount: newAttemptCount,
          },
        }),

        prisma.jobLog.create({
          data: {
            jobId: job.id,
            executionId: execution.id,
            level: "ERROR",
            message: `Job moved to dead letter after ${newAttemptCount} attempts`,
          },
        }),
      ]);

      console.log(
        `Job ${job.id} moved to dead letter`
      );

      return;
    }

    const strategy =
      retryPolicy?.strategy ?? "EXPONENTIAL";

    const baseDelayMs =
      retryPolicy?.baseDelayMs ?? 1000;

    const maxDelayMs =
      retryPolicy?.maxDelayMs ?? null;

    const delayMs = calculateBackoffMs(
      strategy,
      baseDelayMs,
      maxDelayMs,
      attemptNo
    );

    const nextAttemptAt =
      new Date(Date.now() + delayMs);

    await prisma.$transaction([
      prisma.job.update({
        where: { id: job.id },
        data: {
          status: "QUEUED",
          attemptCount: newAttemptCount,
          scheduledAt: nextAttemptAt,
          workerId: null,
        },
      }),

      prisma.jobLog.create({
        data: {
          jobId: job.id,
          executionId: execution.id,
          level: "WARN",
          message: `Job scheduled for retry in ${delayMs}ms using ${strategy} backoff`,
        },
      }),
    ]);

    console.log(
      `Job ${job.id} failed. Retry scheduled in ${delayMs}ms`
    );
  }
}

async function updateHeartbeat(
  status: "IDLE" | "BUSY"
) {
  try {
    await prisma.worker.update({
      where: { id: WORKER_ID },
      data: {
        status,
        lastHeartbeatAt: new Date(),
      },
    });
  } catch (error) {
    console.error(
      "Failed to update worker heartbeat:",
      error
    );
  }
}

async function pollLoop() {
  while (!isShuttingDown) {
    try {
      await recoverStaleJobs();

      const jobs = await claimJobs(CLAIM_LIMIT);

      if (jobs.length > 0) {
        console.log(
          `Claimed ${jobs.length} job(s)`
        );

        await updateHeartbeat("BUSY");

        await Promise.all(
          jobs.map((job) =>
            executeJob(job)
          )
        );
      } else {
        await updateHeartbeat("IDLE");
      }
    } catch (error) {
      console.error(
        "Poll loop error:",
        error
      );
    }

    await new Promise<void>((resolve) => {
      setTimeout(
        resolve,
        POLL_INTERVAL_MS
      );
    });
  }
}

async function gracefulShutdown() {
  if (isShuttingDown) {
    return;
  }

  console.log(
    "Shutting down worker gracefully..."
  );

  isShuttingDown = true;

  try {
    await prisma.worker.update({
      where: { id: WORKER_ID },
      data: {
        status: "OFFLINE",
      },
    });
  } catch (error) {
    console.error(
      "Failed to mark worker offline:",
      error
    );
  } finally {
    await prisma.$disconnect();
    process.exit(0);
  }
}

process.on(
  "SIGINT",
  gracefulShutdown
);

process.on(
  "SIGTERM",
  gracefulShutdown
);

async function main() {
  try {
    await registerWorker();

    console.log(
      `Worker ${WORKER_ID} started.`
    );

    console.log(
      "Polling for jobs..."
    );

    await pollLoop();
  } catch (error) {
    console.error(
      "Worker startup error:",
      error
    );

    await prisma.$disconnect();

    process.exit(1);
  }
}

main();