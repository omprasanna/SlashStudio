export default function HomePage() {
  return (
    <main className="flex min-h-dvh items-center justify-center bg-background p-6 text-foreground">
      <div className="max-w-md rounded-xl border border-border bg-card p-6 text-center">
        <h1 className="text-xl font-semibold tracking-tight">SlashStudio</h1>
        <p className="mt-2 text-sm text-muted-foreground">
          Foundation initialized. Database, design tokens, and Next.js App Router are ready.
        </p>
      </div>
    </main>
  );
}
