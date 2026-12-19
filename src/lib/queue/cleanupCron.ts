import cron, { type ScheduledTask } from "node-cron";
import { runExpiredVideoCleanup } from "@/lib/admin/settings";

type GlobalWithCleanupCron = typeof globalThis & {
  __slashstudioCleanupCronTask?: ScheduledTask;
};

const globalForCron = globalThis as GlobalWithCleanupCron;

/**
 * Starts the singleton hourly node-cron job (`0 * * * *`) that removes expired,
 * unpinned, non-showcase, non-shared videos from disk and marks them `expired`.
 */
export function startHourlyCleanupCron(): ScheduledTask {
  const existing = globalForCron.__slashstudioCleanupCronTask;
  if (existing) {
    const status = existing.getStatus();
    if (status === "destroyed") {
      globalForCron.__slashstudioCleanupCronTask = undefined;
    } else {
      if (status === "stopped") {
        void existing.start();
      }
      return existing;
    }
  }

  const task = cron.schedule(
    "0 * * * *",
    async () => {
      try {
        await runExpiredVideoCleanup();
      } catch (error) {
        console.error("[cleanup] Hourly expired-video cleanup failed:", error);
      }
    },
    {
      name: "slashstudio-video-expiry-cleanup",
      noOverlap: true,
      unref: true,
    }
  );

  globalForCron.__slashstudioCleanupCronTask = task;
  return task;
}

export async function stopHourlyCleanupCron(): Promise<void> {
  const task = globalForCron.__slashstudioCleanupCronTask;
  if (!task) return;
  globalForCron.__slashstudioCleanupCronTask = undefined;
  await task.stop();
  await task.destroy();
}

export function isCleanupCronRunning(): boolean {
  const task = globalForCron.__slashstudioCleanupCronTask;
  if (!task) return false;
  return task.getStatus() !== "stopped" && task.getStatus() !== "destroyed";
}
