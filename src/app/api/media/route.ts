import { NextResponse } from "next/server";
import { getRequestAuthContext } from "@/lib/auth";
import {
  DEFAULT_GALLERY_PAGE_SIZE,
  normalizeGalleryScopeFilter,
  normalizeGallerySort,
  normalizeGalleryType,
  queryGalleryMedia,
} from "@/lib/media/gallery";

function parseBooleanFlag(value: string | null): boolean {
  return value === "true" || value === "1";
}

export async function GET(request: Request) {
  const auth = await getRequestAuthContext(request);
  const { searchParams } = new URL(request.url);

  const type = normalizeGalleryType(searchParams.get("type"));
  const filter = normalizeGalleryScopeFilter(searchParams.get("filter"));
  const pinned = parseBooleanFlag(searchParams.get("pinned"));
  const expiringSoon = parseBooleanFlag(searchParams.get("expiringSoon"));
  const sort = normalizeGallerySort(searchParams.get("sort"));
  const threadId = searchParams.get("threadId");
  const q = searchParams.get("q") ?? "";

  const parsedPage = Number.parseInt(searchParams.get("page") ?? "1", 10);
  const page = Number.isSafeInteger(parsedPage) && parsedPage > 0 ? parsedPage : 1;

  const rawPageSize = searchParams.get("pageSize");
  const parsedPageSize = rawPageSize
    ? Number.parseInt(rawPageSize, 10)
    : DEFAULT_GALLERY_PAGE_SIZE;
  const pageSize =
    Number.isSafeInteger(parsedPageSize) && parsedPageSize > 0
      ? parsedPageSize
      : DEFAULT_GALLERY_PAGE_SIZE;

  const result = await queryGalleryMedia({
    isAdmin: auth.isAdmin,
    type,
    filter,
    pinned,
    expiringSoon,
    threadId,
    q,
    sort,
    page,
    pageSize,
  });

  return NextResponse.json(result, {
    status: 200,
    headers: { "Cache-Control": "no-store" },
  });
}
