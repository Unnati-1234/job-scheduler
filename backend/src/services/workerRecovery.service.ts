import prisma from "../db/prisma";

const STALE_JOB_TIMEOUT_MS = 30_000;

export async function recoverStaleJobs(): Promise<void> {
  const staleBefore = new Date(
    Date.now() - STALE_JOB_TIMEOUT_MS
  );

  const staleJobs = await prisma.job.findMany({
    where: {
      status: {
        in: ["CLAIMED", "RUNNING"],
      },
      OR: [
        {
          claimedAt: {
            lt: staleBefore,
          },
        },
        {
          startedAt: {
            lt: staleBefore,
          },
        },
      ],
    },
    select: {
      id: true,
      attemptCount: true,
      maxAttempts: true,
    },
  });

  for (const job of staleJobs) {
    const nextAttemptCount = job.attemptCount + 1;

    if (nextAttemptCount >= job.maxAttempts) {
      await prisma.job.update({
        where: { id: job.id },
        data: {
          status: "DEAD_LETTERED",
          attemptCount: nextAttemptCount,
          workerId: null,
        },
      });

      await prisma.jobLog.create({
        data: {
          jobId: job.id,
          level: "ERROR",
          message:
            "Job moved to dead letter after worker became stale",
        },
      });

      console.log(
        `Recovered stale job ${job.id} -> DEAD_LETTERED`
      );

      continue;
    }

    await prisma.job.update({
      where: { id: job.id },
      data: {
        status: "QUEUED",
        attemptCount: nextAttemptCount,
        workerId: null,
        claimedAt: null,
        startedAt: null,
        scheduledAt: new Date(),
      },
    });

    await prisma.jobLog.create({
      data: {
        jobId: job.id,
        level: "WARN",
        message:
          "Job recovered after worker became stale and returned to queue",
      },
    });

    console.log(
      `Recovered stale job ${job.id} -> QUEUED`
    );
  }
}