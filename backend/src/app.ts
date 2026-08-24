import express from "express";
import cors from "cors";
import dotenv from "dotenv";
import authRoutes from "./routes/auth.routes";
import orgRoutes from "./routes/org.routes";
import projectRoutes from "./routes/project.routes";
import queueRoutes from "./routes/queue.routes";
import jobRoutes from "./routes/job.routes";
import scheduledJobRoutes from "./routes/scheduledJob.routes";

dotenv.config({ quiet: true });

const app = express();
app.use(cors());
app.use(express.json());

app.get("/health", (req, res) => {
  res.json({ status: "ok" });
});

app.use("/auth", authRoutes);
app.use("/organizations", orgRoutes);
app.use("/projects", projectRoutes);
app.use("/queues", queueRoutes);
app.use("/jobs", jobRoutes);
app.use("/scheduled-jobs", scheduledJobRoutes);
const PORT = process.env.PORT || 4000;

app.listen(PORT, () => {
  console.log(`Server running on http://localhost:${PORT}`);
});