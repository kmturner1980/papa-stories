import * as googleDrive from "./google.mjs";
const provider = (dir) => (dir?.provider === "google" ? googleDrive : drive);
const providerName = (dir) =>
  dir?.provider === "google" ? "Google Drive" : "OneDrive";
import * as drive from "./drive.js";
import { openDB } from "idb";
import { zipSync, unzipSync, strToU8, strFromU8 } from "fflate";
import { Document, HeadingLevel, Packer, Paragraph } from "docx";

const db = openDB("papa-stories-v1", 1, {
  upgrade(db) {
    db.createObjectStore("stories", { keyPath: "id" });
    db.createObjectStore("settings");
  },
});
const state = document.querySelector("#state");
let current;
const books = async () =>
  (await (await db).getAll("settings")).filter((x) => x?.kind === "story-book");
const stored = async (id = current?.id) =>
  (await (await db).getAll("stories")).filter((s) => s.bookId === id);
const folder = async (id = current?.id) =>
  (await db).get("settings", "folder-" + id);
async function select(id) {
  const database = await db;
  current = await database.get("settings", "book-" + id);
  await database.put("settings", id, "current-book");
  await showStatus();
}
async function create(title, dir, id = crypto.randomUUID()) {
  const database = await db;
  const chapters = await stored(id);
  const tx = database.transaction("settings", "readwrite");
  await tx.store.put({ kind: "story-book", id, title }, "book-" + id);
  if (dir) {
    const previous = await tx.store.get("folder-" + id);
    if (
      !previous?.cloud ||
      previous.id !== dir.id ||
      previous.owner !== dir.owner ||
      previous.provider !== dir.provider
    ) {
      for (const chapter of chapters)
        await tx.store.delete("saved-" + chapter.id);
    }
    await tx.store.put(dir, "folder-" + id);
  }
  await tx.done;
  await select(id);
}
async function init() {
  try {
    await Promise.all([
      drive.initialize(),
      googleDrive.initialize().catch(() => {}),
    ]);
  } catch {
    state.textContent = "Microsoft sign-in interrupted. Please reconnect.";
  }
  const database = await db;
  const old = (await database.getAll("stories")).filter((s) => !s.bookId);
  if (old.length) {
    await create(
      "Papa’s Stories",
      await database.get("settings", "folder"),
      "original",
    );
    const tx = database.transaction("stories", "readwrite");
    for (const s of old) await tx.store.put({ ...s, bookId: "original" });
    await tx.done;
  }
  const id = await database.get("settings", "current-book");
  if (id) await select(id);
}
const running = new Set();
let queue = Promise.resolve(),
  worker;
