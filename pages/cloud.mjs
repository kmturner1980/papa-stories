import { createClient } from "@supabase/supabase-js";

export function connect({ url, publishableKey }) {
  if (
    !/^https:\/\/[a-z0-9]+\.supabase\.co$/.test(url) ||
    !/^sb_publishable_[\w-]+$/.test(publishableKey)
  )
    return null;
  return createClient(url, publishableKey, {
    auth: { detectSessionInUrl: false },
  });
}
async function data(request) {
  const { data, error } = await request;
  if (error) throw error;
  return data;
}
export const parts = 5 * 1024 * 1024;
export function library(client, owner) {
  const bucket = client.storage.from("papa-audio");
  const books = () => client.from("papa_books");
  const chapters = () => client.from("papa_chapters");
  const rows = (id) =>
    chapters().select("*").eq("owner_id", owner).eq("book_id", id);
  const path = (book, id, i) => [owner, book, id, i].join("/");
  async function list(book) {
    const all = [];
    for (;;) {
      const page = await data(
        rows(book)
          .order("id")
          .range(all.length, all.length + 99),
      );
      all.push(...page);
      if (page.length < 100) return all;
    }
  }
  async function save(story, base) {
    const { bookId, id, audio, version } = story;
    const row = {
      owner_id: owner,
      book_id: bookId,
      id,
      version,
      created_at: story.created,
      title: story.title,
      transcript: story.text,
      question: story.question || "",
      session_id: story.session || "",
      cover: story.cover,
      duration: story.duration,
      mime: story.mime,
      audio_bytes: audio.size,
    };
    if (!base) {
      const existing = await data(rows(bookId).eq("id", id).maybeSingle());
      if (existing?.version === version) return;
      if (existing)
        throw Error(
          "There is another copy of this chapter. Download a ZIP before recovering it.",
        );
      for (let start = 0; start < audio.size; start += parts) {
        const key = path(bookId, id, start / parts);
        const part = audio.slice(start, start + parts);
        const result = await bucket.upload(key, part, {
          contentType: "application/octet-stream",
          upsert: false,
        });
        if (result.error) {
          // A previous interrupted save may already have written this immutable part.
          if (
            String(result.error.statusCode) !== "409" &&
            result.error.error !== "Duplicate"
          )
            throw result.error;
          const previous = await data(bucket.download(key));
          const a = new Uint8Array(await previous.arrayBuffer()),
            b = new Uint8Array(await part.arrayBuffer());
          if (a.length !== b.length || !a.every((v, i) => v === b[i]))
            throw Error("Recording differs from an existing backup.");
        }
      }
      await data(chapters().insert(row));
      return;
    }
    // Never silently replace a newer transcript from another device.
    const updated = await data(
      chapters()
        .update(row)
        .eq("owner_id", owner)
        .eq("book_id", bookId)
        .eq("id", id)
        .eq("version", base)
        .select("version"),
    );
    if (!updated.length) {
      const latest = await data(rows(bookId).eq("id", id).maybeSingle());
      if (latest?.version !== version)
        throw Error(
          "This chapter changed elsewhere. Save a ZIP before reconciling edits.",
        );
    }
  }
  async function download(row) {
    if (
      row.owner_id !== owner ||
      !/^([0-9a-f-]{36}|original)$/.test(row.book_id) ||
      !/^([0-9a-f-]{36})$/.test(row.id) ||
      !/^(audio|video)\/[\w.+-]+$/.test(row.mime) ||
      !Number.isInteger(row.audio_bytes) ||
      row.audio_bytes < 1 ||
      row.audio_bytes > 250 * 1024 ** 2
    )
      throw Error("Invalid recording metadata.");
    const files = [];
    for (let i = 0; i * parts < row.audio_bytes; i++)
      files.push(await data(bucket.download(path(row.book_id, row.id, i))));
    const audio = new Blob(files, { type: row.mime });
    if (audio.size !== row.audio_bytes)
      throw Error("Incomplete recording. Retry the download.");
    return {
      id: row.id,
      bookId: row.book_id,
      created: row.created_at,
      title: row.title,
      text: row.transcript,
      question: row.question,
      session: row.session_id,
      cover: row.cover,
      duration: row.duration,
      mime: row.mime,
      version: row.version,
      audio,
      status: row.transcript ? "ready" : "failed",
    };
  }
  return {
    books: () =>
      data(books().select("id,title").eq("owner_id", owner).order("title")),
    create: (book) =>
      data(
        books().upsert(
          { id: book.id, title: book.title, owner_id: owner },
          { ignoreDuplicates: true },
        ),
      ),
    save,
    download,
    list,
  };
}
