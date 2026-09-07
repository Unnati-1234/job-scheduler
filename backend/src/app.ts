import express from "express";
import cors from "cors";

import authRoutes from "./routes/auth.routes";
import orgRoutes from "./routes/org.routes";
import projectRoutes from "./routes/project.routes";
import queueRoutes from "./routes/queue.routes";
import jobRoutes from "./routes/job.routes";
import scheduledJobRoutes from "./routes/scheduledJob.routes";
import retryPolicyRoutes from "./routes/retryPolicy.routes";
import jobDependencyRoutes from "./routes/jobDependency.routes";

const app = express();

app.use(cors({ origin: true, credentials: true }));
app.use(express.json());

app.get("/", (_req, res) => {
  res.json({ message: "Job Scheduler API is running" });
});

app.use("/auth", authRoutes);
app.use("/organizations", orgRoutes);
app.use("/projects", projectRoutes);
app.use("/queues", queueRoutes);
app.use("/jobs", jobRoutes);
app.use("/scheduled-jobs", scheduledJobRoutes);
app.use("/retry-policies", retryPolicyRoutes);
app.use("/job-dependencies", jobDependencyRoutes);

app.use((_req, res) => {
  res.status(404).json({ error: "Route not found" });
});

export default app;