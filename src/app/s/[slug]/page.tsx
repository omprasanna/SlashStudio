import type { Metadata } from "next";
import { headers } from "next/headers";
import { notFound } from "next/navigation";
import { parseTrustedProxyHops } from "@/lib/auth/rate-limit";
import { getPublicShareBySlug } from "@/lib/share/service";
import { PublicShareView } from "@/components/share/public-share-view";

export const dynamic = "force-dynamic";

interface SharePageProps {
  params: Promise<{ slug: string }>;
}

function truncate(value: string, maxLength: number): string {
  if (value.length <= maxLength) return value;
  return `${value.slice(0, maxLength).trim()}...`;
}

function parseConfiguredBaseUrl(raw: string | undefined): string | null {
  const value = raw?.trim();
  if (!value) return null;

  try {
    const parsed = new URL(value);
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
      return null;
    }
    if (parsed.username || parsed.password || parsed.search || parsed.hash) {
      return null;
    }
    return parsed.toString().replace(/\/+$/, "");
  } catch {
    return null;
  }
}

function extractTrustedHeaderValue(
  raw: string | null | undefined,
  trustedProxyHops: number
): string | null {
  if (!raw) return null;
  const parts = raw
    .split(",")
    .map((part) => part.trim())
    .filter(Boolean);
  if (parts.length === 0) return null;
  if (trustedProxyHops > 0) {
    const index = Math.max(0, parts.length - trustedProxyHops);
    return parts[index] ?? null;
  }
  return parts[0] ?? null;
}

function parseHeaderBaseUrl(
  rawHost: string | null | undefined,
  rawProto: string | null | undefined,
  trustedProxyHops = 0
): string | null {
  const host = extractTrustedHeaderValue(rawHost, trustedProxyHops);
  if (!host) return null;

  const forwardedProto = extractTrustedHeaderValue(
    rawProto,
    trustedProxyHops
  )?.toLowerCase();
  const proto =
    forwardedProto === "http" || forwardedProto === "https"
      ? forwardedProto
      : process.env.NODE_ENV === "production"
        ? "https"
        : "http";

  try {
    const parsed = new URL(`${proto}://${host}`);
    if (
      !parsed.hostname ||
      parsed.username ||
      parsed.password ||
      parsed.pathname !== "/" ||
      parsed.search ||
      parsed.hash
    ) {
      return null;
    }
    return parsed.origin;
  } catch {
    return null;
  }
}

async function resolveBaseUrl(): Promise<string | null> {
  const configured =
    parseConfiguredBaseUrl(process.env.NEXT_PUBLIC_APP_URL) ??
    parseConfiguredBaseUrl(process.env.NEXT_PUBLIC_SITE_URL);
  if (configured) return configured;

  const vercelHost =
    process.env.VERCEL_PROJECT_PRODUCTION_URL?.trim() ||
    process.env.VERCEL_URL?.trim();
  if (vercelHost) {
    const parsedVercel = parseConfiguredBaseUrl(`https://${vercelHost}`);
    if (parsedVercel) return parsedVercel;
  }

  const headerStore = await headers();
  const trustedProxyHops = parseTrustedProxyHops(process.env.TRUSTED_PROXY_HOPS);
  if (trustedProxyHops > 0) {
    const forwardedProto = headerStore.get("x-forwarded-proto");
    const forwarded = parseHeaderBaseUrl(
      headerStore.get("x-forwarded-host"),
      forwardedProto,
      trustedProxyHops
    );
    if (forwarded) return forwarded;
    return parseHeaderBaseUrl(
      headerStore.get("host"),
      forwardedProto,
      trustedProxyHops
    );
  }

  if (process.env.NODE_ENV !== "production") {
    return parseHeaderBaseUrl(headerStore.get("host"), null);
  }

  return null;
}

function resolveAbsoluteUrl(
  relativePath: string | null,
  baseUrl: string | null
): string | null {
  if (!relativePath) return null;
  if (!baseUrl) return relativePath;

  try {
    return new URL(relativePath, baseUrl).toString();
  } catch {
    return relativePath;
  }
}

export async function generateMetadata({
  params,
}: SharePageProps): Promise<Metadata> {
  const { slug } = await params;
  const share = await getPublicShareBySlug(slug, { incrementView: false });
  if (!share) {
    return {
      title: "Share not found — SlashStudio",
      description: "This shared link does not exist or is no longer available.",
      robots: { index: false, follow: false },
    };
  }

  const mediaLabel = share.type === "video" ? "video" : "image";
  const safePrompt = share.showPrompt
    ? (share.enhancedPrompt ?? share.originalPrompt ?? share.prompt)
    : null;
  const title = safePrompt
    ? `${truncate(safePrompt, 60)} — SlashStudio`
    : `Shared ${mediaLabel} — SlashStudio`;
  const description = safePrompt
    ? truncate(safePrompt, 200)
    : `Shared ${mediaLabel} created with SlashStudio.`;

  const baseUrl = await resolveBaseUrl();
  const canonicalUrl = resolveAbsoluteUrl(`/s/${share.slug}`, baseUrl);
  const imagePath = share.type === "video" ? share.posterUrl : share.mediaUrl;
  const absoluteImage = resolveAbsoluteUrl(imagePath, baseUrl);
  const absoluteVideo =
    share.type === "video" ? resolveAbsoluteUrl(share.mediaUrl, baseUrl) : null;

  return {
    title,
    description,
    openGraph: {
      siteName: "SlashStudio",
      title,
      description,
      type: share.type === "video" ? "video.other" : "website",
      ...(canonicalUrl ? { url: canonicalUrl } : {}),
      ...(absoluteImage
        ? {
            images: [
              {
                url: absoluteImage,
                alt: safePrompt ? truncate(safePrompt, 160) : title,
                ...(share.width && share.height
                  ? { width: share.width, height: share.height }
                  : {}),
              },
            ],
          }
        : {}),
      ...(absoluteVideo
        ? {
            videos: [
              {
                url: absoluteVideo,
                type: share.mimeType,
                ...(share.width && share.height
                  ? { width: share.width, height: share.height }
                  : {}),
              },
            ],
          }
        : {}),
    },
    twitter: {
      card: absoluteImage ? "summary_large_image" : "summary",
      title,
      description,
      ...(absoluteImage ? { images: [absoluteImage] } : {}),
    },
  };
}

export default async function SharePage({ params }: SharePageProps) {
  const { slug } = await params;
  const share = await getPublicShareBySlug(slug, { incrementView: true });
  if (!share) {
    notFound();
  }

  const formattedDate = new Intl.DateTimeFormat("en-US", {
    year: "numeric",
    month: "short",
    day: "numeric",
    timeZone: "UTC",
  }).format(new Date(share.createdAt));

  return <PublicShareView share={share} formattedDate={formattedDate} />;
}
