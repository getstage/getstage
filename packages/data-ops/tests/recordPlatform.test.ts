import { expect, test } from "vitest";
import { convexTest } from "convex-test";
import { makeFunctionReference } from "convex/server";
import schema from "../convex/schema";

const modules = import.meta.glob("../convex/**/*.ts");
const recordPlatform = makeFunctionReference<"mutation">("emails:recordPlatform");
const getSendContext = makeFunctionReference<"query">("emails:getSendContext");

test("the download reminder knows who has a Mac: unknown counts as Mac, and once a Mac stays a Mac", async () => {
  const t = convexTest(schema, modules);
  const userId = await t.run((ctx) => ctx.db.insert("users", { name: "Ada", email: "ada@example.com", plan: "free" }));
  const emailId = await t.run((ctx) =>
    ctx.db.insert("scheduledEmails", {
      userId, flow: "trial", template: "download_reminder", status: "pending", runAt: 0, createdAt: 0, updatedAt: 0,
    } as never),
  );
  const ada = t.withIdentity({ subject: `${userId}|session` });
  const isMac = async () => (await t.query(getSendContext, { emailId })).user.isMac;

  expect(await isMac()).toBe(true);
  await ada.mutation(recordPlatform, { isMac: false });
  expect(await isMac()).toBe(false);
  await ada.mutation(recordPlatform, { isMac: true });
  await ada.mutation(recordPlatform, { isMac: false });
  expect(await isMac()).toBe(true);
});
