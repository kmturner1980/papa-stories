import { connect, library } from "./cloud.mjs";

export async function setupBackup({ db, stored, getBook, state, select }) {
  const code = new URLSearchParams(location.hash.slice(1)).get("family");
  if (code) history.replaceState(null, "", location.pathname + location.search);
  const settings = await db;
  const config = await fetch("supabase.json", {
    cache: "no-store",
    signal: AbortSignal.timeout(7000),
  }).then((r) => r.json());
  const client = connect(config);
  if (!client) return null;
  let user = (await client.auth.getSession()).data.session?.user;
  let queue = Promise.resolve();
  const read = (key) => settings.get("settings", key);
  const put = (key, value) => settings.put("settings", value, key);
  const link = (id) => "backup-book-" + id;
  const marker = (owner, s) => ["backup", owner, s.bookId, s.id].join(":");
  let family, issue;
  const cacheKey = () => "family:" + config.url + "/" + user.id;
  try {
    if (code && !user) {
      const response = await client.auth.signInAnonymously();
      if (response.error) throw response.error;
      user = response.data.user;
    }
    if (user) {
      if (!code) family = await read(cacheKey());
      if (!family) {
        const response = await (code
          ? client.rpc("papa_pair", { code })
          : client.rpc("papa_owner"));
        if (response.error) throw response.error;
        family = response.data;
        if (family) await put(cacheKey(), family);
      }
    }
  } catch {
    issue =
      "Family connection failed. Check your connection and reopen the private link.";
  }
  if (!family && !issue) return null;
  const pairedUser = user?.id;
  const owner = () =>
    family && user?.id === pairedUser ? config.url + "/" + family : null;
  const account = () => library(client, family);
  function message(id, text) {
    if (getBook()?.id === id) state.textContent = text;
  }
  async function status() {
    const book = getBook();
    if (!book) return;
    const id = book.id,
      linked = await read(link(id));
    if (!linked) return message(id, issue || "Saved in this browser only");
    if (linked !== owner()) return message(id, "Reopen your family link");
    const chapters = await stored(id);
    if (!chapters.length) return message(id, "Automatic backup on");
    for (const s of chapters) {
      if ((await read(marker(linked, s))) !== s.version)
        return message(id, "Backup pending");
    }
    message(id, "Backed up");
  }
  client.auth.onAuthStateChange((_event, session) => {
    user = session?.user;
    void status();
  });
  function enqueue(task) {
    const result = queue.then(task);
    queue = result.catch(() => {});
    return result;
  }
  async function send(s, identity) {
    if (
      !identity ||
      owner() !== identity ||
      (await read(link(s.bookId))) !== identity
    )
      return;
    const key = marker(identity, s);
    const base = await read(key);
    if (base === s.version) return;
    message(s.bookId, "Backing up…");
    const api = account();
    const book = await read("book-" + s.bookId);
    await api.create(book);
    await api.save(s, base);
    await put(key, s.version);
  }
  function changed(s) {
    const identity = owner();
    if (identity) message(s.bookId, "Checking backup…");
    enqueue(async () => {
      const latest = await settings.get("stories", s.id);
      if (latest?.version === s.version) await send(latest, identity);
      await status();
    }).catch(() => message(s.bookId, "Backup incomplete · open Cloud"));
  }
  async function sync(book) {
    const identity = owner();
    if (!identity || (await read(link(book.id))) !== identity)
      throw Error("Reopen the family link for this book.");
    const api = account();
    await api.create(book);
    for (const s of await stored(book.id)) await send(s, identity);
    const remote = await api.list(book.id);
    for (const row of remote) {
      if (owner() !== identity)
        throw Error("Library changed. Reopen your family link.");
      const local = await settings.get("stories", row.id);
      const key = marker(identity, { bookId: book.id, id: row.id });
      if (local?.bookId !== book.id && local)
        throw Error(
          "A recording with this ID already belongs to another local book.",
        );
      if (local?.version !== row.version) {
        const base = await read(key);
        if (local && base !== local.version)
          throw Error("There are unsaved local edits. Save a ZIP first.");
        const recovered = await api.download(row);
        const tx = settings.transaction(["stories", "settings"], "readwrite");
        const latest = await tx.objectStore("stories").get(row.id);
        if (latest?.version !== local?.version || owner() !== identity)
          throw Error("Library changed. Please retry.");
        await tx.objectStore("stories").put(recovered);
        await tx.objectStore("settings").put(row.version, key);
        await tx.done;
      } else await put(key, row.version);
    }
    await status();
  }
  // Retry pending pushes without downloading over local edits or restoring local deletions.
  function retry() {
    const identity = owner();
    if (!identity) return;
    enqueue(async () => {
      for (const book of await settings.getAll("settings")) {
        if (
          book?.kind !== "story-book" ||
          (await read(link(book.id))) !== identity
        )
          continue;
        for (const story of await stored(book.id)) {
          try {
            await send(story, identity);
          } catch {
            message(book.id, "Backup incomplete · open Cloud");
          }
        }
      }
      await status();
    }).catch(() => message(getBook()?.id, "Backup incomplete · open Cloud"));
  }
  async function created(id) {
    if (owner()) await put(link(id), owner());
  }
  window.addEventListener("online", retry);
  document.addEventListener("visibilitychange", () => {
    if (!document.hidden) retry();
  });
  retry();
  async function open(modal, refresh, enterBook) {
    const book = getBook(),
      identity = owner();
    const linked = book && (await read(link(book.id)));
    const active = linked && identity === linked;
    if (!identity) {
      modal(
        "Family backup",
        "<h2>Saved locally</h2><p>Check your connection and reopen the private family link on this device.</p>",
      );
      return;
    }
    modal(
      "Private cloud backup",
      "<h2>Your family library</h2><p>New books on this device back up automatically. Anyone with your private family link can open and edit these books.</p>" +
        (book
          ? active
            ? '<p>New recordings and edits in this book back up automatically. Sync to retry uploads and load stories from another device.</p><button id="sync" class="primary">Sync this book</button><button id="disable">Pause backups</button>'
            : linked
              ? "<p>This book belongs to another library.</p>"
              : '<p>Upload this book’s existing chapters and automatically back up new recordings and edits?</p><button id="enable" class="primary">Back up this book</button>'
          : "") +
        '<button id="list" class="outline">Open a cloud book</button><div id="cloud-books"></div><p class="small">Use a trusted device. Downloaded books stay in this browser. Deleting a local chapter keeps its cloud backup.</p><p role="status" id="cloud-result"></p>',
    );
    const result = document.querySelector("#cloud-result");
    async function run(task) {
      const buttons = [...document.querySelectorAll("#panel button")];
      buttons.forEach((b) => (b.disabled = true));
      result.textContent = "Please wait…";
      try {
        result.textContent = (await task()) || "";
      } catch (e) {
        result.textContent =
          e.message || "Unable to reach cloud storage. Try again.";
        await status();
      } finally {
        buttons.forEach((b) => (b.disabled = false));
      }
    }
    const bind = (selector, fn) => {
      const el = document.querySelector(selector);
      if (el) el.onclick = () => run(fn);
    };
    const reload = () => open(modal, refresh, enterBook);
    bind("#disable", async () => {
      await settings.delete("settings", link(book.id));
      await status();
      await reload();
    });
    async function synchronize() {
      await enqueue(() => sync(book));
      await refresh();
      return "Sync complete.";
    }
    bind("#enable", async () => {
      if (identity !== owner())
        throw Error("Account changed. Please reopen Cloud.");
      await put(link(book.id), identity);
      try {
        await synchronize();
      } catch (error) {
        await reload();
        document.querySelector("#cloud-result").textContent =
          error.message || "Backup incomplete. Retry sync.";
        return;
      }
      await reload();
      document.querySelector("#cloud-result").textContent = "Sync complete.";
    });
    bind("#sync", synchronize);
    bind("#list", async () => {
      const list = await account().books();
      const container = document.querySelector("#cloud-books");
      container.replaceChildren();
      for (const item of list) {
        const button = document.createElement("button");
        button.textContent = item.title;
        container.append(button);
        button.onclick = () =>
          run(async () => {
            if (identity !== owner())
              throw Error("Account changed. Please reopen Cloud.");
            const existing = await read("book-" + item.id);
            if (existing && (await read(link(item.id))) !== identity)
              throw Error(
                "This book already exists locally. Enable backup from that book to sync.",
              );
            if (!existing) {
              await put("book-" + item.id, { kind: "story-book", ...item });
              await put(link(item.id), identity);
            }
            await enqueue(() => sync(item));
            await select(item.id);
            await enterBook();
          });
      }
      return list.length
        ? "Choose a book to sync to this device."
        : "No books backed up yet.";
    });
  }
  return {
    open,
    changed,
    status,
    created,
    retry,
    get active() {
      return !!owner();
    },
    issue,
  };
}
