import { Router } from "express";
import prisma from "../db/prisma";
import { requireAuth, AuthRequest } from "../middleware/auth.middleware";

const router = Router();
router.use(requireAuth);

// CREATE a recurring job definition
router.post("/", async (req: AuthRequest, res) => {
  try {
    const { queueId, name, cronExpression, payloadTemplate } = req.body;
    if (!queueId || !name || !cronExpression || !payloadTemplate) {
      return res.status(400).json({ error: "queueId, name, cronExpression, payloadTemplate are required" });
    }

    const scheduledJob = await prisma.scheduledJob.create({
      data: {
        queueId,
        name,
        cronExpression,
        payloadTemplate,
        nextRunAt: new Date(), // will be recalculated properly by the tick below
      },
    });

    res.status(201).json(scheduledJob);
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: "Failed to create scheduled job" });
  }
});

// LIST scheduled jobs in a queue
router.get("/", async (req: AuthRequest, res) => {
  try {
    const queueId = req.query.queueId as string;
    const jobs = await prisma.scheduledJob.findMany({ where: { queueId } });
    res.json(jobs);
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: "Failed to fetch scheduled jobs" });
  }
});

export default router;
