import { describe, expect, it } from "vitest";
import { parseTags } from "./clients";
import { fileKind, safeName, uploadProblem } from "./files";
import { legalState, sortLegal } from "./legal";
import { formatSize, parseHex } from "./media";
import { atTime, dayKey, dropOnDay, monthGrid, postsByDay, toLocalInput } from "./social";

const MB = 1024 * 1024;
const TODAY = new Date(2026, 11, 15);

describe("uploads", () => {
  it("recognises the kinds of file the storage rules allow", () => {
    expect([fileKind("image/png"), fileKind("image/svg+xml"), fileKind("video/mp4"), fileKind("application/pdf"), fileKind("text/csv")]).toEqual(["image", "image", "video", "document", "document"]);
    for (const no of ["application/zip", "text/html", "application/x-msdownload", "image/tiff", ""]) expect(fileKind(no), no).toBeNull();
  });
  it("explains why a file is refused", () => {
    expect(uploadProblem({ type: "image/png", size: 15 * MB }, ["image"])).toBeNull();
    expect(uploadProblem({ type: "image/png", size: 15 * MB + 1 }, ["image"])).toMatch(/too big.*15 MB/);
    expect(uploadProblem({ type: "application/pdf", size: 25 * MB + 1 }, ["image", "document"])).toMatch(/25 MB/);
    expect(uploadProblem({ type: "video/mp4", size: 10 }, ["image", "document"])).toMatch(/isn't accepted.*upload images or PDFs and documents\./);
    expect(uploadProblem({ type: "application/zip", size: 10 }, ["image", "document", "video"])).toMatch(/isn't accepted/);
  });
  it("makes file names safe for a storage path", () => {
    expect(safeName("My Logo (final).PNG")).toBe("My-Logo-final.PNG");
    expect(safeName("../../etc/passwd")).toBe("etcpasswd");
    expect(safeName("....")).toBe("file");
    expect(safeName("café menu.pdf")).toBe("cafe-menu.pdf");
    expect(safeName("x".repeat(300) + ".pdf").length).toBeLessThanOrEqual(80);
    expect(safeName("a/b\\c?.png")).not.toMatch(/[/\\?]/);
  });
});

describe("legal documents", () => {
  it("places a document by its expiry and reminder window", () => {
    expect(legalState({}, TODAY)).toBe("none");
    expect(legalState({ expiresOn: "2026-12-14" }, TODAY)).toBe("expired");
    expect(legalState({ expiresOn: "2026-12-15" }, TODAY)).toBe("soon"); // expires today: still valid, but urgent
    expect(legalState({ expiresOn: "2027-01-14" }, TODAY)).toBe("soon"); // 30 days, the default window
    expect(legalState({ expiresOn: "2027-01-15" }, TODAY)).toBe("ok");
    expect(legalState({ expiresOn: "2027-02-01", reminderDays: 60 }, TODAY)).toBe("soon");
    expect(legalState({ expiresOn: "2026-12-20", reminderDays: 0 }, TODAY)).toBe("ok");
  });
  it("lists the most urgent first", () => {
    const docs = [
      { title: "No expiry" }, { title: "Fine", expiresOn: "2027-06-30" }, { title: "Soon B", expiresOn: "2027-01-10" },
      { title: "Expired", expiresOn: "2026-11-01" }, { title: "Soon A", expiresOn: "2026-12-20" },
    ];
    expect(sortLegal(docs, TODAY).map((d) => d.title)).toEqual(["Expired", "Soon A", "Soon B", "Fine", "No expiry"]);
  });
});

describe("small parsers", () => {
  it("tags", () => {
    expect(parseTags(" Wholesale, local ,, LOCAL, vip ")).toEqual(["wholesale", "local", "vip"]);
    expect(parseTags("")).toEqual([]);
    expect(parseTags(Array.from({ length: 40 }, (_, i) => `t${i}`).join(","))).toHaveLength(20);
  });
  it("hex colours", () => {
    expect([parseHex("#BF5249"), parseHex("bf5249"), parseHex(" #abc "), parseHex("#abcd"), parseHex("red"), parseHex("")]).toEqual(["#bf5249", "#bf5249", "#aabbcc", null, null, null]);
  });
  it("file sizes", () => {
    expect([formatSize(undefined), formatSize(500), formatSize(2048), formatSize(3.5 * MB)]).toEqual(["", "1 KB", "2 KB", "3.5 MB"]);
  });
});

describe("content calendar", () => {
  it("draws whole weeks, Sunday first, covering the month", () => {
    const dec = monthGrid("2026-12"); // 1 Dec 2026 is a Tuesday
    expect(dec).toHaveLength(5);
    expect(dec.every((w) => w.length === 7)).toBe(true);
    expect(dec[0].map((d) => d.key).slice(0, 3)).toEqual(["2026-11-29", "2026-11-30", "2026-12-01"]);
    expect(dec[0][0].inMonth).toBe(false);
    expect(dec.flat().filter((d) => d.inMonth)).toHaveLength(31);
    expect(dec.at(-1)!.at(-1)!.key).toBe("2027-01-02");
    expect(monthGrid("2026-02")).toHaveLength(4); // 1 Feb 2026 is a Sunday: exactly four weeks
    expect(monthGrid("2026-08")).toHaveLength(6); // starts on a Saturday
    expect(monthGrid("2028-02").flat().filter((d) => d.inMonth)).toHaveLength(29);
  });
  it("groups posts by local day, earliest first, and skips unscheduled ones", () => {
    const at = (h: number, d = 16) => new Date(2026, 11, d, h, 0);
    const map = postsByDay([{ id: "late", scheduledFor: at(18) }, { id: "idea" }, { id: "early", scheduledFor: at(9) }, { id: "other", scheduledFor: at(9, 17) }]);
    expect(map.get("2026-12-16")!.map((p) => p.id)).toEqual(["early", "late"]);
    expect(map.get("2026-12-17")!.map((p) => p.id)).toEqual(["other"]);
    expect([...map.values()].flat().some((p) => p.id === "idea")).toBe(false);
  });
  it("formats dates for date inputs in local time", () => {
    const d = new Date(2026, 0, 5, 9, 7);
    expect([dayKey(d), toLocalInput(d)]).toEqual(["2026-01-05", "2026-01-05T09:07"]);
  });
  it("keeps a post's time of day when it is dropped on another day", () => {
    expect(toLocalInput(dropOnDay("2026-12-24", new Date(2026, 11, 3, 18, 30)))).toBe("2026-12-24T18:30");
    expect(toLocalInput(dropOnDay("2027-01-02"))).toBe("2027-01-02T10:00");
    expect(toLocalInput(atTime("2026-12-24", 690))).toBe("2026-12-24T11:30");
  });
});