function speech(buffer) {
  worker ??= new Worker("worker.js", { type: "module" });
  return new Promise((resolve, reject) => {
    const timeout = setTimeout(fail, 30 * 60 * 1000);
    function fail() {
      clearTimeout(timeout);
      worker.terminate();
      worker = null;
      reject(Error("Transcription unavailable"));
    }
    worker.onerror = fail;
    worker.onmessage = ({ data }) => {
      clearTimeout(timeout);
      if (data.error) fail();
      else resolve(data.text);
    };
    worker.postMessage(buffer, [buffer.buffer]);
  });
}
async function transcribe(story) {
  const context = new AudioContext({ sampleRate: 16000 });
  try {
    const decoded = await context.decodeAudioData(
      await story.audio.arrayBuffer(),
    );
    story.duration = Math.round(decoded.duration);
    story.text = await speech(decoded.getChannelData(0).slice());
    story.status = story.text ? "ready" : "empty";
  } finally {
    await context.close();
  }
}
async function persist(story) {
  story.version = crypto.randomUUID();
  await (await db).put("stories", story);
  return scheduleBackup(story);
}
function processStory(story) {
  running.add(story.id);
  queue = queue
    .then(async () => {
      try {
        await transcribe(story);
      } catch {
        story.status = "failed";
      }
      try {
        const original = await (await db).get("stories", story.id);
        if (original?.version === story.version) await persist(story);
      } finally {
        running.delete(story.id);
      }
    })
    .catch(() => {
      state.textContent = "Unable to save transcript. Retry from Chapters.";
    });
}
async function api(path = "", { method = "GET", body } = {}) {
  const database = await db;
  if (method === "GET") {
    const list = await stored();
    for (const s of list)
      if (s.status === "processing" && !running.has(s.id)) s.status = "failed";
    return list.sort((a, b) => b.created.localeCompare(a.created));
  }
  if (path.startsWith("?")) {
    if (!body.size || body.size > 250 * 1024 ** 2)
      throw Error("Choose a nonempty recording under 250 MB.");
    const params = new URLSearchParams(path);
    const mime = body.type.split(";")[0] || "audio/mp4";
    if (!/^(audio|video)\/[\w.+-]+$/.test(mime))
      throw Error("Select a supported audio file.");
    const story = {
      id: crypto.randomUUID(),
      bookId: current.id,
      question: params.get("question"),
      session: params.get("session"),
      created: new Date().toISOString(),
      title: params.get("title"),
      cover: Number(params.get("cover")),
      text: "",
      duration: 0,
      status: "processing",
      audio: body,
      mime,
    };
    const saved = await persist(story);
    processStory({ ...story });
    return { ...story, saved };
  }
  const id = path.split("/")[1];
  const s = await database.get("stories", id);
  if (!s || s.bookId !== current.id)
    throw Error("Chapter missing from this book.");
  if (method === "DELETE") return database.delete("stories", id);
  if (method === "PUT") {
    const { title, text } = JSON.parse(await body.text());
    await persist({ ...s, title, text, status: text ? "ready" : "empty" });
  } else {
    s.status = "processing";
    await persist(s);
    processStory({ ...s });
  }
  return s;
}
function download(blob, name) {
  const link = document.createElement("a");
  link.href = URL.createObjectURL(blob);
  link.download = name;
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 60000);
}
async function book(list) {
  const children = [
    new Paragraph({ text: current.title, heading: HeadingLevel.TITLE }),
  ];
  list
    .slice()
    .reverse()
    .forEach((s, i) => {
      children.push(
        new Paragraph({ text: "Chapter " + (i + 1), pageBreakBefore: true }),
        new Paragraph({ text: s.title, heading: HeadingLevel.HEADING_1 }),
      );
      for (const text of s.text.split("\n"))
        children.push(new Paragraph({ text }));
    });
  download(
    await Packer.toBlob(new Document({ sections: [{ children }] })),
    current.title.replace(/[^a-z0-9 -]/gi, "_") + ".docx",
  );
}
async function archive(list) {
  const files = {};
  for (const { audio, ...s } of list) {
    files[s.id + ".json"] = strToU8(JSON.stringify(s));
    files[s.id + ".audio"] = new Uint8Array(await audio.arrayBuffer());
  }
  return new Blob([zipSync(files, { level: 0 })], { type: "application/zip" });
}
async function restore(file, fromDrive = false) {
  const files = unzipSync(new Uint8Array(await file.arrayBuffer()), {
    filter: (f) => f.compression === 0 && f.originalSize <= 250 * 1024 ** 2,
  });
  const imported = [];
  for (const [name, bytes] of Object.entries(files)) {
    if (!name.endsWith(".json")) continue;
    const s = JSON.parse(strFromU8(bytes));
    const audio = files[s.id + ".audio"];
    if (
      !audio?.length ||
      !/^([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})$/.test(
        s.id,
      ) ||
      typeof s.mime !== "string" ||
      !/^audio\/[\w.+-]+$|^video\/(webm|mp4)$/.test(s.mime) ||
      typeof s.title !== "string" ||
      typeof s.text !== "string" ||
      typeof s.created !== "string" ||
      !Number.isFinite(Date.parse(s.created)) ||
      ![0, 1, 2, 3].includes(s.cover)
    )
      throw Error("Invalid chapter in backup");
    imported.push({
      id: s.id,
      bookId: current.id,
      question: typeof s.question === "string" ? s.question : "",
      session: typeof s.session === "string" ? s.session : "",
      version: crypto.randomUUID(),
      audio: new Blob([audio], { type: s.mime }),
      title: s.title,
      text: s.text,
      mime: s.mime,
      cover: s.cover,
      created: s.created,
      duration: Number(s.duration) || 0,
      status: s.text ? "ready" : "failed",
    });
  }
  if (!imported.length) throw Error("Select a Papa Stories backup ZIP.");
  const tx = (await db).transaction("stories", "readwrite");
  let count = 0;
  for (const s of imported)
    if (!(await tx.store.getKey(s.id))) {
      await tx.store.add(s);
      count++;
    }
  await tx.done;
  if (fromDrive)
    for (const s of imported)
      if ((await (await db).get("stories", s.id))?.version === s.version)
        await (await db).put("settings", s.version, "saved-" + s.id);
  return count;
}

