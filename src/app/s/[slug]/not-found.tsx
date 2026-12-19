import Link from "next/link";
import { Link2Off } from "lucide-react";

export default function ShareNotFound() {
  return (
    <div className="flex min-h-dvh flex-col bg-background text-foreground">
      <header className="flex h-14 w-full shrink-0 items-center justify-between gap-3 border-b border-border bg-panel px-4 sm:px-6">
        <Link
          href="/"
          className="flex items-center gap-2 rounded focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
        >
          <span className="flex h-6 w-6 items-center justify-center rounded-sm bg-primary font-mono text-xs font-semibold text-primary-foreground">
            /
          </span>
          <span className="text-[14px] font-medium tracking-tight text-foreground">
            SlashStudio
          </span>
        </Link>

        <Link
          href="/"
          className="inline-flex items-center rounded border border-border bg-card px-3 py-1.5 text-[12px] font-medium text-foreground transition-colors hover:bg-surface-hover focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
        >
          Open Studio
        </Link>
      </header>

      <main className="flex flex-1 items-center justify-center px-4 py-12">
        <section className="w-full max-w-md rounded-xl border border-border bg-panel p-8 text-center">
          <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-full border border-border bg-card text-muted-foreground">
            <Link2Off className="h-5 w-5" strokeWidth={1.5} aria-hidden="true" />
          </div>
          <h1 className="mt-4 text-[18px] font-semibold tracking-tight text-foreground">
            Share link not found
          </h1>
          <p className="mt-2 text-[13px] leading-relaxed text-muted-foreground">
            This shared generation may have been deleted, expired, or the link
            may be mistyped.
          </p>
          <div className="mt-6 flex flex-wrap items-center justify-center gap-2.5">
            <Link
              href="/"
              className="inline-flex items-center rounded bg-primary px-4 py-2 text-[12px] font-medium text-primary-foreground transition-opacity hover:opacity-90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            >
              Explore Showcase
            </Link>
            <Link
              href="/gallery"
              className="inline-flex items-center rounded border border-border bg-card px-4 py-2 text-[12px] font-medium text-foreground transition-colors hover:bg-surface-hover focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            >
              Media Library
            </Link>
          </div>
        </section>
      </main>
    </div>
  );
}
