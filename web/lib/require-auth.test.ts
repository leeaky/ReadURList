/** Every server action refuses a caller without the password cookie, before the database. */
import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import { beforeEach, describe, it } from "node:test";
import { AUTH_COOKIE, siteToken } from "./auth.ts";

const fake = { cookie: undefined as string | undefined, set: [] as string[], db: 0 };
(globalThis as any).fake = fake;

const stubs: Record<string, string> = {
  "next/headers": `export async function cookies() {
    return {
      get: (name) => name === "${AUTH_COOKIE}" && fake.cookie ? { value: fake.cookie } : undefined,
      set: (name) => { fake.set.push(name); },
    };
  }`,
  "next/cache": "export function revalidatePath() {}",
  "next/server": "export class NextRequest {} export class NextResponse {}",
  "next/navigation": "export function redirect(to) { throw new Error('redirect ' + to); }",
  "@/lib/supabase": "export function supabaseAdmin() { fake.db++; throw new Error('database'); }",
};

registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier in stubs) {
      return { url: `data:text/javascript,${encodeURIComponent(stubs[specifier])}`, shortCircuit: true };
    }
    if (specifier.startsWith("@/")) {
      return nextResolve(new URL(`../${specifier.slice(2)}.ts`, import.meta.url).href, context);
    }
    if (specifier === "./lib/auth") {
      return nextResolve(`${specifier}.ts`, context);
    }
    return nextResolve(specifier, context);
  },
});

process.env.SITE_PASSWORD = "test-password";
const actions: Record<string, (...args: any[]) => Promise<unknown>> = await import("../app/actions.ts");
const { login } = await import("../app/login/actions.ts");
const { config } = await import("../middleware.ts");

function form(fields: Record<string, string>): FormData {
  const data = new FormData();
  for (const [name, value] of Object.entries(fields)) data.set(name, value);
  return data;
}

// Arguments that get each action as far as the database when nothing stops it.
const calls: Record<string, unknown[]> = {
  setReadState: [1, true],
  setSkipState: [1, true],
  finishItem: [1, false, null, form({})],
  editTakeaway: [1, null, form({ takeaway: "A takeaway." })],
  setBudget: ["60"],
  laterItem: [1],
  keepItem: [1],
  recordGoDeeper: [1],
  setItemKind: [1, "paper"],
  updateItemMetadata: [1, null, form({ title: "t", snapshot: "s", subject: "x", topics: "y" })],
  sendItemToUnfetched: [1, null, form({})],
  uploadPaperPdf: [1, null, form({ pdf_text: "Some text of a paper." })],
  nextForPaper: [1, "retry", null, form({})],
  releaseAllHeldPapers: [[1], null, form({})],
  submitArticleBody: [1, null, form({ body: "Text." })],
  deleteUnfetchedItem: [1, null, form({})],
  releaseHeldItem: [1, null, form({})],
  remapVocabulary: [null, form({ kind: "topic", from: "a", to: "b" })],
  bulkOrganize: [null, form({ op: "add-topics", ids: "1", topics: "a" })],
};

beforeEach(() => {
  fake.cookie = undefined;
  fake.set = [];
  fake.db = 0;
});

describe("server actions without the password cookie", () => {
  it("lists every action", () => {
    assert.deepEqual(Object.keys(actions).sort(), Object.keys(calls).sort());
  });

  for (const [name, args] of Object.entries(calls)) {
    for (const [who, cookie] of [["no cookie", undefined], ["a wrong cookie", "nope"]] as const) {
      it(`${name} refuses ${who}`, async () => {
        fake.cookie = cookie;
        await assert.rejects(async () => actions[name](...args), /Not signed in/);
        assert.equal(fake.db, 0);
      });
    }

    it(`${name} goes ahead when signed in`, async () => {
      fake.cookie = await siteToken("test-password");
      // Some actions throw the stub's error and some report it; either way they got there.
      await actions[name](...args).catch(() => {});
      assert.ok(fake.db > 0);
    });
  }

  it("refuses everyone when no password is configured", async () => {
    fake.cookie = await siteToken("test-password");
    delete process.env.SITE_PASSWORD;
    try {
      await assert.rejects(actions.setReadState(1, true), /Not signed in/);
      assert.equal(fake.db, 0);
    } finally {
      process.env.SITE_PASSWORD = "test-password";
    }
  });

  it("login still works without a cookie", async () => {
    await assert.rejects(login(form({ password: "test-password", next: "/all" })), /redirect \/all$/);
    assert.deepEqual(fake.set, [AUTH_COOKIE]);
  });
});

describe("the middleware matcher", () => {
  // Next anchors the pattern at both ends.
  const checked = (path: string) => new RegExp(`^${config.matcher[0]}$`).test(path);

  it("skips /login and nothing else that starts with it", () => {
    assert.equal(checked("/login"), false);
    for (const path of ["/loginx", "/login/x", "/login.json", "/", "/all"]) {
      assert.equal(checked(path), true, path);
    }
  });
});
