import { useEffect, useState } from "react";
import { getDownloadURL, ref as storageRef, uploadBytes } from "firebase/storage";
import { storage } from "../lib/firebase";

const MB = 1024 * 1024;
const IMAGE = /^image\/(png|jpeg|webp|gif|svg\+xml|heic|avif)$/;
const VIDEO = /^video\/(mp4|quicktime|webm)$/;
const DOCUMENT = new Set([
  "application/pdf", "text/plain", "text/csv", "application/msword",
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  "application/vnd.ms-excel", "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
]);

export type FileKind = "image" | "video" | "document";
export function fileKind(contentType: string): FileKind | null {
  return IMAGE.test(contentType) ? "image" : VIDEO.test(contentType) ? "video" : DOCUMENT.has(contentType) ? "document" : null;
}
const LIMIT: Record<FileKind, number> = { image: 15 * MB, document: 25 * MB, video: 200 * MB };

/**
 * Why a file can't be uploaded, or null if it can. Mirrors the storage
 * security rules, so people get a clear reason instead of a refused upload.
 */
export function uploadProblem(file: { type: string; size: number }, allowed: FileKind[]): string | null {
  const kind = fileKind(file.type);
  if (!kind || !allowed.includes(kind)) {
    const names = { image: "images", document: "PDFs and documents", video: "videos" };
    const list = allowed.map((k) => names[k]);
    const joined = list.length > 1 ? `${list.slice(0, -1).join(", ")} or ${list[list.length - 1]}` : list[0];
    return `That kind of file isn't accepted here. You can upload ${joined}.`;
  }
  if (file.size > LIMIT[kind]) return `That file is too big. The limit for ${kind}s is ${LIMIT[kind] / MB} MB.`;
  return null;
}

/** A file name that is safe as part of a storage path. */
export function safeName(name: string): string {
  const cleaned = name.normalize("NFKD").replace(/[^\w.\- ]+/g, "").trim().replace(/\s+/g, "-").slice(-80);
  return cleaned.replace(/^\.+/, "") || "file";
}

export async function uploadFile(path: string, file: File): Promise<void> {
  await uploadBytes(storageRef(storage, path), file, { contentType: file.type });
}

const urlCache = new Map<string, Promise<string>>();
export function downloadUrl(path: string): Promise<string> {
  let p = urlCache.get(path);
  if (!p) {
    p = getDownloadURL(storageRef(storage, path));
    urlCache.set(path, p);
    p.catch(() => urlCache.delete(path));
  }
  return p;
}

/** The link for a stored file, or null while loading or if it can't be read. */
export function useDownloadUrl(path: string | undefined): string | null {
  const [url, setUrl] = useState<string | null>(null);
  useEffect(() => {
    let current = true;
    setUrl(null);
    if (path) downloadUrl(path).then((u) => current && setUrl(u), () => undefined);
    return () => { current = false; };
  }, [path]);
  return url;
}
