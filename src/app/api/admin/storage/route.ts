import { NextResponse } from "next/server";
import { requireAdminResponse } from "@/lib/auth";
import { getStorageStats } from "@/lib/admin/settings";

export async function GET(request: Request) {
  const auth = await requireAdminResponse(request);
  if (!auth.ok) {
    return auth.response;
  }

  const storage = await getStorageStats();
  return NextResponse.json(storage, {
    status: 200,
    headers: { "Cache-Control": "no-store" },
  });
}
