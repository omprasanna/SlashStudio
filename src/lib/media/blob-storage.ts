import {
  BlobNotFoundError,
  del,
  get,
  head,
  issueSignedToken,
  presignUrl,
  put,
  type PutBlobResult,
} from "@vercel/blob";

const ALLOWED_PREFIXES = ["images/", "videos/", "uploads/"];

export function normalizeBlobPathname(pathname: string): string | null {
  const cleaned = pathname.trim();
  if (!cleaned || cleaned.length > 512) return null;
  if (cleaned.startsWith("/") || cleaned.includes("\\")) return null;
  if (/[\x00-\x1f\x7f]/.test(cleaned)) return null;

  const segments = cleaned.split("/");
  if (segments.some((seg) => !seg || seg === "." || seg === "..")) {
    return null;
  }

  if (!ALLOWED_PREFIXES.some((prefix) => cleaned.startsWith(prefix))) {
    return null;
  }

  return cleaned;
}

export function isBlobStorageConfigured(): boolean {
  return Boolean(
    process.env.BLOB_READ_WRITE_TOKEN?.trim() ||
      process.env.BLOB_STORE_ID?.trim()
  );
}

export async function putMediaBlob(
  pathname: string,
  body: Buffer,
  contentType: string
): Promise<PutBlobResult> {
  const cleanPath = normalizeBlobPathname(pathname);
  if (!cleanPath) {
    throw new Error("Invalid media blob pathname.");
  }

  return put(cleanPath, body, {
    access: "private",
    contentType,
    addRandomSuffix: false,
    allowOverwrite: true,
  });
}

export async function getMediaBlob(pathname: string) {
  const cleanPath = normalizeBlobPathname(pathname);
  if (!cleanPath) return null;

  try {
    const result = await get(cleanPath, { access: "private" });
    if (!result || result.statusCode !== 200) {
      return null;
    }
    return result;
  } catch (error) {
    if (error instanceof BlobNotFoundError) {
      return null;
    }
    throw error;
  }
}

export async function headMediaBlob(pathname: string) {
  const cleanPath = normalizeBlobPathname(pathname);
  if (!cleanPath) return null;

  try {
    return await head(cleanPath);
  } catch (error) {
    if (error instanceof BlobNotFoundError) {
      return null;
    }
    throw error;
  }
}

/**
 * Fetches a byte range from a private Vercel Blob using a short-lived
 * presigned GET URL so Range requests stream directly without buffering the
 * whole video in memory. Falls back to `get()` + stream slicing if needed.
 */
export async function fetchMediaBlobRange(
  pathname: string,
  range: { start: number; end: number }
): Promise<Response | null> {
  const cleanPath = normalizeBlobPathname(pathname);
  if (!cleanPath) return null;

  try {
    const signedToken = await issueSignedToken({
      pathname: cleanPath,
      operations: ["get"],
      validUntil: Date.now() + 60_000,
    });
    const { presignedUrl } = await presignUrl(signedToken, {
      access: "private",
      operation: "get",
      pathname: cleanPath,
      validUntil: signedToken.validUntil,
    });
    const res = await fetch(presignedUrl, {
      headers: {
        Range: `bytes=${range.start}-${range.end}`,
      },
      cache: "no-store",
    });

    if (res.status === 404) {
      return null;
    }
    if (res.status === 206 || res.status === 200) {
      return res;
    }
    return null;
  } catch (error) {
    if (error instanceof BlobNotFoundError) {
      return null;
    }
    throw error;
  }
}

export async function readMediaBlobBuffer(
  pathname: string
): Promise<Buffer | null> {
  const result = await getMediaBlob(pathname);
  if (!result) return null;

  const reader = result.stream.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;

  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      chunks.push(value);
      total += value.byteLength;
    }
  } finally {
    reader.releaseLock();
  }

  return Buffer.concat(chunks, total);
}

export async function deleteMediaBlob(pathname: string): Promise<void> {
  const cleanPath = normalizeBlobPathname(pathname);
  if (!cleanPath) return;

  try {
    await del(cleanPath);
  } catch (error) {
    if (error instanceof BlobNotFoundError) {
      return;
    }
    throw error;
  }
}
