export type SupportedImageMimeType = "image/png" | "image/jpeg" | "image/webp";
export type SupportedVideoMimeType =
  | "video/mp4"
  | "video/webm"
  | "video/quicktime";

export const SUPPORTED_IMAGE_EXTENSIONS: Record<SupportedImageMimeType, string> = {
  "image/png": "png",
  "image/jpeg": "jpg",
  "image/webp": "webp",
};

export const SUPPORTED_VIDEO_EXTENSIONS: Record<SupportedVideoMimeType, string> = {
  "video/mp4": "mp4",
  "video/webm": "webm",
  "video/quicktime": "mov",
};

export function isSupportedImageMimeType(
  value: string
): value is SupportedImageMimeType {
  return (
    value === "image/png" || value === "image/jpeg" || value === "image/webp"
  );
}

export function isSupportedVideoMimeType(
  value: string
): value is SupportedVideoMimeType {
  return (
    value === "video/mp4" ||
    value === "video/webm" ||
    value === "video/quicktime"
  );
}

export function normalizeVideoMimeType(
  raw?: string | null
): SupportedVideoMimeType | null {
  if (!raw) return null;
  const clean = raw.split(";")[0]?.trim().toLowerCase() ?? "";
  return isSupportedVideoMimeType(clean) ? clean : null;
}

export function detectVideoMimeFromMagicBytes(
  buf: Buffer
): SupportedVideoMimeType | null {
  // ISO Base Media File Format (MP4 / QuickTime MOV): box size + "ftyp"
  if (buf.length >= 12 && buf.toString("ascii", 4, 8) === "ftyp") {
    const majorBrand = buf.toString("ascii", 8, 12);
    if (majorBrand === "qt  ") {
      return "video/quicktime";
    }
    return "video/mp4";
  }

  // WebM / Matroska EBML header: 1A 45 DF A3
  if (
    buf.length >= 4 &&
    buf[0] === 0x1a &&
    buf[1] === 0x45 &&
    buf[2] === 0xdf &&
    buf[3] === 0xa3
  ) {
    return "video/webm";
  }

  return null;
}

export function validateVideoPayload(
  buf: Buffer,
  headerMime?: string | null
): SupportedVideoMimeType | null {
  if (buf.length === 0) return null;

  const detected = detectVideoMimeFromMagicBytes(buf);
  if (!detected) {
    return null;
  }

  const normalizedHeader = normalizeVideoMimeType(headerMime);
  if (normalizedHeader === "video/quicktime" && detected === "video/mp4") {
    return "video/quicktime";
  }
  return detected;
}

export function sanitizeServeMediaMimeType(
  assetType: "image" | "video" | "upload",
  storedMime: string
): string {
  const clean = storedMime.split(";")[0]?.trim().toLowerCase() ?? "";
  if (assetType === "video") {
    return isSupportedVideoMimeType(clean) ? clean : "application/octet-stream";
  }
  return isSupportedImageMimeType(clean) ? clean : "application/octet-stream";
}

export function detectImageMimeFromMagicBytes(
  buf: Buffer
): SupportedImageMimeType | null {
  if (
    buf.length >= 8 &&
    buf[0] === 0x89 &&
    buf[1] === 0x50 &&
    buf[2] === 0x4e &&
    buf[3] === 0x47 &&
    buf[4] === 0x0d &&
    buf[5] === 0x0a &&
    buf[6] === 0x1a &&
    buf[7] === 0x0a
  ) {
    return "image/png";
  }

  if (buf.length >= 3 && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) {
    return "image/jpeg";
  }

  if (
    buf.length >= 12 &&
    buf.toString("ascii", 0, 4) === "RIFF" &&
    buf.toString("ascii", 8, 12) === "WEBP"
  ) {
    return "image/webp";
  }

  return null;
}

export function matchesImageMagicBytes(
  buf: Buffer,
  expectedMimeType: string
): boolean {
  const detected = detectImageMimeFromMagicBytes(buf);
  return detected !== null && detected === expectedMimeType.toLowerCase();
}

const STRICT_BASE64_REGEX = /^[A-Za-z0-9+/]*={0,2}$/;

export function decodeStrictBase64(raw: string): Buffer | null {
  const cleaned = raw.replace(/\s+/g, "");
  if (
    cleaned.length === 0 ||
    cleaned.length % 4 !== 0 ||
    !STRICT_BASE64_REGEX.test(cleaned)
  ) {
    return null;
  }

  const buf = Buffer.from(cleaned, "base64");
  return buf.length > 0 ? buf : null;
}
