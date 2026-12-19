import crypto from "node:crypto";
import type { ByokCredentials } from "@/lib/auth/context";

const EPHEMERAL_UPLOAD_TTL_MS = 60 * 60 * 1000;
const MAX_EPHEMERAL_UPLOADS_PER_OWNER = 8;
const MAX_EPHEMERAL_BYTES_PER_OWNER = 32 * 1024 * 1024;
const MAX_EPHEMERAL_UPLOADS = 128;
const MAX_EPHEMERAL_TOTAL_BYTES = 100 * 1024 * 1024;

interface EphemeralUpload {
  id: string;
  ownerHash: string;
  tokenHash: string;
  base64: string;
  mimeType: string;
  createdAt: number;
}

interface EphemeralUploadState {
  entries: Map<string, EphemeralUpload>;
}

export type RegisterEphemeralUploadResult =
  | { ok: true; uploadToken: string }
  | { ok: false; reason: "owner_limit" | "capacity_limit" };

type GlobalWithEphemeralUploads = typeof globalThis & {
  __slashstudioEphemeralUploads?: EphemeralUploadState;
};

const globalForUploads = globalThis as GlobalWithEphemeralUploads;

function getState(): EphemeralUploadState {
  if (!globalForUploads.__slashstudioEphemeralUploads) {
    globalForUploads.__slashstudioEphemeralUploads = {
      entries: new Map(),
    };
  }
  return globalForUploads.__slashstudioEphemeralUploads;
}

export function hashByokCredentials(byok: ByokCredentials): string {
  const accountId =
    byok.provider === "cloudflare" ? (byok.accountId ?? "") : "";
  return crypto
    .createHash("sha256")
    .update(byok.provider)
    .update("\0")
    .update(byok.apiKey)
    .update("\0")
    .update(accountId)
    .digest("hex");
}

function pruneExpired(state: EphemeralUploadState, now: number): void {
  for (const [id, entry] of state.entries) {
    if (now - entry.createdAt > EPHEMERAL_UPLOAD_TTL_MS) {
      state.entries.delete(id);
    }
  }
}

function hashUploadToken(token: string): string {
  return crypto.createHash("sha256").update(token, "utf8").digest("hex");
}

function timingSafeHexEqual(a: string, b: string): boolean {
  const bufA = Buffer.from(a, "utf8");
  const bufB = Buffer.from(b, "utf8");
  return bufA.length === bufB.length && crypto.timingSafeEqual(bufA, bufB);
}

export function registerEphemeralUpload(params: {
  id: string;
  byok: ByokCredentials;
  base64: string;
  mimeType: string;
}): RegisterEphemeralUploadResult {
  const state = getState();
  const now = Date.now();
  pruneExpired(state, now);

  const ownerHash = hashByokCredentials(params.byok);
  const uploadSize = params.base64.length;
  let ownerUploads = 0;
  let ownerBytes = 0;
  let totalUploads = 0;
  let totalBytes = 0;

  for (const entry of state.entries.values()) {
    const entrySize = entry.base64.length;
    totalUploads += 1;
    totalBytes += entrySize;
    if (entry.ownerHash === ownerHash) {
      ownerUploads += 1;
      ownerBytes += entrySize;
    }
  }

  if (
    ownerUploads >= MAX_EPHEMERAL_UPLOADS_PER_OWNER ||
    ownerBytes + uploadSize > MAX_EPHEMERAL_BYTES_PER_OWNER
  ) {
    return { ok: false, reason: "owner_limit" };
  }

  if (
    totalUploads >= MAX_EPHEMERAL_UPLOADS ||
    totalBytes + uploadSize > MAX_EPHEMERAL_TOTAL_BYTES
  ) {
    return { ok: false, reason: "capacity_limit" };
  }

  const uploadToken = crypto.randomBytes(24).toString("base64url");
  state.entries.set(params.id, {
    id: params.id,
    ownerHash,
    tokenHash: hashUploadToken(uploadToken),
    base64: params.base64,
    mimeType: params.mimeType,
    createdAt: now,
  });

  return { ok: true, uploadToken };
}

export function getEphemeralUpload(
  id: string,
  byok: ByokCredentials | null,
  uploadToken?: string | null
): { base64: string; mimeType: string } | null {
  if (!byok) return null;

  const state = getState();
  const now = Date.now();
  pruneExpired(state, now);

  const entry = state.entries.get(id);
  if (!entry) return null;

  const matchesOwner = timingSafeHexEqual(
    entry.ownerHash,
    hashByokCredentials(byok)
  );
  const normalizedToken = uploadToken?.trim();
  const matchesToken = Boolean(
    normalizedToken &&
      timingSafeHexEqual(entry.tokenHash, hashUploadToken(normalizedToken))
  );

  if (!matchesOwner && !matchesToken) return null;

  return { base64: entry.base64, mimeType: entry.mimeType };
}
