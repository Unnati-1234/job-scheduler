import { Router } from "express";
import prisma from "../db/prisma";
import { requireAuth, AuthRequest } from "../middleware/auth.middleware";

const router = Router();

router.use(requireAuth);

// CREATE a project under an organization
router.post("/", async (req: AuthRequest, res) => {
  try {
    const { name, orgId } = req.body;
    if (!name || !orgId) {
      return res.status(400).json({ error: "name and orgId are required" });
    }

    // verify user is a member of this org
    const membership = await prisma.orgMember.findFirst({
      where: { orgId, userId: req.userId as string },
    });
    if (!membership) {
      return res.status(403).json({ error: "You are not a member of this organization" });
    }

    const project = await prisma.project.create({
      data: { name, orgId },
    });

    res.status(201).json(project);
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: "Failed to create project" });
  }
});

// LIST projects under an organization
router.get("/", async (req: AuthRequest, res) => {
  try {
    const orgId = req.query.orgId as string;
    if (!orgId) {
      return res.status(400).json({ error: "orgId query param is required" });
    }

    const membership = await prisma.orgMember.findFirst({
      where: { orgId, userId: req.userId as string },
    });
    if (!membership) {
      return res.status(403).json({ error: "You are not a member of this organization" });
    }

    const projects = await prisma.project.findMany({ where: { orgId } });
    res.json(projects);
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: "Failed to fetch projects" });
  }
});

// GET one project (with its queues)
router.get("/:id", async (req: AuthRequest, res) => {
  try {
    const project = await prisma.project.findUnique({
      where: { id: req.params.id as string },
      include: { queues: true, org: true },
    });

    if (!project) {
      return res.status(404).json({ error: "Project not found" });
    }

    const membership = await prisma.orgMember.findFirst({
      where: { orgId: project.orgId, userId: req.userId as string },
    });
    if (!membership) {
      return res.status(403).json({ error: "Access denied" });
    }

    res.json(project);
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: "Failed to fetch project" });
  }
});

export default router;