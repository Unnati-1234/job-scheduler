import { CronExpressionParser } from "cron-parser";

import prisma from "../db/prisma";

/**
 * Process recurring scheduled jobs that are due.
 *
 * The scheduler:
 * 1. Finds active schedules whose nextRunAt is due.
 * 2. Calculates the next cron execution time.
 * 3. Atomically updates the schedule.
 * 4. Creates a normal QUEUED job.
 *
 * The conditional update prevents duplicate job generation
 * when multiple scheduler processes are accidentally running.
 */
export async function processScheduledJobs(): Promise<void> {
  const now = new Date();

  const scheduledJobs = await prisma.scheduledJob.findMany({
    where: {
      isActive: true,
      OR: [
        {
          nextRunAt: null,
        },
        {
          nextRunAt: {
            lte: now,
          },
        },
      ],
    },
  });

  for (const scheduledJob of scheduledJobs) {
    try {
      /**
       * Calculate the next execution time from the cron expression.
       */
      const interval = CronExpressionParser.parse(
        scheduledJob.cronExpression,
        {
          currentDate: now,
        }
      );

      const nextRun = interval.next().toDate();

      /**
       * Atomically claim this scheduled occurrence.
       *
       * If another scheduler already updated it,
       * updated.count will be 0 and we skip it.
       */
      const updated = await prisma.scheduledJob.updateMany({
        where: {
          id: scheduledJob.id,
          isActive: true,
          OR: [
            {
              nextRunAt: null,
            },
            {
              nextRunAt: {
                lte: now,
              },
            },
          ],
        },
        data: {
          lastRunAt: now,
          nextRunAt: nextRun,
        },
      });

      if (updated.count === 0) {
        continue;
      }

      /**
       * Create the actual job instance.
       *
       * The scheduler only creates the job.
       * The worker will later claim and execute it.
       */
      await prisma.job.create({
        data: {
          queueId: scheduledJob.queueId,
          type: "RECURRING",
          payload: scheduledJob.payloadTemplate,
          status: "QUEUED",
          scheduledAt: now,
          scheduledJobId: scheduledJob.id,
        },
      });

      console.log(
        `Recurring job created from schedule ${scheduledJob.id}`
      );
    } catch (error) {
      console.error(
        `Failed to process scheduled job ${scheduledJob.id}:`,
        error
      );
    }
  }
}