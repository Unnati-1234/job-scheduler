import prisma from "./db/prisma";
import { processScheduledJobs } from "./services/scheduler.service";

const POLL_INTERVAL_MS = 2000;

let isShuttingDown = false;

async function schedulerLoop(): Promise<void> {
  while (!isShuttingDown) {
    try {
      await processScheduledJobs();
    } catch (error) {
      console.error("Scheduler error:", error);
    }

    await new Promise<void>((resolve) => {
      setTimeout(resolve, POLL_INTERVAL_MS);
    });
  }
}

async function gracefulShutdown(): Promise<void> {
  if (isShuttingDown) {
    return;
  }

  isShuttingDown = true;

  console.log("Shutting down scheduler gracefully...");

  await prisma.$disconnect();

  process.exit(0);
}

process.on("SIGINT", gracefulShutdown);
process.on("SIGTERM", gracefulShutdown);

async function main(): Promise<void> {
  try {
    console.log("Scheduler started.");
    console.log("Polling for scheduled jobs...");

    await schedulerLoop();
  } catch (error) {
    console.error("Scheduler startup error:", error);

    await prisma.$disconnect();

    process.exit(1);
  }
}

main();