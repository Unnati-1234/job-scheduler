import { Router } from "express";
import prisma from "../db/prisma";
import { requireAuth, AuthRequest } from "../middleware/auth.middleware";

const router = Router();

router.use(requireAuth);

// CREATE a job (immediate or delayed)
router.post("/", async (req: AuthRequest, res) => {
  try {
    const { queueId, type, payload, priority, delaySeconds, maxAttempts } = req.body;

    if (!queueId || !type || !payload) {
      return res.status(400).json({ error: "queueId, type, and payload are required" });
    }

    let scheduledAt = new Date();
    if (type === "DELAYED" && delaySeconds) {
      scheduledAt = new Date(Date.now() + delaySeconds * 1000);
    }

    const job = await prisma.job.create({
      data: {
        queueId,
        type,
        payload,
        priority: priority ?? 0,
        maxAttempts: maxAttempts ?? 5,
        scheduledAt,
        status: "QUEUED",
      },
    });

    res.status(201).json(job);
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: "Failed to create job" });
  }
});

// LIST jobs in a queue (with optional status filter + pagination)
router.get("/", async (req: AuthRequest, res) => {
  try {
    const queueId = req.query.queueId as string;
    const status = req.query.status as string | undefined;
    const page = parseInt((req.query.page as string) || "1");
    const pageSize = parseInt((req.query.pageSize as string) || "20");

    if (!queueId) {
      return res.status(400).json({ error: "queueId query param is required" });
    }

    const jobs = await prisma.job.findMany({
      where: {
        queueId,
        ...(status && { status: status as any }),
      },
      orderBy: { createdAt: "desc" },
      skip: (page - 1) * pageSize,
      take: pageSize,
    });

    res.json(jobs);
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: "Failed to fetch jobs" });
  }
});

// GET one job with its execution history
router.get("/:id", async (req: AuthRequest, res) => {
  try {
    const job = await prisma.job.findUnique({
      where: { id: req.params.id as string },
      include: { executions: true, logs: true },
    });

    if (!job) {
      return res.status(404).json({ error: "Job not found" });
    }

    res.json(job);
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: "Failed to fetch job" });
  }
});

export default router;