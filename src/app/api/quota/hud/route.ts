import { NextResponse } from "next/server";
import { getRequestAuthContext } from "@/lib/auth";
import {
  getPublicQuotaHudSnapshot,
  getQuotaHudSnapshot,
} from "@/lib/providers/quota";

export async function GET(request: Request) {
  const auth = await getRequestAuthContext(request);
  const snapshot = auth.isAdmin
    ? await getQuotaHudSnapshot()
    : getPublicQuotaHudSnapshot();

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
