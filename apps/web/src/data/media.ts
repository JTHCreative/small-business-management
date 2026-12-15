import { getDoc, limit, orderBy, query, serverTimestamp, setDoc, updateDoc } from "firebase/firestore";
import type { Brand, MediaAsset } from "@sbm/schema";
import { col, newId, onCreate, onUpdate, ref } from "./common";
import { fileKind, safeName, uploadFile, uploadProblem } from "./files";
import { useLiveDoc, useLiveQuery } from "./useLive";

export type Asset = MediaAsset & { name?: string; contentType?: string; size?: number };
export const useMedia = (b: string) =>
  useLiveQuery<Asset>(() => query(col(b, "mediaAssets"), orderBy("createdAt", "desc"), limit(400)), [b]);

/** Upload a file to the library. Throws with a readable message if the file is not allowed. */
export async function uploadAsset(b: string, uid: string, file: File, tags: string[] = []): Promise<string> {
  const problem = uploadProblem(file, ["image", "document", "video"]);
  if (problem) throw new Error(problem);
  const id = newId(b, "mediaAssets");
  const storagePath = `businesses/${b}/media/${id}/${safeName(file.name)}`;
  await uploadFile(storagePath, file);
  await setDoc(ref(b, "mediaAssets", id), {
    storagePath, type: fileKind(file.type)!, name: file.name.slice(0, 200), contentType: file.type, size: file.size, tags, ...onCreate(uid),
  });
  return id;
}
export async function updateAsset(b: string, uid: string, id: string, input: { name: string; tags: string[]; usageRights: string }) {
  await updateDoc(ref(b, "mediaAssets", id), { ...input, ...onUpdate(uid) });
}
/** Take a file out of the library. The file itself is kept, so this can be undone by an owner. */
export async function removeAsset(b: string, uid: string, id: string) {
  await updateDoc(ref(b, "mediaAssets", id), { deletedAt: serverTimestamp(), ...onUpdate(uid) });
}

export const useBrand = (b: string) => useLiveDoc<Brand>(() => ref(b, "brand", "profile"), [b]);
export type BrandInput = { colors: Record<string, string>; fonts: Record<string, string>; voice: string };
export async function saveBrand(b: string, uid: string, input: BrandInput) {
  const target = ref(b, "brand", "profile");
  if ((await getDoc(target)).exists()) await updateDoc(target, { ...input, ...onUpdate(uid) });
  else await setDoc(target, { ...input, ...onCreate(uid) });
}

/** A colour as typed, normalised to #rrggbb, or null if it is not a hex colour. */
export function parseHex(input: string): string | null {
  const t = input.trim().replace(/^#/, "").toLowerCase();
  if (/^[0-9a-f]{6}$/.test(t)) return `#${t}`;
  if (/^[0-9a-f]{3}$/.test(t)) return `#${t.split("").map((c) => c + c).join("")}`;
  return null;
}

export function formatSize(bytes: number | undefined): string {
  if (!bytes) return "";
  return bytes < 1024 * 1024 ? `${Math.max(1, Math.round(bytes / 1024))} KB` : `${(bytes / 1024 / 1024).toFixed(1)} MB`;
}
