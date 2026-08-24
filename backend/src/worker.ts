import prisma from "./db/prisma";
import { randomUUID } from "crypto";
import { CronExpressionParser } from "cron-parser";

const WORKER_ID = randomUUID();
const HOSTNAME = "worker-1";
const POLL_INTERVAL_MS = 2000;

let isShuttingDown = false;

async function registerWorker() {
  await prisma.worker.create({
    data: { id: WORKER_ID, hostname: HOSTNAME, status: "IDLE" },
  });
  console.log(`Worker registered: ${WORKER_ID}`);
}

// The core atomic claim query — prevents two workers from grabbing the same job
async function claimJobs(limit: number) {
  const jobs = await prisma.$queryRawUnsafe<any[]>(
    `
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
    `,
    WORKER_ID,
    limit
  );
  return jobs;
}

function calculateBackoffMs(attempt: number, baseDelayMs: number, strategy: string): number {
  if (strategy === "FIXED") return baseDelayMs;
  if (strategy === "LINEAR") return baseDelayMs * attempt;
  // EXPONENTIAL default
  return baseDelayMs * Math.pow(2, attempt - 1);
}

async function executeJob(job: any) {
  await prisma.job.update({
    where: { id: job.id },
    data: { status: "RUNNING", startedAt: new Date() },
  });

  const execution = await prisma.jobExecution.create({
    data: {
      jobId: job.id,
      attemptNo: job.attemptCount + 1,
      status: "RUNNING",
      workerId: WORKER_ID,
    },
  });

  await prisma.jobLog.create({
    data: { jobId: job.id, executionId: execution.id, level: "INFO", message: `Attempt ${job.attemptCount + 1} started` },
  });

  try {
    // Simulate real job work. Replace this block with actual job-type handling later.
    await new Promise((resolve) => setTimeout(resolve, 1000));
    if (Math.random() < 0.3) {
      throw new Error("Simulated random failure");
    }

    await prisma.jobExecution.update({
      where: { id: execution.id },
      data: { status: "SUCCEEDED", finishedAt: new Date(), durationMs: 1000 },
    });

    await prisma.job.update({
      where: { id: job.id },
      data: { status: "COMPLETED", completedAt: new Date(), attemptCount: { increment: 1 }, workerId: null },
    });

    await prisma.jobLog.create({
      data: { jobId: job.id, executionId: execution.id, level: "INFO", message: "Job completed successfully" },
    });

    console.log(`✅ Job ${job.id} completed`);
  } catch (err: any) {
    await prisma.jobExecution.update({
      where: { id: execution.id },
      data: { status: "FAILED", finishedAt: new Date(), error: err.message },
    });

    await prisma.jobLog.create({
      data: { jobId: job.id, executionId: execution.id, level: "ERROR", message: err.message },
    });

    const newAttemptCount = job.attemptCount + 1;

    if (newAttemptCount >= job.maxAttempts) {
      // Move to Dead Letter Queue
      await prisma.deadLetterJob.create({
        data: {
          jobId: job.id,
          originalPayload: job.payload,
          finalError: err.message,
          attemptCount: newAttemptCount,
        },
      });
      await prisma.job.update({
        where: { id: job.id },
        data: { status: "DEAD_LETTERED", attemptCount: newAttemptCount, workerId: null },
      });
      console.log(`💀 Job ${job.id} moved to Dead Letter Queue`);
    } else {
      // Retry with backoff
      const delayMs = calculateBackoffMs(newAttemptCount, 1000, "EXPONENTIAL");
      await prisma.job.update({
        where: { id: job.id },
        data: {
          status: "QUEUED",
          attemptCount: newAttemptCount,
          scheduledAt: new Date(Date.now() + delayMs),
          workerId: null,
        },
      });
      console.log(`🔁 Job ${job.id} will retry in ${delayMs}ms (attempt ${newAttemptCount}/${job.maxAttempts})`);
    }
  }
}

async function pollLoop() {
  while (!isShuttingDown) {
    try {
      await tickScheduledJobs();
      const jobs = await claimJobs(3);
      if (jobs.length > 0) {
        console.log(`Claimed ${jobs.length} job(s)`);
        await Promise.all(jobs.map((job) => executeJob(job)));
      }
      await prisma.worker.update({
        where: { id: WORKER_ID },
        data: { lastHeartbeatAt: new Date(), status: jobs.length > 0 ? "BUSY" : "IDLE" },
      });
    } catch (err) {
      console.error("Poll loop error:", err);
    }
    await new Promise((resolve) => setTimeout(resolve, POLL_INTERVAL_MS));
  }
}

async function gracefulShutdown() {
  console.log("Shutting down worker gracefully...");
  isShuttingDown = true;
  await prisma.worker.update({ where: { id: WORKER_ID }, data: { status: "OFFLINE" } });
  process.exit(0);
}

process.on("SIGINT", gracefulShutdown);
process.on("SIGTERM", gracefulShutdown);

async function main() {
  await registerWorker();
  console.log("Worker started, polling for jobs...");
  await pollLoop();
}

async function tickScheduledJobs() {
  const dueJobs = await prisma.scheduledJob.findMany({
    where: {
      isActive: true,
      OR: [{ nextRunAt: null }, { nextRunAt: { lte: new Date() } }],
    },
  });

  for (const sj of dueJobs) {
    try {
      await prisma.job.create({
        data: {
          queueId: sj.queueId,
          type: "RECURRING",
          payload: sj.payloadTemplate as any,
          status: "QUEUED",
          scheduledAt: new Date(),
          scheduledJobId: sj.id,
        },
      });

      const interval = CronExpressionParser.parse(sj.cronExpression);
      const nextRun = interval.next().toDate();

      await prisma.scheduledJob.update({
        where: { id: sj.id },
        data: { lastRunAt: new Date(), nextRunAt: nextRun },
      });

      console.log(`⏰ Spawned job from scheduled job "${sj.name}", next run: ${nextRun}`);
    } catch (err) {
      console.error(`Failed to tick scheduled job ${sj.id}:`, err);
    }
  }
}

main();