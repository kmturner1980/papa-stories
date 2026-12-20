import test from "node:test";
import assert from "node:assert/strict";
import { build } from "esbuild";
import { readFile } from "node:fs/promises";

const source = await readFile("pages/drive.js", "utf8");
const result = await build({
  stdin: { contents: source },
  bundle: true,
  write: false,
  format: "esm",
  plugins: [
    {
      name: "test-auth",
      setup(b) {
        b.onResolve({ filter: /^@azure\/msal-browser$/ }, () => ({
          path: "msal",
          namespace: "test",
        }));
        b.onLoad({ filter: /.*/, namespace: "test" }, () => ({
          contents: `
    export class PublicClientApplication{
      constructor(options){globalThis.authOptions=options.auth}
      initialize(){}
      loginRedirect(request){globalThis.loginRequest=request}
      clearCache(){globalThis.cleared=true}
      setActiveAccount(user){this.user=user}
      handleRedirectPromise(){}
      getActiveAccount(){return this.user===null?null:{homeAccountId:'test-account'}}
      acquireTokenSilent(){return {accessToken:'test-only'}}
    }`,
        }));
      },
    },
  ],
});
const appId = "11111111-2222-3333-4444-555555555555";
globalThis.fetch = async (url) => {
  assert.equal(url.href, "https://example.com/docs/microsoft.json");
  return Response.json({ clientId: appId });
};
globalThis.location = new URL("https://example.com/docs/");
const drive = await import(
  "data:text/javascript;base64," +
    Buffer.from(result.outputFiles[0].text).toString("base64")
);
await drive.initialize();
test("sign-in uses the single site registration and requests only the app folder", async () => {
  assert.equal(drive.configured(), true);
  assert.equal(globalThis.authOptions.clientId, appId);
  assert.equal(globalThis.authOptions.redirectUri, "https://example.com/docs/");
  assert.equal(
    globalThis.authOptions.authority,
    "https://login.microsoftonline.com/consumers",
  );
  await drive.login();
  assert.deepEqual(globalThis.loginRequest.scopes, [
    "Files.ReadWrite.AppFolder",
  ]);
});
const dir = { id: "test-folder", owner: "test-account" };
test("large uploads stop on interruption and retry all bytes without exposing Graph credentials", async () => {
  const audio = new Blob([new Uint8Array(7 * 1024 * 1024 + 17)]);
  let offset = 0,
    fail = true,
    sessions = 0;
  globalThis.fetch = async (url, options) => {
    if (url.startsWith("https://graph.microsoft.com/")) {
      assert.match(url, /createUploadSession$/);
      assert.equal(options.headers.Authorization, "Bearer test-only");
      offset = 0;
      sessions++;
      return Response.json({ uploadUrl: "https://example.org/upload" });
    }
    assert.equal(url, "https://example.org/upload");
    assert.equal(options.headers.Authorization, undefined);
    const end = offset + options.body.size;
    assert.equal(
      options.headers["Content-Range"],
      "bytes " + offset + "-" + (end - 1) + "/" + audio.size,
    );
    if (offset && fail) return new Response(null, { status: 503 });
    if (end < audio.size) assert.equal(options.body.size % (320 * 1024), 0);
    offset = end;
    return new Response(null, { status: end === audio.size ? 201 : 202 });
  };
  await assert.rejects(drive.upload(dir, "story.webm", audio), /interrupted/);
  fail = false;
  await drive.upload(dir, "story.webm", audio);
  assert.equal(offset, audio.size);
  assert.equal(sessions, 2);
});
test("another account cannot receive a book upload", async () => {
  await assert.rejects(
    drive.upload({ ...dir, owner: "other" }, "story.txt", new Blob(["hello"])),
    /linked/,
  );
});
test("load only missing ZIP chapters", async () => {
  const id = "cb7a63ec-cbb1-4a8e-9ccd-f9f380c61436";
  globalThis.fetch = async (url, options) => {
    if (url === "https://example.org/zip") {
      assert.equal(options, undefined);
      return new Response("archive");
    }
    return Response.json({
      value: [
        { name: "2026-05-05-" + id + ".zip" },
        { name: "notes.txt" },
        {
          name: "2026-05-05-new.zip",
          "@microsoft.graph.downloadUrl": "https://example.org/zip",
        },
      ],
    });
  };
  const count = await drive.pull(dir, new Set([id]), async (blob) => {
    assert.equal(await blob.text(), "archive");
    return 1;
  });
  assert.equal(count, 1);
});

test("signing out clears the active account and prevents further uploads", async () => {
  await drive.disconnect();
  assert.equal(globalThis.cleared, true);
  assert.equal(drive.account(), undefined);
  await assert.rejects(
    drive.upload(dir, "voice.mp3", new Blob(["test"])),
    /linked/,
  );
});
