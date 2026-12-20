import { NextResponse } from "next/server";
import { apiErrorResponse, requireAdminResponse } from "@/lib/auth";
import {
  getAdminSettings,
  getShowcaseThreads,
  getStorageStats,
  isValidRetentionHours,
  updateAdminSettings,
  type AdminSettings,
} from "@/lib/admin/settings";

export async function GET(request: Request) {
  const auth = await requireAdminResponse(request);
  if (!auth.ok) {
    return auth.response;
  }

  const [settings, storage, showcaseItems] = await Promise.all([
    getAdminSettings(),
    getStorageStats(),
    getShowcaseThreads(),
  ]);

  return NextResponse.json(
    {
      settings,
      storage,
      showcaseItems,
    },
    { status: 200, headers: { "Cache-Control": "no-store" } }
  );
}

export async function PATCH(request: Request) {
  const auth = await requireAdminResponse(request);
  if (!auth.ok) {
    return auth.response;
  }

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return apiErrorResponse("VALIDATION_ERROR", "Invalid JSON request body.", 400);
  }

  if (!body || typeof body !== "object" || Array.isArray(body)) {
    return apiErrorResponse("VALIDATION_ERROR", "Expected a JSON object.", 400);
  }

  const input = body as Record<string, unknown>;
  const patch: Partial<AdminSettings> = {};
  let hasUpdate = false;

  if ("video_retention_hours" in input) {
    if (!isValidRetentionHours(input.video_retention_hours)) {
      return apiErrorResponse(
        "VALIDATION_ERROR",
        "video_retention_hours must be 12, 24, 48, 72, or null.",
        400
      );
    }
    patch.video_retention_hours = input.video_retention_hours;
    hasUpdate = true;
  }

  if ("auto_pin_shared_links" in input) {
    if (typeof input.auto_pin_shared_links !== "boolean") {
      return apiErrorResponse(
        "VALIDATION_ERROR",
        "auto_pin_shared_links must be a boolean.",
        400
      );
    }
    patch.auto_pin_shared_links = input.auto_pin_shared_links;
    hasUpdate = true;
  }

  if ("showcase_enabled" in input) {
    if (typeof input.showcase_enabled !== "boolean") {
      return apiErrorResponse(
        "VALIDATION_ERROR",
        "showcase_enabled must be a boolean.",
        400
      );
    }
    patch.showcase_enabled = input.showcase_enabled;
    hasUpdate = true;
  }

  if (!hasUpdate) {
    return apiErrorResponse(
      "VALIDATION_ERROR",
      "Provide at least one valid setting field to update.",
      400
    );
  }

  const settings = await updateAdminSettings(patch);
  return NextResponse.json(
    { settings },
    { status: 200, headers: { "Cache-Control": "no-store" } }
  );
}
