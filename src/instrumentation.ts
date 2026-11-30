export async function register() {
  if (process.env.NEXT_RUNTIME !== "nodejs") return;
  const inProcess = process.env.RUN_WORKER_IN_PROCESS ?? (process.env.NODE_ENV === "production" ? "false" : "true");
  if (inProcess === "true") {
    const { startWorker } = await import("@/queue/worker");
    startWorker();
  }
}