let backups = Promise.resolve();
function scheduleBackup(s) {
  backups = backups
    .then(async () => {
      const dir = await folder(s.bookId);
      if (!dir) return false;
      await write(dir, s);
      await showStatus();
      return true;
    })
    .catch(() => {
      state.textContent = "Backup incomplete · reconnect folder";
      return false;
    });
  return backups;
}
async function write(dir, s) {
  if (
    !dir.cloud &&
    (await dir.queryPermission({ mode: "readwrite" })) !== "granted"
  )
    throw Error("Reconnect your synced folder.");
  state.textContent = "Writing backup…";
  const database = await db;
  const base = s.created.slice(0, 10) + "-" + s.id;
  async function put(name, blob) {
    if (dir.cloud) return provider(dir).upload(dir, name, blob);
    const file = await dir.getFileHandle(name, { create: true });
    const stream = await file.createWritable();
    await stream.write(blob);
    await stream.close();
  }
  const type = s.mime.split("/")[1];
  const ext =
    { "x-wav": "wav", mpeg: "mp3", "x-m4a": "m4a", mp4: "m4a" }[type] || type;
  const audioName = base + "." + ext;
  // Save the original immediately, even if transcription later fails.
  const key = "audio-" + dir.id + "-" + s.id;
  if (dir.cloud) {
    if (!(await database.get("settings", key))) {
      await put(audioName, s.audio);
      await database.put("settings", true, key);
    }
  } else {
    let existing;
    try {
      existing = await (await dir.getFileHandle(audioName)).getFile();
    } catch (e) {
      if (e.name !== "NotFoundError") throw e;
    }
    if (existing?.size !== s.audio.size) await put(audioName, s.audio);
  }
  await put(
    base + ".txt",
    new Blob([s.title + "\n" + s.created + "\n\n" + s.text], {
      type: "text/plain",
    }),
  );
  await put(base + ".zip", await archive([s]));
  await database.put("settings", s.version, "saved-" + s.id);
}
async function showStatus() {
  if (!current) return;
  const dir = await folder();
  if (!dir) {
    state.textContent = "Saved in this browser only";
    return;
  }
  if (
    !dir.cloud &&
    (await dir.queryPermission({ mode: "readwrite" })) !== "granted"
  ) {
    state.textContent = "Reconnect backup folder";
    return;
  }
  if (dir.cloud && !provider(dir).connected(dir)) {
    state.textContent = "Reconnect " + providerName(dir);
    return;
  }
  for (const s of await stored()) {
    if ((await (await db).get("settings", "saved-" + s.id)) !== s.version) {
      state.textContent = "Backup pending · check folder";
      return;
    }
  }
  state.textContent = dir.cloud
    ? providerName(dir) + " · " + dir.name
    : "Folder linked · " + dir.name;
}
async function sync() {
  const dir = await folder();
  if (!dir) throw Error("Link a backup folder first.");
  if (!dir.cloud) await dir.requestPermission({ mode: "readwrite" });
  const data = await stored();
  const database = await db;
  for (const s of data)
    if ((await database.get("settings", "saved-" + s.id)) !== s.version)
      await write(dir, s);
  const n = dir.cloud
    ? await provider(dir).pull(dir, new Set(data.map((s) => s.id)), restore)
    : 0;
  await showStatus();
  return n;
}
async function controls(modal, refresh) {
  const linked = await folder();
  const escapeText = (s) => s.replaceAll("&", "&amp;").replaceAll("<", "&lt;");
  modal(
    "Backups",
    "<h2>Protect your stories</h2><p>This browser holds your library. Clearing site data can erase it. Backups include original audio and transcripts.</p>" +
      (linked?.cloud
        ? "<p>" +
          providerName(linked) +
          " · " +
          escapeText(linked.name) +
          "</p>"
        : "") +
      (googleDrive.account()
        ? '<p class="small">Google Drive · ' +
          escapeText(googleDrive.identity()) +
          '</p><button id="google-out">Disconnect Google on this tab</button>'
        : "") +
      (googleDrive.configured() &&
      (!linked?.cloud || linked.provider === "google")
        ? !googleDrive.account() ||
          (linked?.cloud && !googleDrive.connected(linked))
          ? '<button class="outline" id="google-in">Sign in with Google</button>'
          : !linked?.cloud
            ? '<button class="primary" id="google-link">Link Google Drive</button>'
            : ""
        : "") +
      (drive.account()
        ? '<p class="small">Microsoft · ' +
          escapeText(drive.identity()) +
          '</p><button id="signout">Sign out of Microsoft</button>'
        : "") +
      (drive.configured() && linked?.provider !== "google"
        ? !linked?.cloud && drive.account()
          ? '<button id="link">Link Microsoft OneDrive</button>'
          : '<button id="signin" class="microsoft"><span aria-hidden="true"></span>Sign in with Microsoft</button>'
        : "") +
      (linked && (!linked.cloud || provider(linked).connected(linked))
        ? '<button class="primary" id="sync">Retry uploads &amp; load missing stories</button>'
        : "") +
      (!linked?.cloud && window.showDirectoryPicker
        ? '<p>Choose a dedicated private folder inside Google Drive or OneDrive on this computer. Each chapter saves playable audio, a text file and a recovery ZIP. Edits update the text and ZIP. Check sync in your drive. Deleting a story here keeps those copies.</p><button class="primary" id="choose">Choose synced folder</button><button id="disconnect">Disconnect folder</button>'
        : "") +
      '<p>To save manually to Google Drive, download your ZIP and upload it in the Drive app. Restore missing chapters from a ZIP without replacing existing chapters. For multiple versions, restore the newest first.</p><div class="actions"><button id="share" hidden>Share backup</button><button id="zip">Download backup</button><button id="restore">Restore ZIP</button></div><input hidden type="file" id="archive" accept=".zip"><p role="status" id="result"></p>',
  );
  const result = document.querySelector("#result");
  const action = (id, fn) => {
    const button = document.querySelector(id);
    if (button)
      button.onclick = async () => {
        button.disabled = true;
        try {
          result.textContent = await fn();
        } catch (e) {
          result.textContent =
            e.name === "AbortError"
              ? "Cancelled."
              : "Could not finish. " + e.message;
        } finally {
          button.disabled = false;
        }
      };
  };
  action("#google-in", async () => {
    await googleDrive.login();
    await showStatus();
    if (!linked?.cloud) window.papa.link(current.title, true, "google");
    else await controls(modal, refresh);
    return "";
  });
  action("#google-link", async () => {
    window.papa.link(current.title, true, "google");
    return "";
  });
  action("#google-out", async () => {
    googleDrive.disconnect();
    await showStatus();
    await controls(modal, refresh);
    return "";
  });
  action("#signin", async () => {
    sessionStorage.setItem("return-to-drive", "1");
    try {
      await drive.login();
    } catch (e) {
      sessionStorage.removeItem("return-to-drive");
      throw e;
    }
  });
  action("#signout", async () => {
    if (
      !confirm(
        "Sign out of Microsoft in Papa Stories? This browser will keep its saved recordings and transcripts.",
      )
    )
      return "Cancelled.";
    await drive.disconnect();
    await showStatus();
    await controls(modal, refresh);
    return "";
  });
  action("#link", async () => {
    window.papa.link(current.title, true, "microsoft");
    return "";
  });
  action("#sync", async () => {
    const n = await sync().finally(showStatus);
    await refresh();
    return "Synced. Added " + n + " chapters.";
  });
  action("#choose", async () => {
    const dir = await window.showDirectoryPicker({ mode: "readwrite" });
    if (
      !confirm(
        "Save all stories and future edits in “" +
          dir.name +
          "”? Make sure this folder is private and synced.",
      )
    )
      return "Cancelled.";
    await (await db).put("settings", dir, "folder-" + current.id);
    for (const s of await stored()) await write(dir, s);
    await showStatus();
    return "Folder connected. Verify the files in your drive.";
  });
  action("#disconnect", async () => {
    await (await db).delete("settings", "folder-" + current.id);
    await showStatus();
    return "Disconnected. Existing backups are unchanged.";
  });
  const share = document.querySelector("#share");
  let prepared;
  if (
    navigator.canShare?.({
      files: [new File(["test"], "backup.zip", { type: "application/zip" })],
    })
  ) {
    share.hidden = false;
    share.textContent = "Prepare backup to share";
    action("#share", async () => {
      if (!prepared) {
        const list = await stored();
        if (!list.length) return "Record a story first.";
        prepared = new File(
          [await archive(list)],
          "Papa-Stories-" + new Date().toISOString().slice(0, 10) + ".zip",
          { type: "application/zip" },
        );
        share.textContent = "Share backup";
        return "Tap Share backup and choose Google Drive.";
      }
      await navigator.share({ files: [prepared] });
      prepared = null;
      share.textContent = "Prepare backup to share";
      return "Check your Drive app to confirm the upload.";
    });
  }
  action("#zip", async () => {
    const list = await stored();
    if (!list.length) return "Record a story first.";
    download(
      await archive(list),
      "Papa-Stories-" + new Date().toISOString().slice(0, 10) + ".zip",
    );
    return "Upload the downloaded ZIP in the Google Drive app.";
  });
  const input = document.querySelector("#archive");
  document.querySelector("#restore").onclick = () => input.click();
  input.onchange = async () => {
    try {
      result.textContent =
        "Chapters restored: " + (await restore(input.files[0]));
      await refresh();
      await showStatus();
    } catch (e) {
      result.textContent = "Restore failed. " + e.message;
    }
    input.value = "";
  };
}
if (!window.isSecureContext) {
  const secure = new URL(location.href);
  secure.protocol = "https:";
  document.body.textContent =
    "A secure connection is required for your stories. ";
  const link = document.createElement("a");
  link.href = secure.href;
  link.textContent = "Open with HTTPS";
  document.body.append(link);
} else {
  window.papa = {
    api,
    book,
    controls,
    books,
    create,
    select,
    folder,
    drive,
    googleDrive,
    sync,
    get current() {
      return current;
    },
  };
  init()
    .then(() => require("../public/app.js"))
    .catch((e) => {
      console.error(e);
      state.textContent =
        "Browser storage unavailable. Allow site data and reload.";
    });
}
