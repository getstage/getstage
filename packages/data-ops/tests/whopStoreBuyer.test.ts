import { expect, test } from "vitest";
import { convexTest } from "convex-test";
import { makeFunctionReference } from "convex/server";
import schema from "../convex/schema";

const modules = import.meta.glob("../convex/**/*.ts");
const findOrCreate = makeFunctionReference<"mutation">("billing:findOrCreateUserForEmail");

test("a Whop store buyer gets the Stage account of their email, or a new one", async () => {
  const t = convexTest(schema, modules);
  const existing = await t.run((ctx) => ctx.db.insert("users", { name: "Ada", email: "ada@example.com", plan: "free" }));
  expect(await t.mutation(findOrCreate, { email: "Ada@Example.com" })).toBe(existing);

  const created = await t.mutation(findOrCreate, { email: "new@example.com" });
  expect(await t.run((ctx) => ctx.db.get(created))).toMatchObject({ email: "new@example.com", plan: "free" });
  expect(await t.mutation(findOrCreate, { email: "new@example.com" })).toBe(created);
});
