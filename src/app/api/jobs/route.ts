import { asc, desc, inArray } from "drizzle-orm";
import { NextResponse } from "next/server";
import { db, jobs } from "@/db";
import { requireAdminResponse } from "@/lib/auth";

const jobListColumns = {
  id: jobs.id,
  threadId: jobs.threadId,
  messageId: jobs.messageId,
  mediaAssetId: jobs.mediaAssetId,
  sourceAssetId: jobs.sourceAssetId,
  jobType: jobs.jobType,
  status: jobs.status,
  providerUsed: jobs.providerUsed,
  modelUsed: jobs.modelUsed,
  queuePosition: jobs.queuePosition,
  progressMessage: jobs.progressMessage,
  errorMessage: jobs.errorMessage,
  startedAt: jobs.startedAt,
  completedAt: jobs.completedAt,
  createdAt: jobs.createdAt,
  updatedAt: jobs.updatedAt,
};

export async function GET(request: Request) {
  const auth = await requireAdminResponse(request);
  if (!auth.ok) {
    return auth.response;
  }

  const activeJobs = db
    .select(jobListColumns)
    .from(jobs)
    .where(inArray(jobs.status, ["queued", "processing"]))
    .orderBy(asc(jobs.createdAt), asc(jobs.id))
    .all();

  const recentJobs = db
    .select(jobListColumns)
    .from(jobs)
    .where(inArray(jobs.status, ["ready", "failed", "cancelled"]))
    .orderBy(desc(jobs.updatedAt), desc(jobs.createdAt))
    .limit(20)
    .all();

  return NextResponse.json(
    {
      activeJobs,
      recentJobs,
      active: activeJobs,
      recent: recentJobs,
      jobs: [...activeJobs, ...recentJobs],
    },
    { status: 200, headers: { "Cache-Control": "no-store" } }
  );
}
