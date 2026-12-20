import { NextResponse } from "next/server";
import { apiErrorResponse, requireAdminResponse } from "@/lib/auth";
import { createOrGetShareLink } from "@/lib/share/service";

export async function POST(request: Request) {
  const auth = await requireAdminResponse(request);
  if (!auth.ok) {
    return auth.response;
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

  const body = rawBody as { mediaAssetId?: unknown; showPrompt?: unknown };
  const mediaAssetId =
    typeof body.mediaAssetId === "string" ? body.mediaAssetId.trim() : "";
  if (!mediaAssetId) {
    return apiErrorResponse(
      "VALIDATION_ERROR",
      "mediaAssetId is required.",
      400
    );
  }

  if (body.showPrompt !== undefined && typeof body.showPrompt !== "boolean") {
    return apiErrorResponse(
      "VALIDATION_ERROR",
      "showPrompt must be a boolean.",
      400
    );
  }
  const showPrompt = body.showPrompt === undefined ? true : body.showPrompt;

  const result = await createOrGetShareLink({ mediaAssetId, showPrompt });
  if (!result.ok) {
    if (result.reason === "not_found") {
      return apiErrorResponse("NOT_FOUND", "Media not found.", 404);
    }
    return apiErrorResponse(
      "VALIDATION_ERROR",
      "Media asset is no longer active.",
      400
    );
  }

  return NextResponse.json(
    {
      slug: result.slug,
      url: result.url,
      autoPinned: result.autoPinned,
    },
    {
      status: result.created ? 201 : 200,
      headers: { "Cache-Control": "no-store" },
    }
  );
}
