import test from "node:test";
import { readFile } from "node:fs/promises";
import assert from "node:assert/strict";
import { PGlite } from "@electric-sql/pglite";
import { connect, library, parts } from "../pages/cloud.mjs";

const a = "10000000-0000-4000-a000-000000000001",
  b = "20000000-0000-4000-a000-000000000002";
test("anonymous requests and other accounts cannot read or write a private library", async (t) => {
  const db = new PGlite();
  t.after(() => db.close());
  await db.exec(`
 create role authenticated;
 create role anon;
 create schema auth;
 create schema storage;
 create table auth.users(id uuid primary key);
 insert into auth.users values ('${a}'),('${b}');
 create function auth.uid() returns uuid language sql as $$ select current_setting('request.jwt.claim.sub', true)::uuid $$;
 create table storage.buckets(id text primary key,name text,public boolean,file_size_limit integer);
 create table storage.objects(bucket_id text,name text);
 alter table storage.objects enable row level security;
 grant usage on schema auth,storage to anon,authenticated;
 grant all on storage.objects to anon,authenticated;
 `);
  const setup = await readFile("supabase/setup.sql", "utf8");
  await db.exec(setup);
  await db.exec(setup);
  assert.equal(
    (await db.query("select public from storage.buckets where id='papa-audio'"))
      .rows[0].public,
    false,
  );
  const code = (await db.query("select invite from papa_private.family"))
    .rows[0].invite;
  await db.exec(
    `update papa_private.family set owner_id='${a}'; set role authenticated;set request.jwt.claim.sub='${a}';select papa_pair('${code}'); reset role;`,
  );
  await db.exec(`set role authenticated;set request.jwt.claim.sub='${a}';
 insert into public.papa_books values ('${a}','original','My book') on conflict do nothing;
 insert into public.papa_chapters values ('${a}','original','${a}','${b}',now(),'My story','Text','','',1,30,'audio/webm',5);
 insert into storage.objects values ('papa-audio','${a}/original/${a}/0');`);
  for (const table of ["papa_books", "papa_chapters", "storage.objects"])
    assert.equal((await db.query("select * from " + table)).rows.length, 1);
  await db.exec(`set request.jwt.claim.sub='${b}'`);
  for (const table of ["papa_books", "papa_chapters", "storage.objects"])
    assert.equal((await db.query("select * from " + table)).rows.length, 0);
  assert.equal(
    (await db.query("update papa_chapters set title='other' returning *")).rows
      .length,
    0,
  );
  await assert.rejects(
    db.exec(`insert into papa_books values ('${a}','${a}','No')`),
    /row-level security/,
  );
  await assert.rejects(
    db.exec(
      `insert into storage.objects values ('papa-audio','${a}/original/${a}/0')`,
    ),
    /row-level security/,
  );
  await assert.rejects(
    db.query("select invite from papa_private.family"),
    /permission denied/,
  );
  await assert.rejects(
    db.query(`select papa_pair('${b}')`),
    /Invalid family link/,
  );
  await assert.rejects(
    db.exec(`insert into papa_books values ('${b}','original','No')`),
    /row-level security/,
  );
  await db.exec(`select papa_pair('${code}')`);
  for (const table of ["papa_books", "papa_chapters", "storage.objects"])
    assert.equal((await db.query("select * from " + table)).rows.length, 1);
  await db.exec("reset role;set role anon");
  await assert.rejects(
    db.query(`select papa_pair('${code}')`),
    /permission denied/,
  );
  await assert.rejects(
    db.query("select * from papa_chapters"),
    /permission denied/,
  );
  assert.equal(
    (await db.query("select * from storage.objects")).rows.length,
    0,
  );
});
test("empty or privileged credentials cannot activate the browser client", () => {
  for (const publishableKey of ["", "sb_secret_example"])
    assert.equal(
      connect({ url: "https://example.supabase.co", publishableKey }),
      null,
    );
});
test("interrupted audio backup retries safely and reassembles exact recording", async () => {
  const files = new Map();
  let row,
    fail = true;
  const client = {
    storage: {
      from: () => ({
        upload: async (key, blob) => {
          if (files.has(key)) return { error: { statusCode: "409" } };
          if (fail && files.size) throw Error("interrupted");
          files.set(key, blob);
          return { data: {} };
        },
        download: async (key) => ({ data: files.get(key) }),
      }),
    },
    from: () => ({
      select() {
        return this;
      },
      eq() {
        return this;
      },
      maybeSingle() {
        return { data: row };
      },
      insert(r) {
        row = r;
        return { data: null };
      },
    }),
  };
  const api = library(client, a);
  const audio = new Blob([new Uint8Array(parts).fill(17), "more"]);
  const story = {
    id: b,
    version: a,
    bookId: "original",
    audio,
    mime: "audio/webm",
    text: "Hello",
  };
  await assert.rejects(api.save(story), /interrupted/);
  assert.equal(row, undefined);
  fail = false;
  await api.save(story);
  assert.equal(files.size, 2);
  const restored = await api.download(row);
  assert.deepEqual(
    await restored.audio.arrayBuffer(),
    await audio.arrayBuffer(),
  );
  assert.equal(restored.text, "Hello");
  await assert.rejects(api.download({ ...row, owner_id: b }), /Invalid/);
});
