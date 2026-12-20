import { test } from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { runInNewContext } from "node:vm";

const read = (path) => readFile(new URL("../" + path, import.meta.url), "utf8");

test("published prompts include 32 Lessons & legacy questions and match the gift", async () => {
  const source = await read("public/prompts.js");
  assert.equal(await read("docs/prompts.js"), source);
  const window = {};
  runInNewContext(source, { window });
  const prompts = window.storyPrompts;
  assert.equal(new Set(prompts.map(([topic]) => topic)).size, 14);
  assert.equal(
    prompts.filter(([topic]) => topic === "Lessons & legacy").length,
    32,
  );
  assert.equal(new Set(prompts.map(([, q]) => q)).size, prompts.length);
  assert.ok(
    (await read("christmas/index.html")).includes(
      prompts.length + " questions",
    ),
  );
});
test("published library uses browser storage and portable backups without Google Drive or OneDrive", async () => {
  const bundle = await read("docs/app.js");
  assert.match(bundle, /papa-stories-v1/);
  assert.match(bundle, /Restore ZIP/);
  assert.match(bundle, /Download backup/);
  assert.doesNotMatch(
    bundle,
    /accounts\.google\.com|graph\.microsoft\.com|login\.microsoftonline\.com|googleapis\.com|sign in with (google|microsoft)|onedrive/i,
  );
});
