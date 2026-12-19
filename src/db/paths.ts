import fs from "node:fs";
import path from "node:path";

export function getDatabasePath(): string {
  const configured = process.env.DATABASE_PATH?.trim();
  return path.resolve(/*turbopackIgnore: true*/ configured || "./data/slashstudio.db");
}

export function getDataDir(): string {
  return path.dirname(getDatabasePath());
}

export interface MediaDirectories {
  root: string;
  images: string;
  videos: string;
  uploads: string;
}

export function getMediaDirs(): MediaDirectories {
  const configuredRoot = process.env.MEDIA_DIR?.trim();
  const root = configuredRoot
    ? path.resolve(/*turbopackIgnore: true*/ configuredRoot)
    : path.join(getDataDir(), "media");

  return {
    root,
    images: path.join(root, "images"),
    videos: path.join(root, "videos"),
    uploads: path.join(root, "uploads"),
  };
}

export function ensureMediaDirectories(): MediaDirectories {
  const dataDir = getDataDir();
  const dirs = getMediaDirs();

  fs.mkdirSync(dataDir, { recursive: true });
  fs.mkdirSync(dirs.images, { recursive: true });
  fs.mkdirSync(dirs.videos, { recursive: true });
  fs.mkdirSync(dirs.uploads, { recursive: true });

  return dirs;
}
