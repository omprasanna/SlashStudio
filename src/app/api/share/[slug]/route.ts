import { NextResponse } from "next/server";
import { apiErrorResponse } from "@/lib/auth";
import { getPublicShareBySlug } from "@/lib/share/service";

export const dynamic = "force-dynamic";

export async function GET(
  _request: Request,
  context: { params: Promise<{ slug: string }> }
) {
  const { slug } = await context.params;
  const share = await getPublicShareBySlug(slug, { incrementView: true });
  if (!share) {
    return apiErrorResponse("NOT_FOUND", "Share link not found.", 404);
  }

  return NextResponse.json(share, {
    status: 200,
    headers: { "Cache-Control": "no-store" },
  });
}
