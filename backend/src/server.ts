import { createApp } from "./app.js";
import { getEnv } from "./config/env.js";
import prisma from "./config/prisma.js";

const env = getEnv();
const server = createApp().listen(env.PORT, () => console.info(`MemorySaathi API listening on port ${env.PORT}`));

async function shutdown(signal: NodeJS.Signals): Promise<void> {
  console.info(`Received ${signal}; shutting down.`);
  server.close(async () => { await prisma.$disconnect(); process.exit(0); });
}
process.once("SIGINT", () => void shutdown("SIGINT"));
process.once("SIGTERM", () => void shutdown("SIGTERM"));
