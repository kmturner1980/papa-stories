import { setupBackup } from "./backup.mjs";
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
let current, cloud;
const books = async () =>
  (await (await db).getAll("settings")).filter((x) => x?.kind === "story-book");
const stored = async (id = current?.id) =>
  (await (await db).getAll("stories")).filter((s) => s.bookId === id);
async function select(id) {
  const database = await db;
  current = await database.get("settings", "book-" + id);
  await database.put("settings", id, "current-book");
  state.textContent = "Saved in this browser only";
  if (cloud) await cloud.status();
}
async function create(title, id = crypto.randomUUID()) {
  const database = await db;
  await database.put(
    "settings",
    { kind: "story-book", id, title },
    "book-" + id,
  );
  await cloud?.created(id);
  await select(id);
}
async function init() {
  const database = await db;
  // Release previous folder links and upload markers without touching books or files.
  const settings = database.transaction("settings", "readwrite");
  for (const key of await settings.store.getAllKeys()) {
    if (/^(folder$|folder-|saved-|audio-)/.test(key))
      await settings.store.delete(key);
  }
  await settings.done;
  const old = (await database.getAll("stories")).filter((s) => !s.bookId);
  if (old.length) {
    await create("Papa’s Stories", "original");
    const tx = database.transaction("stories", "readwrite");
    for (const s of old) await tx.store.put({ ...s, bookId: "original" });
    await tx.done;
  }
  const id = await database.get("settings", "current-book");
  if (id) await select(id);
  try {
    cloud = await setupBackup({
      db,
      stored,
      getBook: () => current,
      state,
      select,
    });
    if (cloud) await cloud.status();
  } catch {
    state.textContent = "Cloud unavailable · saved locally";
  }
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
  cloud?.changed(story);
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
    await persist(story);
    processStory({ ...story });
    return story;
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
async function restore(file) {
  const target = current.id;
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
      bookId: target,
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
  cloud?.retry();
  return count;
}

function controls(modal, refresh) {
  modal(
    "Backups",
    "<h2>Keep a copy of your book</h2><p>Your stories live in this browser on this device. Clearing site data can erase them. After each visit, save a ZIP somewhere safe. It includes recordings and any transcripts saved so far.</p>" +
      '<button class="primary" id="zip">Download backup</button><button id="share" hidden>Share backup</button>' +
      "<p>Restore missing chapters into the current book from a Papa Stories ZIP. Existing chapters stay unchanged.</p>" +
      '<button class="outline" id="restore">Restore ZIP</button><input hidden type="file" id="archive" accept=".zip"><p role="status" id="result"></p>',
  );
  const filename =
    (current.title.replace(/[^a-z0-9 -]/gi, "_") || "Papa-Stories") +
    "-" +
    new Date().toISOString().slice(0, 10) +
    ".zip";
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
        prepared = new File([await archive(list)], filename, {
          type: "application/zip",
        });
        share.textContent = "Share backup";
        return "Tap Share backup and choose a destination you trust.";
      }
      await navigator.share({ files: [prepared] });
      prepared = null;
      share.textContent = "Prepare backup to share";
      return "Check that your backup reached its destination.";
    });
  }
  action("#zip", async () => {
    const list = await stored();
    if (!list.length) return "Record a story first.";
    download(await archive(list), filename);
    return "Check your downloads for the ZIP and keep a separate copy.";
  });
  const input = document.querySelector("#archive");
  document.querySelector("#restore").onclick = () => input.click();
  input.onchange = async () => {
    try {
      result.textContent =
        "Chapters restored: " + (await restore(input.files[0]));
      await refresh();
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
    get cloud() {
      return cloud;
    },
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
