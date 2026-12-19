import { NextResponse } from "next/server";
import { getRequestAuthContext } from "@/lib/auth";
import { getQuotaHudSnapshot } from "@/lib/providers/quota";

export async function GET(request: Request) {
  const auth = await getRequestAuthContext(request);
  const snapshot = getQuotaHudSnapshot();

  return NextResponse.json(
    {
      mode: auth.isAdmin ? "admin" : auth.mode,
      ...snapshot,
    },
    {
      status: 200,
      headers: { "Cache-Control": "no-store" },
    }
  );
}
