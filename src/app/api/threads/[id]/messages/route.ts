import { asc, eq } from "drizzle-orm";
import { NextResponse } from "next/server";
import { firstRow, getDb, jobs, mediaAssets, messages, threads } from "@/db";
import { getAdminSettings } from "@/lib/admin/settings";
import { apiErrorResponse, getRequestAuthContext } from "@/lib/auth";
import { serializeAdminAsset, serializePublicAsset } from "@/lib/media/access";
import { getShareSlugMap } from "@/lib/showcase/service";

export async function GET(
  request: Request,
  context: { params: Promise<{ id: string }> }
) {
  const auth = await getRequestAuthContext(request);
  const { id } = await context.params;
  const db = getDb();

  const thread = firstRow(
    await db.select().from(threads).where(eq(threads.id, id)).limit(1)
  );
  if (!thread) {
    return apiErrorResponse("NOT_FOUND", "Thread not found.", 404);
  }

  if (!auth.isAdmin) {
    const adminSettings = await getAdminSettings();
    if (!adminSettings.showcase_enabled || !thread.isShowcase) {
      return apiErrorResponse(
        "UNAUTHORIZED",
        "This thread is private.",
        403
      );
    }
  }

  const [threadMessages, rawAssets, threadJobs] = await Promise.all([
    db
      .select()
      .from(messages)
      .where(eq(messages.threadId, id))
      .orderBy(asc(messages.createdAt)),
    db.select().from(mediaAssets).where(eq(mediaAssets.threadId, id)),
    auth.isAdmin
      ? db
          .select()
          .from(jobs)
          .where(eq(jobs.threadId, id))
          .orderBy(asc(jobs.createdAt), asc(jobs.id))
      : Promise.resolve([]),
  ]);

  const assets = rawAssets.filter((asset) =>
    auth.isAdmin
      ? asset.status !== "deleted"
      : asset.status === "active" &&
        asset.isShowcase &&
        asset.type !== "upload"
  );

  const shareSlugByAssetId = await getShareSlugMap(assets.map((a) => a.id));

  const assetsByMessageId = new Map<string, typeof assets>();
  for (const asset of assets) {
    if (!asset.messageId) continue;
    const list = assetsByMessageId.get(asset.messageId) ?? [];
    list.push(asset);
    assetsByMessageId.set(asset.messageId, list);
  }

  const jobByMessageId = new Map(
    threadJobs.filter((j) => j.messageId).map((j) => [j.messageId!, j])
  );

  const enriched = threadMessages.map((msg) => {
    const messageAssets = assetsByMessageId.get(msg.id) ?? [];
    return {
      ...msg,
      mediaAssets: auth.isAdmin
        ? messageAssets.map((asset) =>
            serializeAdminAsset(asset, {
              shareSlug: shareSlugByAssetId.get(asset.id) ?? null,
            })
          )
        : messageAssets.map((asset) =>
            serializePublicAsset(asset, {
              shareSlug: shareSlugByAssetId.get(asset.id) ?? null,
              publicThreadId: thread.id,
              publicMessageId: asset.messageId,
            })
          ),
      job: jobByMessageId.get(msg.id) ?? null,
    };
  });

  return NextResponse.json(
    { messages: enriched },
    { status: 200, headers: { "Cache-Control": "no-store" } }
  );
}
