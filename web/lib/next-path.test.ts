import assert from "node:assert/strict";
import { test } from "node:test";
import { safeNextPath } from "./next-path.ts";

test("keeps a path on this site", () => {
  for (const path of ["/", "/all", "/all?status=unread&length=long", "/unfetched#held"]) {
    assert.equal(safeNextPath(path), path);
  }
});

test("sends anything that could leave the site to /", () => {
  for (const next of [
    "",
    "all",
    "https://other-site.com",
    "//other-site.com",
    "///other-site.com",
    "/\\other-site.com",
    "\\\\other-site.com",
    "/all\\x",
    "/\t/other-site.com",
    "/\n/other-site.com",
    "/.//other-site.com",
    "/all/..//other-site.com",
    "/%2e//other-site.com",
    "/.//other-site.com;/../../login",
  ]) {
    assert.equal(safeNextPath(next), "/", JSON.stringify(next));
  }
});
