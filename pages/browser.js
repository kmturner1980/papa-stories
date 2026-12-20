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
const stored = async () => (await db).getAll("stories");
const folder = async () => (await db).get("settings", "folder");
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
  scheduleBackup(story);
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
  if (method === "DELETE") return database.delete("stories", id);
  const s = await database.get("stories", id);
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
    new Paragraph({ text: "Papa’s Stories", heading: HeadingLevel.TITLE }),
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
    "Papa-Stories.docx",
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
  return count;
}

let backups = Promise.resolve();
function scheduleBackup(s) {
  backups = backups
    .then(async () => {
      const dir = await folder();
      if (!dir) return;
      await write(dir, s);
      await showStatus();
    })
    .catch(() => (state.textContent = "Backup incomplete · reconnect folder"));
}
async function write(dir, s) {
  if ((await dir.queryPermission({ mode: "readwrite" })) !== "granted")
    throw Error("Reconnect your OneDrive folder.");
  state.textContent = "Writing backup…";
  const filename =
    "Papa-" + s.created.slice(0, 10) + "-" + s.id + "-" + s.version + ".zip";
  const file = await dir.getFileHandle(filename, { create: true });
  const zip = await archive([s]);
  const stream = await file.createWritable();
  await stream.write(zip);
  await stream.close();
  await (await db).put("settings", s.version, "saved-" + s.id);
}
async function showStatus() {
  const dir = await folder();
  if (!dir) {
    state.textContent = "Saved in this browser only";
    return;
  }
  if ((await dir.queryPermission({ mode: "readwrite" })) !== "granted") {
    state.textContent = "Reconnect backup folder";
    return;
  }
  for (const s of await stored()) {
    if ((await (await db).get("settings", "saved-" + s.id)) !== s.version) {
      state.textContent = "Backup pending · check folder";
      return;
    }
  }
  state.textContent = "Backup folder: " + dir.name + " · check OneDrive sync";
}
function controls(modal, refresh) {
  modal(
    "OneDrive backups",
    "<h2>Protect your stories</h2><p>This browser holds your library. Clearing site data can erase it. Backups include original audio and transcripts.</p>" +
      (window.showDirectoryPicker
        ? '<p>Choose a dedicated private folder inside OneDrive on this computer. New recordings and edits each save a ZIP copy. Check sync in OneDrive. Deleting a story here keeps those copies.</p><button class="primary" id="choose">Choose synced folder</button><button id="disconnect">Disconnect folder</button>'
        : "") +
      '<p>Or download your library and save the ZIP in OneDrive. Restore missing chapters from a ZIP without replacing existing chapters. For multiple versions, restore the newest first.</p><div class="actions"><button id="zip">Download backup</button><button id="restore">Restore ZIP</button></div><input hidden type="file" id="archive" accept=".zip"><p role="status" id="result"></p>',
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
  action("#choose", async () => {
    const dir = await window.showDirectoryPicker({ mode: "readwrite" });
    if (
      !confirm(
        "Save all stories and future edits in “" +
          dir.name +
          "”? Make sure this folder is private and synced by OneDrive.",
      )
    )
      return "Cancelled.";
    await (await db).put("settings", dir, "folder");
    for (const s of await stored()) await write(dir, s);
    await showStatus();
    return "Folder connected. Verify the files in OneDrive.";
  });
  action("#disconnect", async () => {
    await (await db).delete("settings", "folder");
    await showStatus();
    return "Disconnected. Existing backups are unchanged.";
  });
  action("#zip", async () => {
    const list = await stored();
    if (!list.length) return "Record a story first.";
    download(
      await archive(list),
      "Papa-Stories-" + new Date().toISOString().slice(0, 10) + ".zip",
    );
    return "Save the downloaded file to OneDrive.";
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
  window.papa = { api, book, controls };
  showStatus().catch(() => (state.textContent = "Browser storage unavailable"));
  require("../public/app.js");
}
