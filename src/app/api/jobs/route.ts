import { asc, desc, inArray } from "drizzle-orm";
import { NextResponse } from "next/server";
import { getDb, jobs } from "@/db";
import { requireAdminResponse } from "@/lib/auth";
import { parseJobPayload } from "@/lib/jobs/types";

function serializeJobListRow(row: typeof jobs.$inferSelect) {
  const payload = parseJobPayload(row.payloadJson);
  return {
    id: row.id,
    threadId: row.threadId,
    messageId: row.messageId,
    mediaAssetId: row.mediaAssetId,
    sourceAssetId: row.sourceAssetId,
    jobType: row.jobType,
    status: row.status,
    providerUsed: row.providerUsed,
    modelUsed: row.modelUsed,
    queuePosition: row.queuePosition,
    progressMessage: row.progressMessage,
    errorMessage: row.errorMessage,
    startedAt: row.startedAt,
    completedAt: row.completedAt,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
    promptLabel: payload?.prompt ?? null,
  };
}

export async function GET(request: Request) {
  const auth = await requireAdminResponse(request);
  if (!auth.ok) {
    return auth.response;
  }

  const db = getDb();
  const [activeRows, recentRows] = await Promise.all([
    db
      .select()
      .from(jobs)
      .where(inArray(jobs.status, ["queued", "processing"]))
      .orderBy(asc(jobs.createdAt), asc(jobs.id)),
    db
      .select()
      .from(jobs)
      .where(inArray(jobs.status, ["ready", "failed", "cancelled"]))
      .orderBy(desc(jobs.updatedAt), desc(jobs.createdAt))
      .limit(20),
  ]);

  const activeJobs = activeRows.map(serializeJobListRow);
  const recentJobs = recentRows.map(serializeJobListRow);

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
