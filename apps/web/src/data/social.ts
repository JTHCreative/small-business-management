import { Timestamp, deleteField, limit, query, serverTimestamp, setDoc, updateDoc } from "firebase/firestore";
import type { Campaign, SocialPost } from "@sbm/schema";
import { toDate } from "../lib/format";
import { col, compact, newId, onCreate, onUpdate, ref, type WithId } from "./common";
import { useLiveQuery } from "./useLive";

export const usePosts = (b: string) => useLiveQuery<SocialPost>(() => query(col(b, "socialPosts"), limit(1000)), [b]);
export const useCampaigns = (b: string) => useLiveQuery<Campaign>(() => query(col(b, "campaigns"), limit(200)), [b]);

export type PostStatus = SocialPost["status"];
export const POST_STATUS_LABEL: Record<PostStatus, string> = { idea: "Idea", draft: "Draft", scheduled: "Scheduled", published: "Published" };
export type PostInput = { platform: SocialPost["platform"]; status: PostStatus; caption: string; scheduledFor?: Date; campaignId?: string; assetIds: string[] };

export async function savePost(b: string, uid: string, id: string | null, input: PostInput) {
  const when = input.scheduledFor ? Timestamp.fromDate(input.scheduledFor) : undefined;
  if (!id) {
    await setDoc(ref(b, "socialPosts", newId(b, "socialPosts")), {
      platform: input.platform, status: input.status, caption: input.caption, assetIds: input.assetIds,
      ...compact({ scheduledFor: when, campaignId: input.campaignId }), ...onCreate(uid),
    });
    return;
  }
  await updateDoc(ref(b, "socialPosts", id), {
    platform: input.platform, status: input.status, caption: input.caption, assetIds: input.assetIds,
    scheduledFor: when ?? deleteField(), campaignId: input.campaignId ?? "", ...onUpdate(uid),
  });
}
/** A drag and drop changes only the date or the status, so nothing else on the post is touched. */
export async function movePost(b: string, uid: string, id: string, patch: { scheduledFor?: Date | null; status?: PostStatus }) {
  const data: Record<string, unknown> = { ...onUpdate(uid) };
  if (patch.scheduledFor !== undefined) data.scheduledFor = patch.scheduledFor ? Timestamp.fromDate(patch.scheduledFor) : deleteField();
  if (patch.status) data.status = patch.status;
  await updateDoc(ref(b, "socialPosts", id), data);
}
export async function removePost(b: string, uid: string, id: string) {
  await updateDoc(ref(b, "socialPosts", id), { deletedAt: serverTimestamp(), ...onUpdate(uid) });
}
export async function addCampaign(b: string, uid: string, name: string): Promise<string> {
  const id = newId(b, "campaigns");
  await setDoc(ref(b, "campaigns", id), { name, ...onCreate(uid) });
  return id;
}

const pad = (n: number) => String(n).padStart(2, "0");
export const dayKey = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
/** The value a datetime-local input expects, in the person's own time zone. */
export const toLocalInput = (d: Date) => `${dayKey(d)}T${pad(d.getHours())}:${pad(d.getMinutes())}`;

/** A moment on a day, from minutes after midnight: atTime("2026-12-24", 690) is 11:30am that day. */
export function atTime(day: string, minutes: number): Date {
  const [y, m, d] = day.split("-").map(Number);
  return new Date(y, m - 1, d, Math.floor(minutes / 60), minutes % 60);
}

/** Where a post dropped on a day lands: the same time of day it had, or 10am if it had no date. */
export function dropOnDay(day: string, existing?: Date): Date {
  const [y, m, d] = day.split("-").map(Number);
  return existing ? new Date(y, m - 1, d, existing.getHours(), existing.getMinutes()) : new Date(y, m - 1, d, 10, 0);
}

export type CalendarDay = { key: string; date: Date; inMonth: boolean };
/** The weeks to draw for a month, Sunday first, padded with days from the neighbouring months. */
export function monthGrid(monthKey: string): CalendarDay[][] {
  const [y, m] = monthKey.split("-").map(Number);
  const first = new Date(y, m - 1, 1);
  const start = new Date(y, m - 1, 1 - first.getDay());
  const weeks: CalendarDay[][] = [];
  for (let w = 0; w < 6; w++) {
    const week = Array.from({ length: 7 }, (_, i) => {
      const date = new Date(start.getFullYear(), start.getMonth(), start.getDate() + w * 7 + i);
      return { key: dayKey(date), date, inMonth: date.getMonth() === m - 1 };
    });
    if (w > 3 && !week.some((d) => d.inMonth)) break;
    weeks.push(week);
  }
  return weeks;
}

/** Posts grouped by the local day they are scheduled for; unscheduled posts are left out. */
export function postsByDay<T extends Pick<SocialPost, "scheduledFor">>(posts: WithId<T>[]): Map<string, WithId<T>[]> {
  const map = new Map<string, WithId<T>[]>();
  for (const p of posts) {
    const d = toDate(p.scheduledFor);
    if (!d) continue;
    map.set(dayKey(d), [...(map.get(dayKey(d)) ?? []), p]);
  }
  for (const list of map.values()) list.sort((a, b) => toDate(a.scheduledFor)!.getTime() - toDate(b.scheduledFor)!.getTime());
  return map;
}
