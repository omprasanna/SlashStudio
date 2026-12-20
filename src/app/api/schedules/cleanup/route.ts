import { handleSchedule } from "@vercel/schedules";
import {
  recoverStaleProcessingJobs,
  runExpiredVideoCleanup,
} from "@/lib/admin/settings";

export const maxDuration = 300;

export const POST = handleSchedule(async (metadata) => {
  const [recovered, cleanup] = await Promise.all([
    recoverStaleProcessingJobs(),
    runExpiredVideoCleanup(),
  ]);
  console.log(
    `[schedule:${metadata.name}] execution=${metadata.executionId} recoveredJobs=${recovered.recoveredCount} deletedVideos=${cleanup.deletedCount} freedBytes=${cleanup.freedBytes}`
  );
});
