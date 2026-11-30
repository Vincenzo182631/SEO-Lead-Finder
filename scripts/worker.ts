import { startWorker } from "@/queue/worker";

startWorker();
process.on("SIGINT", () => process.exit(0));
process.on("SIGTERM", () => process.exit(0));
