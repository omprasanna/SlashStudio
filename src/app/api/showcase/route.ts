import { NextResponse } from "next/server";
import { apiErrorResponse } from "@/lib/auth";
import { getShowcaseData } from "@/lib/showcase/service";

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  const { searchParams } = new URL(request.url);
  const requestedThreadId = searchParams.get("threadId")?.trim() || null;
  const includeMessages =
    Boolean(requestedThreadId) ||
    searchParams.get("includeMessages") === "1" ||
    searchParams.get("includeMessages") === "true";

  const data = await getShowcaseData({
    threadId: requestedThreadId,
    includeMessages,
  });

  if (requestedThreadId) {
    const threadAllowed =
      data.showcaseEnabled &&
      data.threads.some((t) => t.id === requestedThreadId);
    if (!threadAllowed) {
      return apiErrorResponse(
        "UNAUTHORIZED",
        "This thread is private or showcase is disabled.",
        403
      );
    }
  }

  return NextResponse.json(
    {
      showcaseEnabled: data.showcaseEnabled,
      threads: data.threads,
      mediaAssets: data.mediaAssets,
      ...(includeMessages
        ? {
            activeThreadId: data.activeThreadId,
            messages: data.messages,
          }
        : {}),
    },
    { status: 200, headers: { "Cache-Control": "no-store" } }
  );
}
