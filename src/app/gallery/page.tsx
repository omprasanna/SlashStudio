import type { Metadata } from "next";
import { getAdminSettings, getStorageStats } from "@/lib/admin/settings";
import { getRequestAuthContext } from "@/lib/auth";
import {
  DEFAULT_GALLERY_PAGE_SIZE,
  queryGalleryMedia,
} from "@/lib/media/gallery";
import { GalleryShell } from "@/components/gallery/gallery-shell";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "Media Library — SlashStudio",
  description:
    "Browse, filter, pin, share, and animate generated images and videos.",
};

async function getGalleryServerData(isAdmin: boolean) {
  const initialNowMs = new Date().getTime();
  const initialData = queryGalleryMedia({
    isAdmin,
    type: "all",
    filter: "all",
    sort: "newest",
    page: 1,
    pageSize: DEFAULT_GALLERY_PAGE_SIZE,
  });

  if (!isAdmin) {
    return {
      initialNowMs,
      initialData,
      initialStorage: null,
      initialRetentionHours: 24 as const,
    };
  }

  const [initialStorage, adminSettings] = await Promise.all([
    getStorageStats(),
    Promise.resolve(getAdminSettings()),
  ]);

  return {
    initialNowMs,
    initialData,
    initialStorage,
    initialRetentionHours: adminSettings.video_retention_hours,
  };
}

export default async function GalleryPage() {
  const auth = await getRequestAuthContext();
  const data = await getGalleryServerData(auth.isAdmin);

  return (
    <GalleryShell
      initialIsAdmin={auth.isAdmin}
      initialData={data.initialData}
      initialStorage={data.initialStorage}
      initialRetentionHours={data.initialRetentionHours}
      initialNowMs={data.initialNowMs}
    />
  );
}
