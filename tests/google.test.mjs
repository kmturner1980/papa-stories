import test from "node:test";
import assert from "node:assert/strict";
import * as drive from "../pages/google.mjs";
globalThis.location = new URL("https://example.org/docs/");
globalThis.document = {
  createElement: () => ({}),
  head: { append: (script) => script.onload() },
};
globalThis.window = {
  google: {
    accounts: {
      oauth2: {
        hasGrantedAllScopes: () => true,
        initTokenClient: (options) => {
          assert.equal(
            options.scope,
            "https://www.googleapis.com/auth/drive.file",
          );
          return {
            requestAccessToken: () =>
              options.callback({ access_token: "simulated", expires_in: 3600 }),
          };
        },
      },
    },
  },
};
test("personal Drive creates and updates only app files, restores archives and respects sign out", async () => {
  let uploads = 0;
  const dir = {
    owner: "owner",
    id: "abc",
    name: "Papa Stories - Family",
    cloud: true,
    provider: "google",
  };
  const id = "00000000-2222-3333-4444-555555555555";
  globalThis.fetch = async (url, options) => {
    if (url instanceof URL)
      return Response.json({ clientId: "123-test.apps.googleusercontent.com" });
    assert.equal(options.headers.Authorization, "Bearer simulated");
    if (url.includes("/about?"))
      return Response.json({ user: { permissionId: "owner" } });
    if (url.includes("/upload/")) {
      assert.equal(options.method, uploads ? "PATCH" : "POST");
      if (!uploads) assert.deepEqual(JSON.parse(options.body).parents, ["abc"]);
      else assert.match(url, /files\/existing/);
      return new Response(null, {
        headers: { Location: "https://www.googleapis.com/transfer" },
      });
    }
    if (url.endsWith("/transfer")) {
      assert.equal(await options.body.text(), "a story");
      uploads++;
      return Response.json({});
    }
    if (options.method === "POST") {
      assert.equal(JSON.parse(options.body).appProperties.papaStories, "book");
      return Response.json(dir);
    }
    if (url.includes("alt=media")) return new Response("backup");
    const q = new URL(url).searchParams.get("q");
    if (q.includes("appProperties")) return Response.json({ files: [] });
    assert.match(q, /'abc' in parents/);
    if (q.includes("name ="))
      return Response.json({ files: uploads ? [{ id: "existing" }] : [] });
    return Response.json({
      files: [{ name: "2026-12-25-" + id + ".zip", id: "zip" }],
    });
  };
  await drive.initialize();
  await drive.login();
  assert.deepEqual(await drive.newFolder("Family"), dir);
  await assert.rejects(
    drive.upload({ ...dir, owner: "another" }, "story.txt", new Blob()),
    /linked/,
  );
  for (let i = 0; i < 2; i++)
    await drive.upload(dir, "story.txt", new Blob(["a story"]));
  assert.equal(uploads, 2);
  assert.equal(
    await drive.pull(dir, new Set(), async (b) =>
      Number((await b.text()) === "backup"),
    ),
    1,
  );
  assert.equal(await drive.pull(dir, new Set([id]), () => assert.fail()), 0);
  drive.disconnect();
  assert.equal(drive.connected(dir), false);
});
