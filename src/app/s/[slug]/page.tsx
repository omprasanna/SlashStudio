import type { Metadata } from "next";
import { headers } from "next/headers";
import Link from "next/link";
import { notFound } from "next/navigation";
import { parseTrustedProxyHops } from "@/lib/auth/rate-limit";
import { getPublicShareBySlug } from "@/lib/share/service";

export const dynamic = "force-dynamic";

interface SharePageProps {
  params: Promise<{ slug: string }>;
}

function truncate(value: string, maxLength: number): string {
  if (value.length <= maxLength) return value;
  return `${value.slice(0, maxLength).trim()}...`;
}

function formatAspectRatio(
  width: number | null,
  height: number | null
): string | null {
  if (
    typeof width !== "number" ||
    typeof height !== "number" ||
    !Number.isInteger(width) ||
    !Number.isInteger(height) ||
    width <= 0 ||
    height <= 0
  ) {
    return null;
  }
  const gcd = (a: number, b: number): number =>
    b === 0 ? a : gcd(b, a % b);
  const divisor = gcd(width, height);
  return `${width / divisor}:${height / divisor}`;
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

function resolveAbsoluteMediaUrl(
  imagePath: string | null,
  baseUrl: string | null
): string | null {
  if (!imagePath) return null;
  if (!baseUrl) return imagePath;

  try {
    return new URL(imagePath, baseUrl).toString();
  } catch {
    return imagePath;
  }
}

export async function generateMetadata({
  params,
}: SharePageProps): Promise<Metadata> {
  const { slug } = await params;
  const share = getPublicShareBySlug(slug, { incrementView: false });
  if (!share) {
    return {
      title: "Share not found — SlashStudio",
      robots: { index: false, follow: false },
    };
  }

  const mediaLabel = share.type === "video" ? "video" : "image";
  const title = share.prompt
    ? `${truncate(share.prompt, 60)} — SlashStudio`
    : `Shared ${mediaLabel} — SlashStudio`;
  const description =
    share.prompt ?? `Shared ${mediaLabel} created with SlashStudio.`;
  const baseUrl = await resolveBaseUrl();
  const imagePath = share.type === "video" ? share.posterUrl : share.mediaUrl;
  const absoluteImage = resolveAbsoluteMediaUrl(imagePath, baseUrl);

  return {
    title,
    description,
    openGraph: {
      title,
      description,
      type: share.type === "video" ? "video.other" : "website",
      ...(absoluteImage
        ? { images: [{ url: absoluteImage, alt: share.prompt ?? title }] }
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
  const share = getPublicShareBySlug(slug, { incrementView: true });
  if (!share) {
    notFound();
  }

  const isVideo = share.type === "video";
  const aspectRatio = formatAspectRatio(share.width, share.height);
  const createdLabel = new Date(share.createdAt).toLocaleDateString("en-US", {
    year: "numeric",
    month: "short",
    day: "numeric",
  });

  return (
    <main className="min-h-dvh bg-background text-foreground">
      <div className="mx-auto flex min-h-dvh w-full max-w-5xl flex-col px-4 py-6 sm:px-6">
        <header className="flex items-center justify-between gap-4">
          <Link
            href="/"
            className="text-sm font-semibold tracking-tight text-foreground transition-opacity hover:opacity-80"
          >
            SlashStudio
          </Link>
          <span className="rounded-full border border-border px-3 py-1 text-xs text-muted-foreground">
            {isVideo ? "Shared Video" : "Shared Image"}
          </span>
        </header>

        <section className="flex flex-1 flex-col items-center justify-center gap-6 py-8">
          <div className="w-full overflow-hidden rounded-2xl border border-border bg-card shadow-sm">
            {isVideo ? (
              <video
                src={share.mediaUrl}
                poster={share.posterUrl ?? undefined}
                controls
                loop
                playsInline
                className="max-h-[75dvh] w-full bg-black object-contain"
              />
            ) : (
              // eslint-disable-next-line @next/next/no-img-element
              <img
                src={share.mediaUrl}
                alt={share.prompt ?? "Shared image"}
                className="max-h-[75dvh] w-full object-contain"
              />
            )}
          </div>

          <div className="flex w-full flex-wrap items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
              {share.providerUsed && (
                <span className="rounded-full border border-border bg-card px-3 py-1">
                  {share.providerUsed}
                </span>
              )}
              {share.modelUsed && (
                <span className="max-w-[260px] truncate rounded-full border border-border bg-card px-3 py-1">
                  {share.modelUsed}
                </span>
              )}
              {aspectRatio && (
                <span className="rounded-full border border-border bg-card px-3 py-1">
                  {aspectRatio}
                </span>
              )}
              <span>{createdLabel}</span>
            </div>

            <a
              href={share.mediaUrl}
              download
              className="inline-flex items-center justify-center rounded-lg bg-primary px-4 py-2 text-sm font-medium text-primary-foreground transition-opacity hover:opacity-90"
            >
              Download
            </a>
          </div>

          {share.prompt && (
            <details
              className="w-full rounded-xl border border-border bg-card p-4 text-sm"
              open
            >
              <summary className="cursor-pointer select-none font-medium">
                Prompt Info
              </summary>
              <div className="mt-3 space-y-3 text-muted-foreground">
                <div>
                  <p className="text-xs font-medium uppercase tracking-wide">
                    Prompt
                  </p>
                  <p className="mt-1 whitespace-pre-wrap text-foreground">
                    {share.prompt}
                  </p>
                </div>
                <dl className="grid grid-cols-2 gap-2 text-xs sm:grid-cols-4">
                  {share.providerUsed && (
                    <div>
                      <dt className="font-medium uppercase tracking-wide">
                        Provider
                      </dt>
                      <dd className="mt-0.5 text-foreground">
                        {share.providerUsed}
                      </dd>
                    </div>
                  )}
                  {share.modelUsed && (
                    <div>
                      <dt className="font-medium uppercase tracking-wide">
                        Model
                      </dt>
                      <dd className="mt-0.5 break-words text-foreground">
                        {share.modelUsed}
                      </dd>
                    </div>
                  )}
                  {share.width && share.height && (
                    <div>
                      <dt className="font-medium uppercase tracking-wide">
                        Dimensions
                      </dt>
                      <dd className="mt-0.5 text-foreground">
                        {share.width} × {share.height}
                      </dd>
                    </div>
                  )}
                  {aspectRatio && (
                    <div>
                      <dt className="font-medium uppercase tracking-wide">
                        Aspect Ratio
                      </dt>
                      <dd className="mt-0.5 text-foreground">
                        {aspectRatio}
                      </dd>
                    </div>
                  )}
                </dl>
              </div>
            </details>
          )}
        </section>

        <footer className="border-t border-border pt-4 text-center text-xs text-muted-foreground">
          <Link href="/" className="transition-opacity hover:opacity-80">
            Built with SlashStudio
          </Link>
        </footer>
      </div>
    </main>
  );
}
