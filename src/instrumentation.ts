export async function register() {
  if (
    process.env.NEXT_RUNTIME !== "nodejs" ||
    process.env.NEXT_PHASE === "phase-production-build"
  ) {
    return;
  }

  // On Vercel, x-vercel-forwarded-for is injected and sanitized by the platform.
  if (process.env.VERCEL === "1") {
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
}
