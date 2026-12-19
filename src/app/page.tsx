import { and, asc, desc, eq, inArray, ne } from "drizzle-orm";
import { db, jobs, mediaAssets, messages, threads } from "@/db";
import { getRequestAuthContext } from "@/lib/auth";
import { parseJobPayload } from "@/lib/jobs/types";
import { serializeAdminAsset } from "@/lib/media/access";
import {
  getPublicQuotaHudSnapshot,
  getQuotaHudSnapshot,
} from "@/lib/providers/quota";
import { getShowcaseData } from "@/lib/showcase/service";
import { WorkspaceShell } from "@/components/workspace/workspace-shell";
import type {
  QuotaHudResponse,
  WorkspaceJob,
  WorkspaceMediaAsset,
  WorkspaceMessage,
  WorkspaceThread,
} from "@/components/workspace/types";

export const dynamic = "force-dynamic";

interface HomePageProps {
  searchParams: Promise<{ thread?: string | string[] }>;
}

function serializeWorkspaceJob(row: typeof jobs.$inferSelect): WorkspaceJob {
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

function getWorkspaceServerData(
  isAdmin: boolean,
  requestedThreadId: string | null
) {
  const initialNowMs = new Date().getTime();
  let initialThreads: WorkspaceThread[] = [];
  let initialActiveThreadId: string | null = null;
  let initialMessages: WorkspaceMessage[] = [];
  let initialActiveJobs: WorkspaceJob[] = [];
  let initialRecentJobs: WorkspaceJob[] = [];
  let initialAllMedia: WorkspaceMediaAsset[] = [];

  if (isAdmin) {
    initialThreads = db
      .select()
      .from(threads)
      .orderBy(desc(threads.updatedAt))
      .all();

    const activeJobRows = db
      .select()
      .from(jobs)
      .where(inArray(jobs.status, ["queued", "processing"]))
      .orderBy(asc(jobs.createdAt), asc(jobs.id))
      .all();
    initialActiveJobs = activeJobRows.map(serializeWorkspaceJob);

    const recentJobRows = db
      .select()
      .from(jobs)
      .where(inArray(jobs.status, ["ready", "failed", "cancelled"]))
      .orderBy(desc(jobs.updatedAt), desc(jobs.createdAt))
      .limit(20)
      .all();
    initialRecentJobs = recentJobRows.map(serializeWorkspaceJob);

    const mediaRows = db
      .select()
      .from(mediaAssets)
      .where(
        and(
          ne(mediaAssets.status, "deleted"),
          inArray(mediaAssets.type, ["image", "video"])
        )
      )
      .orderBy(desc(mediaAssets.createdAt))
      .limit(24)
      .all();
    initialAllMedia = mediaRows.map(serializeAdminAsset);

    if (
      requestedThreadId &&
      initialThreads.some((t) => t.id === requestedThreadId)
    ) {
      initialActiveThreadId = requestedThreadId;
      const threadMsgs = db
        .select()
        .from(messages)
        .where(eq(messages.threadId, requestedThreadId))
        .orderBy(asc(messages.createdAt))
        .all();

      const threadAssets = db
        .select()
        .from(mediaAssets)
        .where(
          and(
            eq(mediaAssets.threadId, requestedThreadId),
            ne(mediaAssets.status, "deleted")
          )
        )
        .all();

      const threadJobRows = db
        .select()
        .from(jobs)
        .where(eq(jobs.threadId, requestedThreadId))
        .orderBy(asc(jobs.createdAt), asc(jobs.id))
        .all();

      const assetsByMessageId = new Map<string, WorkspaceMediaAsset[]>();
      for (const asset of threadAssets) {
        if (!asset.messageId) continue;
        const list = assetsByMessageId.get(asset.messageId) ?? [];
        list.push(serializeAdminAsset(asset));
        assetsByMessageId.set(asset.messageId, list);
      }

      const jobByMessageId = new Map<string, WorkspaceJob>();
      for (const row of threadJobRows) {
        if (!row.messageId) continue;
        jobByMessageId.set(row.messageId, serializeWorkspaceJob(row));
      }

      initialMessages = threadMsgs.map((msg) => ({
        ...msg,
        mediaAssets: assetsByMessageId.get(msg.id) ?? [],
        job: jobByMessageId.get(msg.id) ?? null,
      }));
    }
  }

  return {
    initialNowMs,
    initialThreads,
    initialActiveThreadId,
    initialMessages,
    initialActiveJobs,
    initialRecentJobs,
    initialAllMedia,
  };
}

export default async function HomePage({ searchParams }: HomePageProps) {
  const auth = await getRequestAuthContext();
  const resolvedSearchParams = await searchParams;
  const requestedThreadId =
    typeof resolvedSearchParams.thread === "string"
      ? resolvedSearchParams.thread.trim()
      : null;

  const hudSnapshot = auth.isAdmin
    ? getQuotaHudSnapshot()
    : getPublicQuotaHudSnapshot();
  const initialHud: QuotaHudResponse = {
    mode: auth.isAdmin ? "admin" : auth.mode,
    ...hudSnapshot,
  };

  const data = getWorkspaceServerData(auth.isAdmin, requestedThreadId);
  const showcaseData = getShowcaseData({
    threadId: requestedThreadId,
    includeMessages: true,
  });

  return (
    <WorkspaceShell
      initialIsAdmin={auth.isAdmin}
      initialThreads={data.initialThreads}
      initialActiveThreadId={data.initialActiveThreadId}
      initialMessages={data.initialMessages}
      initialActiveJobs={data.initialActiveJobs}
      initialRecentJobs={data.initialRecentJobs}
      initialAllMedia={data.initialAllMedia}
      initialShowcaseEnabled={showcaseData.showcaseEnabled}
      initialShowcaseThreads={showcaseData.threads}
      initialShowcaseActiveThreadId={showcaseData.activeThreadId}
      initialShowcaseMessages={showcaseData.messages}
      initialShowcaseMedia={showcaseData.mediaAssets}
      initialHud={initialHud}
      initialNowMs={data.initialNowMs}
    />
  );
}
