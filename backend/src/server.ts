import app from "./app";
import { env } from "./config/env";

const server = app.listen(env.port, () => {
  console.log(
    `Job Scheduler API running on http://localhost:${env.port}`
  );
});

const shutdown = (signal: string) => {
  console.log(`${signal} received. Shutting down server...`);

  server.close(() => {
    console.log("HTTP server closed.");
    process.exit(0);
  });
};

process.on("SIGTERM", () => shutdown("SIGTERM"));
process.on("SIGINT", () => shutdown("SIGINT"));