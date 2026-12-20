import type { Metadata } from "next";
import { getRequestAuthContext } from "@/lib/auth";
import {
  getAdminSettings,
  getShowcaseThreads,
  getStorageStats,
} from "@/lib/admin/settings";
import {
  SettingsShell,
  type SettingsTabId,
} from "@/components/settings/settings-shell";

export const metadata: Metadata = {
  title: "Settings — SlashStudio",
  description:
    "Configure appearance, generation defaults, browser-only BYOK keys, and admin storage.",
};

function normalizeTabParam(tab: string | undefined, isAdmin: boolean): SettingsTabId {
  if (tab === "appearance" || tab === "generation" || tab === "providers") {
    return tab;
  }
  if (tab === "storage" && isAdmin) {
    return "storage";
  }
  return "providers";
}

export default async function SettingsPage({
  searchParams,
}: {
  searchParams: Promise<{ tab?: string | string[] }>;
}) {
  const [auth, resolvedParams] = await Promise.all([
    getRequestAuthContext(),
    searchParams,
  ]);

  const rawTab = Array.isArray(resolvedParams.tab)
    ? resolvedParams.tab[0]
    : resolvedParams.tab;
  const initialTab = normalizeTabParam(rawTab, auth.isAdmin);

  const initialAdminData = auth.isAdmin
    ? await Promise.all([
        getAdminSettings(),
        getStorageStats(),
        getShowcaseThreads(),
      ]).then(([settings, storage, showcaseItems]) => ({
        settings,
        storage,
        showcaseItems,
      }))
    : null;

  return (
    <SettingsShell
      isAdmin={auth.isAdmin}
      initialTab={initialTab}
      initialAdminData={initialAdminData}
    />
  );
}
