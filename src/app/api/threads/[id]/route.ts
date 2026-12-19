import { and, asc, eq, inArray } from "drizzle-orm";
import { NextResponse } from "next/server";
import { db, jobs, mediaAssets, messages, threads } from "@/db";
import { getAdminSettings } from "@/lib/admin/settings";
import {
  apiErrorResponse,
  getRequestAuthContext,
  requireAdminResponse,
} from "@/lib/auth";
import {
  abortJobExecution,
  refreshQueuePositions,
} from "@/lib/queue/videoWorker";
import { serializeAdminAsset, serializePublicAsset } from "@/lib/media/access";

export async function GET(
  request: Request,
  context: { params: Promise<{ id: string }> }
) {
  const auth = await getRequestAuthContext(request);
  const { id } = await context.params;

  const thread = db.select().from(threads).where(eq(threads.id, id)).get();
  if (!thread) {
    return apiErrorResponse("NOT_FOUND", "Thread not found.", 404);
  }

  if (!auth.isAdmin) {
    const adminSettings = getAdminSettings();
    if (!adminSettings.showcase_enabled || !thread.isShowcase) {
      return apiErrorResponse(
        "UNAUTHORIZED",
        "This thread is private.",
        403
      );
    }
  }

  const threadMessages = db
    .select()
    .from(messages)
    .where(eq(messages.threadId, id))
    .orderBy(asc(messages.createdAt))
    .all();

  const threadAssets = db
    .select()
    .from(mediaAssets)
    .where(eq(mediaAssets.threadId, id))
    .orderBy(asc(mediaAssets.createdAt))
    .all()
    .filter((asset) =>
      auth.isAdmin
        ? asset.status !== "deleted"
        : asset.status === "active" && asset.isShowcase
    );

  const threadJobs = auth.isAdmin
    ? db
        .select()
        .from(jobs)
        .where(eq(jobs.threadId, id))
        .orderBy(asc(jobs.createdAt))
        .all()
    : [];

  return NextResponse.json(
    {
      thread,
      messages: threadMessages,
      mediaAssets: auth.isAdmin
        ? threadAssets.map(serializeAdminAsset)
        : threadAssets.map(serializePublicAsset),
      jobs: threadJobs,
    },
    { status: 200, headers: { "Cache-Control": "no-store" } }
  );
}

export async function PATCH(
  request: Request,
  context: { params: Promise<{ id: string }> }
) {
  const auth = await requireAdminResponse(request);
  if (!auth.ok) {
    return auth.response;
  }

  const { id } = await context.params;
  const existing = db.select().from(threads).where(eq(threads.id, id)).get();
  if (!existing) {
    return apiErrorResponse("NOT_FOUND", "Thread not found.", 404);
  }

  let rawBody: unknown;
  try {
    rawBody = await request.json();
  } catch {
    return apiErrorResponse("VALIDATION_ERROR", "Invalid JSON request body.", 400);
  }

  if (!rawBody || typeof rawBody !== "object" || Array.isArray(rawBody)) {
    return apiErrorResponse("VALIDATION_ERROR", "Expected a JSON object.", 400);
  }

  const body = rawBody as { title?: unknown; isShowcase?: unknown };

  const updates: { title?: string; isShowcase?: boolean; updatedAt: number } = {
    updatedAt: Date.now(),
  };
  let hasChanges = false;

  if ("title" in body) {
    if (typeof body.title !== "string" || !body.title.trim()) {
      return apiErrorResponse(
        "VALIDATION_ERROR",
        "title must be a non-empty string.",
        400
      );
    }
    updates.title = body.title.trim().slice(0, 120);
    hasChanges = true;
  }

  if ("isShowcase" in body) {
    if (typeof body.isShowcase !== "boolean") {
      return apiErrorResponse(
        "VALIDATION_ERROR",
        "isShowcase must be a boolean.",
        400
      );
    }
    updates.isShowcase = body.isShowcase;
    hasChanges = true;
  }

  if (!hasChanges) {
    return apiErrorResponse(
      "VALIDATION_ERROR",
      "Provide title or isShowcase to update.",
      400
    );
  }

  db.update(threads).set(updates).where(eq(threads.id, id)).run();
  const updated = db.select().from(threads).where(eq(threads.id, id)).get();

  return NextResponse.json(
    { thread: updated },
    { status: 200, headers: { "Cache-Control": "no-store" } }
  );
}

export async function DELETE(
  request: Request,
  context: { params: Promise<{ id: string }> }
) {
  const auth = await requireAdminResponse(request);
  if (!auth.ok) {
    return auth.response;
  }

  const { id } = await context.params;
  const existing = db.select().from(threads).where(eq(threads.id, id)).get();
  if (!existing) {
    return apiErrorResponse("NOT_FOUND", "Thread not found.", 404);
  }

  const activeThreadJobs = db
    .select({ id: jobs.id })
    .from(jobs)
    .where(
      and(
        eq(jobs.threadId, id),
        inArray(jobs.status, ["queued", "processing"])
      )
    )
    .all();

  db.delete(threads).where(eq(threads.id, id)).run();

  for (const job of activeThreadJobs) {
    abortJobExecution(job.id);
  }
  if (activeThreadJobs.length > 0) {
    refreshQueuePositions();
  }

  return NextResponse.json(
    { deleted: true },
    { status: 200, headers: { "Cache-Control": "no-store" } }
  );
}
