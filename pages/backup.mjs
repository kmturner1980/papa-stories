import { connect, library } from "./cloud.mjs";

export async function setupBackup({ db, stored, getBook, state, select }) {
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
  const owner = () => (user ? config.url + "/" + user.id : null);
  const account = () => library(client, user.id);
  function message(id, text) {
    if (getBook()?.id === id) state.textContent = text;
  }
  async function status() {
    const book = getBook();
    if (!book) return;
    const id = book.id,
      linked = await read(link(id));
    if (!linked) return message(id, "Saved in this browser only");
    if (linked !== owner()) return message(id, "Sign in to resume backups");
    for (const s of await stored(id)) {
      if ((await read(marker(linked, s))) !== s.version)
        return message(id, "Backup pending · open Cloud");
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
      throw Error("Sign in with the account linked to this book.");
    const api = account();
    await api.create(book);
    for (const s of await stored(book.id)) await send(s, identity);
    const remote = await api.list(book.id);
    for (const row of remote) {
      if (owner() !== identity) throw Error("Account changed. Sign in again.");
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
  async function open(modal, refresh, enterBook) {
    const book = getBook(),
      identity = owner();
    const linked = book && (await read(link(book.id)));
    const active = linked && identity === linked;
    modal(
      "Private cloud backup",
      !user
        ? '<h2>Sign in to your library</h2><form id="cloud-form"><label>Email<input type="email" autocomplete="username" required></label><label>Password<input type="password" autocomplete="current-password" required></label><button class="primary">Sign in</button></form><p>Use the email and password set up for your family library. Your local stories stay on this device.</p><p role="status" id="cloud-result"></p>'
        : '<h2>Your private library</h2><p id="account"></p>' +
            (book
              ? active
                ? '<p>New recordings and edits in this book back up automatically. Sync to retry uploads and load stories from another device.</p><button id="sync" class="primary">Sync this book</button><button id="disable">Pause backups</button>'
                : linked
                  ? "<p>Sign in to this book’s original account to sync it.</p>"
                  : '<p>Upload this book’s existing chapters and automatically back up new recordings and edits?</p><button id="enable" class="primary">Back up this book</button>'
              : "") +
            '<button id="list" class="outline">Open a cloud book</button><div id="cloud-books"></div><p class="small">Use a trusted device. Signing out leaves downloaded books and recordings in this browser. Deleting a local chapter keeps its cloud backup.</p><button id="logout">Sign out</button><p role="status" id="cloud-result"></p>',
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
    if (!user) {
      document.querySelector("#cloud-form").onsubmit = (e) => {
        e.preventDefault();
        const [email, password] = e.target.elements;
        run(async () => {
          const response = await client.auth.signInWithPassword({
            email: email.value.trim(),
            password: password.value,
          });
          password.value = "";
          if (response.error) throw response.error;
          user = response.data.user;
          await open(modal, refresh, enterBook);
        });
      };
      return;
    }
    document.querySelector("#account").textContent =
      user.email + (book ? " · " + book.title : "");
    const bind = (selector, fn) => {
      const el = document.querySelector(selector);
      if (el) el.onclick = () => run(fn);
    };
    const reload = () => open(modal, refresh, enterBook);
    bind("#logout", async () => {
      const { error } = await client.auth.signOut({ scope: "local" });
      if (error) throw error;
      user = null;
      await reload();
    });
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
  return { open, changed, status };
}
