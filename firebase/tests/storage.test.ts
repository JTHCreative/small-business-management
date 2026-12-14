import { afterAll, beforeAll, describe, it } from "vitest";
import { assertFails, assertSucceeds, type RulesTestEnvironment } from "@firebase/rules-unit-testing";
import { deleteObject, getBytes, ref, uploadBytes } from "firebase/storage";
import { A, B, OWNER_A, OWNER_B, STAFF_A, STRANGER, VIEWER_A, createEnv, seedFixtures } from "./helpers";

let env: RulesTestEnvironment;
const as = (uid: string) => env.authenticatedContext(uid).storage();
const anon = () => env.unauthenticatedContext().storage();
const bytes = (n: number) => new Uint8Array(n);
const MB = 1024 * 1024;
const png = { contentType: "image/png" };
const pdf = { contentType: "application/pdf" };

beforeAll(async () => {
  env = await createEnv();
  await env.clearFirestore();
  await env.clearStorage();
  await seedFixtures(env);
  await env.withSecurityRulesDisabled(async (ctx) => {
    const s = ctx.storage();
    for (const b of [A, B]) {
      await uploadBytes(ref(s, `businesses/${b}/media/seed.png`), bytes(8), png);
      await uploadBytes(ref(s, `businesses/${b}/legal/seed.pdf`), bytes(8), pdf);
      await uploadBytes(ref(s, `businesses/${b}/brand/logo.png`), bytes(8), png);
    }
    await uploadBytes(ref(s, `businesses/${A}/assistant/${OWNER_A}/note.pdf`), bytes(8), pdf);
  });
});
afterAll(async () => { await env.cleanup(); });

describe("9. storage", () => {
  it("signed-out users can read and write nothing", async () => {
    await assertFails(getBytes(ref(anon(), `businesses/${A}/media/seed.png`)));
    await assertFails(uploadBytes(ref(anon(), `businesses/${A}/media/x.png`), bytes(8), png));
  });
  it("denies reads and uploads into another business", async () => {
    for (const who of [OWNER_A, STAFF_A, STRANGER]) {
      await assertFails(getBytes(ref(as(who), `businesses/${B}/media/seed.png`)));
      await assertFails(getBytes(ref(as(who), `businesses/${B}/legal/seed.pdf`)));
      await assertFails(uploadBytes(ref(as(who), `businesses/${B}/media/x.png`), bytes(8), png));
      await assertFails(uploadBytes(ref(as(who), `businesses/${B}/products/x.png`), bytes(8), png));
      await assertFails(deleteObject(ref(as(who), `businesses/${B}/media/seed.png`)));
    }
    await assertFails(getBytes(ref(as(OWNER_B), `businesses/${A}/legal/seed.pdf`)));
  });
  it("lets staff upload allowed files", async () => {
    await assertSucceeds(uploadBytes(ref(as(STAFF_A), `businesses/${A}/media/ok.png`), bytes(1024), png));
    await assertSucceeds(uploadBytes(ref(as(STAFF_A), `businesses/${A}/media/ok.pdf`), bytes(1024), pdf));
    await assertSucceeds(uploadBytes(ref(as(STAFF_A), `businesses/${A}/media/ok.mp4`), bytes(1024), { contentType: "video/mp4" }));
    await assertSucceeds(uploadBytes(ref(as(STAFF_A), `businesses/${A}/products/p1/front.webp`), bytes(1024), { contentType: "image/webp" }));
    await assertSucceeds(getBytes(ref(as(VIEWER_A), `businesses/${A}/media/seed.png`)));
  });
  it("denies viewer uploads and deletes", async () => {
    await assertFails(uploadBytes(ref(as(VIEWER_A), `businesses/${A}/media/v.png`), bytes(8), png));
    await assertFails(uploadBytes(ref(as(VIEWER_A), `businesses/${A}/products/v.png`), bytes(8), png));
    await assertFails(uploadBytes(ref(as(VIEWER_A), `businesses/${A}/brand/v.png`), bytes(8), png));
    await assertFails(deleteObject(ref(as(VIEWER_A), `businesses/${A}/media/seed.png`)));
  });
  it("denies wrong file types", async () => {
    const s = as(STAFF_A);
    await assertFails(uploadBytes(ref(s, `businesses/${A}/media/x.exe`), bytes(8), { contentType: "application/x-msdownload" }));
    await assertFails(uploadBytes(ref(s, `businesses/${A}/media/x.html`), bytes(8), { contentType: "text/html" }));
    await assertFails(uploadBytes(ref(s, `businesses/${A}/media/x.zip`), bytes(8), { contentType: "application/zip" }));
    await assertFails(uploadBytes(ref(s, `businesses/${A}/products/x.pdf`), bytes(8), pdf));
    await assertFails(uploadBytes(ref(s, `businesses/${A}/products/x.mp4`), bytes(8), { contentType: "video/mp4" }));
  });
  it("denies oversized files", async () => {
    const s = as(STAFF_A);
    await assertFails(uploadBytes(ref(s, `businesses/${A}/media/big.png`), bytes(15 * MB + 1), png));
    await assertFails(uploadBytes(ref(s, `businesses/${A}/media/big.pdf`), bytes(25 * MB + 1), pdf));
    await assertSucceeds(uploadBytes(ref(s, `businesses/${A}/media/edge.png`), bytes(15 * MB), png));
  });
  it("keeps legal files to staff and owner, owner-written", async () => {
    await assertFails(getBytes(ref(as(VIEWER_A), `businesses/${A}/legal/seed.pdf`)));
    await assertSucceeds(getBytes(ref(as(STAFF_A), `businesses/${A}/legal/seed.pdf`)));
    await assertFails(uploadBytes(ref(as(STAFF_A), `businesses/${A}/legal/x.pdf`), bytes(8), pdf));
    await assertSucceeds(uploadBytes(ref(as(OWNER_A), `businesses/${A}/legal/x.pdf`), bytes(8), pdf));
    await assertFails(deleteObject(ref(as(STAFF_A), `businesses/${A}/legal/seed.pdf`)));
  });
  it("keeps assistant attachments private to the person", async () => {
    await assertSucceeds(getBytes(ref(as(OWNER_A), `businesses/${A}/assistant/${OWNER_A}/note.pdf`)));
    await assertFails(getBytes(ref(as(STAFF_A), `businesses/${A}/assistant/${OWNER_A}/note.pdf`)));
    await assertSucceeds(uploadBytes(ref(as(STAFF_A), `businesses/${A}/assistant/${STAFF_A}/a.png`), bytes(8), png));
    await assertFails(uploadBytes(ref(as(STAFF_A), `businesses/${A}/assistant/${OWNER_A}/a.png`), bytes(8), png));
  });
  it("denies paths outside the layout", async () => {
    await assertFails(uploadBytes(ref(as(OWNER_A), `businesses/${A}/other/x.png`), bytes(8), png));
    await assertFails(uploadBytes(ref(as(OWNER_A), `x.png`), bytes(8), png));
    await assertFails(uploadBytes(ref(as(OWNER_A), `businesses/${A}/x.png`), bytes(8), png));
  });
});
