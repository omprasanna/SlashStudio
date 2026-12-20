import { and, asc, desc, eq, inArray, ne } from "drizzle-orm";
import { firstRow, getDb, jobs, mediaAssets, messages, threads } from "@/db";
import { getRequestAuthContext } from "@/lib/auth";
import { parseJobPayload } from "@/lib/jobs/types";
import { serializeAdminAsset, serializePublicAsset } from "@/lib/media/access";
import {
  getPublicQuotaHudSnapshot,
  getQuotaHudSnapshot,
} from "@/lib/providers/quota";
import { getShareSlugMap, getShowcaseData } from "@/lib/showcase/service";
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
  searchParams: Promise<{
    thread?: string | string[];
    animate?: string | string[];
    draft?: string | string[];
  }>;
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

async function getWorkspaceServerData(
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
    const db = getDb();
    const [threadRows, activeJobRows, recentJobRows, mediaRows] =
      await Promise.all([
        db.select().from(threads).orderBy(desc(threads.updatedAt)),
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
        db
          .select()
          .from(mediaAssets)
          .where(
            and(
              ne(mediaAssets.status, "deleted"),
              inArray(mediaAssets.type, ["image", "video"])
            )
          )
          .orderBy(desc(mediaAssets.createdAt))
          .limit(24),
      ]);

    initialThreads = threadRows;
    initialActiveJobs = activeJobRows.map(serializeWorkspaceJob);
    initialRecentJobs = recentJobRows.map(serializeWorkspaceJob);

    const mediaShareSlugs = await getShareSlugMap(
      mediaRows.map((row) => row.id)
    );
    initialAllMedia = mediaRows.map((row) =>
      serializeAdminAsset(row, {
        shareSlug: mediaShareSlugs.get(row.id) ?? null,
      })
    );

    if (
      requestedThreadId &&
      initialThreads.some((t) => t.id === requestedThreadId)
    ) {
      initialActiveThreadId = requestedThreadId;
      const [threadMsgs, threadAssets, threadJobRows] = await Promise.all([
        db
          .select()
          .from(messages)
          .where(eq(messages.threadId, requestedThreadId))
          .orderBy(asc(messages.createdAt)),
        db
          .select()
          .from(mediaAssets)
          .where(
            and(
              eq(mediaAssets.threadId, requestedThreadId),
              ne(mediaAssets.status, "deleted")
            )
          ),
        db
          .select()
          .from(jobs)
          .where(eq(jobs.threadId, requestedThreadId))
          .orderBy(asc(jobs.createdAt), asc(jobs.id)),
      ]);

      const threadShareSlugs = await getShareSlugMap(
        threadAssets.map((asset) => asset.id)
      );
      const assetsByMessageId = new Map<string, WorkspaceMediaAsset[]>();
      for (const asset of threadAssets) {
        if (!asset.messageId) continue;
        const list = assetsByMessageId.get(asset.messageId) ?? [];
        list.push(
          serializeAdminAsset(asset, {
            shareSlug: threadShareSlugs.get(asset.id) ?? null,
          })
        );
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
  const [auth, resolvedSearchParams] = await Promise.all([
    getRequestAuthContext(),
    searchParams,
  ]);
  const requestedThreadId =
    typeof resolvedSearchParams.thread === "string"
      ? resolvedSearchParams.thread.trim()
      : null;
  const requestedAnimateId =
    typeof resolvedSearchParams.animate === "string"
      ? resolvedSearchParams.animate.trim()
      : null;
  const rawDraft =
    typeof resolvedSearchParams.draft === "string"
      ? resolvedSearchParams.draft.trim()
      : "";
  const initialDraft = rawDraft ? rawDraft.slice(0, 4000) : null;

  const [hudSnapshot, data, showcaseData] = await Promise.all([
    auth.isAdmin
      ? getQuotaHudSnapshot()
      : Promise.resolve(getPublicQuotaHudSnapshot()),
    getWorkspaceServerData(auth.isAdmin, requestedThreadId),
    getShowcaseData({
      threadId: requestedThreadId,
      includeMessages: true,
    }),
  ]);
  const initialHud: QuotaHudResponse = {
    mode: auth.isAdmin ? "admin" : auth.mode,
    ...hudSnapshot,
  };

  let initialAnimateAsset: WorkspaceMediaAsset | null = null;
  if (requestedAnimateId) {
    const db = getDb();
    const animateRow = firstRow(
      await db
        .select()
        .from(mediaAssets)
        .where(
          and(
            eq(mediaAssets.id, requestedAnimateId),
            eq(mediaAssets.status, "active"),
            inArray(
              mediaAssets.type,
              auth.isAdmin ? ["image", "upload"] : ["image"]
            )
          )
        )
        .limit(1)
    );

    if (animateRow) {
      if (auth.isAdmin) {
        const shareSlug =
          (await getShareSlugMap([animateRow.id])).get(animateRow.id) ?? null;
        initialAnimateAsset = serializeAdminAsset(animateRow, { shareSlug });
      } else if (
        showcaseData.showcaseEnabled &&
        animateRow.isShowcase &&
        animateRow.type === "image"
      ) {
        const shareSlug =
          (await getShareSlugMap([animateRow.id])).get(animateRow.id) ?? null;
        initialAnimateAsset = serializePublicAsset(animateRow, { shareSlug });
      }
    }
  }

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
      initialAnimateAsset={initialAnimateAsset}
      initialDraft={initialDraft}
    />
  );
}
