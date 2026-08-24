import { Router } from "express";
import prisma from "../db/prisma";
import { requireAuth, AuthRequest } from "../middleware/auth.middleware";

const router = Router();

// All routes here require login
router.use(requireAuth);

// CREATE an organization (creator becomes OWNER)
router.post("/", async (req: AuthRequest, res) => {
  try {
    const { name } = req.body;
    if (!name) {
      return res.status(400).json({ error: "name is required" });
    }

    const org = await prisma.organization.create({
      data: {
        name,
        members: {
          create: {
            userId: req.userId as string,
            role: "OWNER",
          },
        },
      },
    });

    res.status(201).json(org);
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: "Failed to create organization" });
  }
});

// LIST organizations the logged-in user belongs to
router.get("/", async (req: AuthRequest, res) => {
  try {
    const orgs = await prisma.organization.findMany({
      where: {
        members: {
          some: { userId: req.userId as string },
        },
      },
    });

    res.json(orgs);
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: "Failed to fetch organizations" });
  }
});

// GET one organization by id (must be a member)
router.get("/:id", async (req: AuthRequest, res) => {
  try {
    const org = await prisma.organization.findFirst({
      where: {
        id: req.params.id as string,
        members: { some: { userId: req.userId as string } },
      },
      include: { projects: true },
    });

    if (!org) {
      return res.status(404).json({ error: "Organization not found" });
    }

    res.json(org);
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: "Failed to fetch organization" });
  }
});

export default router;