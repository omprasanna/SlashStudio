import { NextResponse } from "next/server";
import { requireAdminResponse } from "@/lib/auth";
import { runExpiredVideoCleanup } from "@/lib/admin/settings";

export async function POST(request: Request) {
  const auth = await requireAdminResponse(request);
  if (!auth.ok) {
    return auth.response;
  }

  const result = await runExpiredVideoCleanup();
  return NextResponse.json(result, {
    status: 200,
    headers: { "Cache-Control": "no-store" },
  });
}
