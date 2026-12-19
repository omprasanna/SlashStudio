type GlobalWithCleanupCron = typeof globalThis & {
  __slashstudioCleanupTimer?: ReturnType<typeof setInterval>;
};

const CLEANUP_INTERVAL_MS = 60 * 60 * 1000;

export async function register() {
  if (
    process.env.NEXT_RUNTIME !== "nodejs" ||
    process.env.NEXT_PHASE === "phase-production-build"
  ) {
    return;
  }

  const { installRemoteAddressHeader } = await import(
    "@/lib/auth/remote-address"
  );
  installRemoteAddressHeader();

  const { hasTrustedClientIpSource } = await import("@/lib/auth/rate-limit");
  if (
    process.env.NODE_ENV === "production" &&
    !hasTrustedClientIpSource()
  ) {
    console.warn(
      "[auth] No trusted client IP source configured (TRUSTED_PROXY_HOPS / TRUSTED_CLIENT_IP_HEADER). Login rate limiting will use the socket peer address, which aggregates clients behind a reverse proxy."
    );
  }

  const { bootstrapDatabase } = await import("@/db/bootstrap");
  bootstrapDatabase();

  const { initializeJobWorker } = await import("@/lib/jobs/worker");
  initializeJobWorker();

  const globalForCron = globalThis as GlobalWithCleanupCron;
  if (!globalForCron.__slashstudioCleanupTimer) {
    const { runExpiredVideoCleanup } = await import("@/lib/admin/settings");
    const timer = setInterval(() => {
      void runExpiredVideoCleanup().catch((error) => {
        console.error("[cleanup] Hourly expired-video cleanup failed:", error);
      });
    }, CLEANUP_INTERVAL_MS);
    timer.unref();
    globalForCron.__slashstudioCleanupTimer = timer;
  }
}
