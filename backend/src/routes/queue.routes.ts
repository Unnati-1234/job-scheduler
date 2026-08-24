import { Router } from "express";
import prisma from "../db/prisma";
import { requireAuth, AuthRequest } from "../middleware/auth.middleware";

const router = Router();

router.use(requireAuth);

// CREATE a queue under a project
router.post("/", async (req: AuthRequest, res) => {
  try {
    const { name, projectId, priority, concurrencyLimit, retryPolicyId } = req.body;
    if (!name || !projectId) {
      return res.status(400).json({ error: "name and projectId are required" });
    }

    const queue = await prisma.queue.create({
      data: {
        name,
        projectId,
        priority: priority ?? 0,
        concurrencyLimit: concurrencyLimit ?? 5,
        retryPolicyId: retryPolicyId ?? null,
      },
    });

    res.status(201).json(queue);
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: "Failed to create queue" });
  }
});

// LIST queues under a project
router.get("/", async (req: AuthRequest, res) => {
  try {
    const projectId = req.query.projectId as string;
    if (!projectId) {
      return res.status(400).json({ error: "projectId query param is required" });
    }

    const queues = await prisma.queue.findMany({ where: { projectId } });
    res.json(queues);
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: "Failed to fetch queues" });
  }
});

// GET one queue with basic stats
router.get("/:id", async (req: AuthRequest, res) => {
  try {
    const queue = await prisma.queue.findUnique({
      where: { id: req.params.id as string },
    });
    if (!queue) {
      return res.status(404).json({ error: "Queue not found" });
    }

    const jobCounts = await prisma.job.groupBy({
      by: ["status"],
      where: { queueId: queue.id },
      _count: true,
    });

    res.json({ ...queue, jobCounts });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: "Failed to fetch queue" });
  }
});

// UPDATE queue config (priority, concurrency, pause/resume, retry policy)
router.patch("/:id", async (req: AuthRequest, res) => {
  try {
    const { priority, concurrencyLimit, isPaused, retryPolicyId } = req.body;

    const queue = await prisma.queue.update({
      where: { id: req.params.id as string },
      data: {
        ...(priority !== undefined && { priority }),
        ...(concurrencyLimit !== undefined && { concurrencyLimit }),
        ...(isPaused !== undefined && { isPaused }),
        ...(retryPolicyId !== undefined && { retryPolicyId }),
      },
    });

    res.json(queue);
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: "Failed to update queue" });
  }
});

// GET metrics for a queue: throughput, success/fail rate
router.get("/:id/metrics", async (req: AuthRequest, res) => {
  try {
    const queueId = req.params.id as string;

    const statusCounts = await prisma.job.groupBy({
      by: ["status"],
      where: { queueId },
      _count: true,
    });

    const completedJobs = await prisma.job.findMany({
      where: { queueId, status: "COMPLETED" },
      select: { createdAt: true, completedAt: true },
    });

    const avgDurationMs =
      completedJobs.length > 0
        ? completedJobs.reduce((sum, j) => {
            if (!j.completedAt) return sum;
            return sum + (j.completedAt.getTime() - j.createdAt.getTime());
          }, 0) / completedJobs.length
        : 0;

    const total = statusCounts.reduce((sum, s) => sum + s._count, 0);
    const completed = statusCounts.find((s) => s.status === "COMPLETED")?._count || 0;
    const failed = statusCounts.find((s) => s.status === "DEAD_LETTERED")?._count || 0;

    res.json({
      queueId,
      totalJobs: total,
      statusBreakdown: statusCounts,
      successRate: total > 0 ? ((completed / total) * 100).toFixed(1) + "%" : "N/A",
      failureRate: total > 0 ? ((failed / total) * 100).toFixed(1) + "%" : "N/A",
      avgDurationMs: Math.round(avgDurationMs),
    });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: "Failed to fetch metrics" });
  }
});

export default router;