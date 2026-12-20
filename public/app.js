const $ = (s) => document.querySelector(s);
const dialog = $("dialog"),
  panel = $("#panel");
const icon = (name) =>
  '<i aria-hidden="true" style="--i:url(icons/' + name + '.svg)"></i>';
const escapeHTML = (s) =>
  s
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
const prompts = [
  ["Childhood", "What was your childhood home like?", 3],
  ["Adventures", "Where did you go on your first big adventure?", 0],
  ["Milestones", "What do you remember about your first car?", 1],
  ["Family", "What food always reminds you of home?", 2],
  ["Childhood", "Who was your best friend growing up?", 3],
  ["Family", "How did you meet Grandma?", 0],
  ["Work", "How did you earn your first paycheck?", 1],
  ["Traditions", "What did Sundays look like in your family?", 2],
  ["Wisdom", "What do you hope your grandkids remember?", 3],
];
const examples = [
  [
    "Summers at the Lake",
    "Jun 14, 2026",
    "The old canoe leaked just enough to keep us busy. Dad handed me a coffee can and said I was in charge of keeping us afloat.\n\nI spent that whole first summer looking down at my feet, watching for water. The next year I finally looked up and saw the mountains in the lake.",
  ],
  [
    "My First Truck",
    "May 31, 2026",
    "When I brought that red truck home, my mother stood on the porch and asked if the brakes worked. I told her they had worked all the way down the hill.\n\nShe made me park it at the bottom anyway.",
  ],
  [
    "Grandma’s Kitchen",
    "May 17, 2026",
    "Every Saturday morning, Grandma saved a little lump of bread dough for me. She let me shape it however I liked. My favorite was a turtle with a tiny twisted tail.\n\nBy lunchtime the house smelled of warm bread and my turtle would be waiting by my plate.",
  ],
].map(([title, date, text], cover) => ({ title, date, text, cover }));
let stories = [],
  choice = 0,
  timer,
  busy = false,
  active,
  pending;
const clock = (t) => Math.floor(t / 60) + ":" + String(t % 60).padStart(2, "0");
const statusText = (s) =>
  ({
    processing: "Transcribing…",
    failed: "Transcription failed",
    empty: "No speech detected",
    ready: clock(s.duration),
  })[s.status];
async function api(path = "", options = {}) {
  if (window.papa) return window.papa.api(path, options);
  const response = await fetch("/api/stories" + path, {
    ...options,
    headers: { "X-Papa": "1" },
  });
  if (!response.ok)
    throw Error((await response.json()).detail || "Request failed");
  return response.json();
}
function notice(message) {
  $("#notice").textContent = message;
  $("#notice").hidden = false;
  clearTimeout(timer);
  timer = setTimeout(() => ($("#notice").hidden = true), 4500);
}
function modal(label, html) {
  panel.innerHTML =
    '<div class="row"><span class="label">' +
    label +
    '</span><button class="close" aria-label="Close">' +
    icon("x") +
    "</button></div>" +
    html;
  $(".close").onclick = closePanel;
  if (!dialog.open) dialog.showModal();
}
function closePanel() {
  if (busy || (pending && !confirm("Discard this unsaved recording?"))) return;
  if (
    $("#text") &&
    ($("#text").value !== active.text || $("#title").value !== active.title) &&
    !confirm("Discard unsaved edits?")
  )
    return;
  pending = null;
  active = null;
  dialog.close();
  panel.replaceChildren();
}
dialog.oncancel = (e) => {
  e.preventDefault();
  closePanel();
};
window.onbeforeunload = (e) => {
  if (busy || pending || $("#text")) {
    e.preventDefault();
    e.returnValue = true;
  }
};

function render() {
  const page = ["chapters", "prompts"].includes(location.hash.slice(1))
    ? location.hash.slice(1)
    : "home";
  document
    .querySelectorAll("nav a")
    .forEach((a) => a.classList.toggle("active", a.hash === "#" + page));
  const home = page === "home";
  const list = stories.length ? stories : examples;
  $("main").innerHTML =
    page === "prompts"
      ? '<div class="section"><h2>Story prompts</h2><button class="link" id="custom">Ask your own ' +
        icon("plus") +
        '</button></div><div class="grid">' +
        prompts
          .map(
            ([topic, q], i) =>
              '<button class="prompt" data-prompt="' +
              i +
              '"><span class="label">' +
              topic +
              "</span><h3>" +
              escapeHTML(q) +
              "</h3></button>",
          )
          .join("") +
        "</div>"
      : (home
          ? '<section class="hero"><div class="label">' +
            icon("coffee") +
            "Coffee with Papa</div><h1>" +
            escapeHTML(prompts[choice][1]) +
            '</h1><div class="actions"><button class="primary" id="record">' +
            icon("mic") +
            'Record story</button><button id="shuffle">' +
            icon("shuffle") +
            "New prompt</button></div></section>"
          : "") +
        '<div class="section"><h2>' +
        (home ? "Recent chapters" : "All chapters") +
        "</h2>" +
        (home
          ? '<a class="link" href="#chapters">View all ' +
            icon("arrow-right") +
            "</a>"
          : '<button class="primary" id="record">' +
            icon("mic") +
            "Record story</button>") +
        '</div><div class="grid">' +
        list
          .slice(0, home ? 3 : undefined)
          .map(
            (s, i) =>
              '<button class="card" data-index="' +
              i +
              '"><div class="art"><img alt="" src="' +
              (s.cover === 3 ? "house" : "scene" + s.cover) +
              '.webp"><span class="badge">Chapter ' +
              (list.length - i) +
              '</span></div><div class="copy"><h3>' +
              escapeHTML(s.title) +
              '</h3><div class="meta">' +
              icon("calendar-days") +
              (s.date ||
                new Date(s.created).toLocaleDateString("en-US", {
                  month: "short",
                  day: "numeric",
                  year: "numeric",
                })) +
              " · " +
              (s.id
                ? icon("audio-lines") + statusText(s)
                : "<strong>Sample</strong>") +
              "</div></div></button>",
          )
          .join("") +
        "</div>";
  document
    .querySelectorAll(".card")
    .forEach((b) => (b.onclick = () => openStory(list[b.dataset.index])));
  document.querySelectorAll(".prompt").forEach(
    (b) =>
      (b.onclick = () => {
        choice = Number(b.dataset.prompt);
        prepare();
      }),
  );
  if ($("#custom")) $("#custom").onclick = () => prepare(true);
  if ($("#record")) $("#record").onclick = () => prepare();
  if ($("#shuffle"))
    $("#shuffle").onclick = () => {
      choice = (choice + 1) % prompts.length;
      render();
    };
}
window.onhashchange = () => {
  render();
  scrollTo(0, 0);
};
async function refresh() {
  try {
    stories = await api();
    render();
    if (active?.status === "processing") {
      const updated = stories.find((s) => s.id === active.id);
      if (updated && updated.status !== "processing") openStory(updated);
    }
  } catch {
    notice("Could not load stories. Check storage or connection.");
  }
}
render();
refresh();
setInterval(() => {
  if (stories.some((s) => s.status === "processing")) refresh();
}, 3000);

function prepare(custom = false) {
  modal(
    "Coffee with Papa",
    "<h2>" +
      (custom ? "Ask your own question" : escapeHTML(prompts[choice][1])) +
      '</h2><input aria-label="Chapter title" id="title" maxlength="200" placeholder="Chapter title or question"><p>Make sure everyone is happy to be recorded. ' +
      (window.papa
        ? "This browser saves your recording. Keep the tab open while Whisper transcribes in English. The first use downloads a model from Hugging Face. Back up your stories before clearing site data."
        : "Your audio stays on this server. After you finish, Whisper will transcribe it in English.") +
      '</p><div class="actions"><button class="primary" id="start">' +
      icon("mic") +
      'Start recording</button><button id="upload">' +
      icon("upload") +
      'Upload audio</button></div><input hidden type="file" accept="audio/*,video/mp4" id="file"><p role="alert" id="error" hidden></p>',
  );
  if (!custom) $("#title").value = prompts[choice][1];
  const title = () => $("#title").value.trim() || "Coffee with Papa";
  $("#upload").onclick = () => $("#file").click();
  $("#file").onchange = () => {
    if ($("#file").files.length) submit($("#file").files[0], title());
  };
  $("#start").onclick = () => record(title());
}
async function record(title) {
  let stream;
  busy = true;
  $("#start").disabled = $("#upload").disabled = true;
  try {
    stream = await navigator.mediaDevices.getUserMedia({ audio: true });
    const recorder = new MediaRecorder(stream, { audioBitsPerSecond: 64000 });
    const pieces = [];
    let discard = false,
      elapsed = 0,
      started = Date.now();
    recorder.ondataavailable = (e) => {
      if (e.data.size) pieces.push(e.data);
    };
    recorder.start(1000);
    modal(
      "Recording",
      "<h2>" +
        escapeHTML(title) +
        '</h2><div class="timer">0:00</div><div class="actions"><button class="primary" id="stop">' +
        icon("square") +
        'Finish story</button><button id="pause">Pause</button><button id="discard">Discard</button></div><p>Keep this page open and your screen awake until you finish.</p>',
    );
    $(".close").hidden = true;
    const tick = setInterval(
      () =>
        ($(".timer").textContent = clock(
          Math.floor(
            (elapsed +
              (recorder.state === "recording" ? Date.now() - started : 0)) /
              1000,
          ),
        )),
      250,
    );
    $("#pause").onclick = () => {
      if (recorder.state === "recording") {
        elapsed += Date.now() - started;
        recorder.pause();
        $("#pause").textContent = "Resume";
        $(".label").textContent = "Paused";
      } else {
        started = Date.now();
        recorder.resume();
        $("#pause").textContent = "Pause";
        $(".label").textContent = "Recording";
      }
    };
    $("#discard").onclick = () => {
      if (confirm("Discard this recording?")) {
        discard = true;
        recorder.stop();
      }
    };
    $("#stop").onclick = () => recorder.stop();
    recorder.onstop = () => {
      clearInterval(tick);
      stream.getTracks().forEach((t) => t.stop());
      busy = false;
      if (discard) return closePanel();
      submit(new Blob(pieces, { type: recorder.mimeType }), title);
    };
  } catch {
    stream?.getTracks().forEach((t) => t.stop());
    busy = false;
    $("#start").disabled = $("#upload").disabled = false;
    $("#error").hidden = false;
    $("#error").textContent =
      "Microphone unavailable. Allow microphone access on HTTPS or localhost, or upload a recording.";
  }
}
async function submit(blob, title) {
  busy = true;
  pending = blob;
  modal("Saving audio", "<p>Keep this window open while your story saves…</p>");
  try {
    const s = await api(
      "?" + new URLSearchParams({ title, cover: prompts[choice][2] }),
      { method: "POST", body: blob },
    );
    pending = null;
    openStory(s);
    await refresh();
  } catch (e) {
    modal(
      "Audio not saved",
      "<p>" +
        escapeHTML(e.message) +
        '</p><div class="actions"><button class="primary" id="retry">Try again</button><a id="backup" download="Papa-recording">Download audio</a></div>',
    );
    const url = URL.createObjectURL(blob);
    $("#backup").href = url;
    dialog.addEventListener("close", () => URL.revokeObjectURL(url), {
      once: true,
    });
    $("#retry").onclick = () => submit(blob, title);
  } finally {
    busy = false;
  }
}
function openStory(s) {
  active = s;
  if (!s.id) {
    modal(
      "Sample chapter",
      "<h2>" +
        s.title +
        "</h2><p>" +
        s.text +
        '</p><p class="small">These fictional examples disappear when you add your first story.</p><button class="primary" id="try">' +
        icon("mic") +
        "Record a story</button>",
    );
    $("#try").onclick = () => {
      active = null;
      prepare();
    };
    return;
  }
  const path = "/" + s.id,
    src = window.papa
      ? URL.createObjectURL(s.audio)
      : "/api/stories" + path + "/audio";
  if (window.papa)
    dialog.addEventListener("close", () => URL.revokeObjectURL(src), {
      once: true,
    });
  const processing = s.status === "processing";
  modal(
    "Your chapter",
    '<audio controls src="' +
      src +
      '"></audio><a class="link" download="Papa-' +
      s.id +
      "." +
      s.mime.split("/")[1] +
      '" href="' +
      src +
      '">Download audio</a>' +
      (processing
        ? "<h2>" +
          escapeHTML(s.title) +
          "</h2><p>Audio saved. Your story is being transcribed. You may close this dialog. Keep this tab open until transcription finishes.</p>"
        : '<input aria-label="Chapter title" id="title" maxlength="200">' +
          (s.status === "ready"
            ? ""
            : "<p>" +
              statusText(s) +
              '. Check your connection and retry, or type the story below.</p><button id="retry">Retry transcription</button>') +
          '<textarea aria-label="Transcript" id="text"></textarea><div class="row"><button class="primary" id="save">Save chapter</button><button class="link" id="delete">Delete</button></div><p id="error" role="alert"></p>'),
  );
  if (processing) return;
  $("#title").value = s.title;
  $("#text").value = s.text;
  async function update(method, body) {
    busy = true;
    try {
      const result = await api(path + (method === "POST" ? "/retry" : ""), {
        method,
        body:
          body &&
          new Blob([JSON.stringify(body)], { type: "application/json" }),
      });
      busy = false;
      if (method === "POST") openStory(result);
      else {
        active = null;
        dialog.close();
        panel.replaceChildren();
        notice(method === "PUT" ? "Chapter saved" : "Chapter deleted");
      }
      await refresh();
    } catch {
      busy = false;
      $("#error").textContent =
        "Could not update this chapter. Please try again.";
    }
  }
  $("#save").onclick = () => {
    if (!busy)
      update("PUT", {
        title: $("#title").value.trim() || s.title,
        text: $("#text").value.trim(),
      });
  };
  $("#delete").onclick = () => {
    if (
      !busy &&
      confirm(
        "Delete this chapter and recording from the library? Separate backups will remain.",
      )
    )
      update("DELETE");
  };
  if ($("#retry"))
    $("#retry").onclick = () => {
      if (
        !busy &&
        (!$("#text").value || confirm("Discard typed text and retry?"))
      )
        update("POST");
    };
}
$("#export").onclick = () => {
  const ready = stories.length && stories.every((s) => s.status === "ready");
  modal(
    "Export book",
    "<h2>Papa’s Stories</h2><p>" +
      (ready
        ? "Download " +
          stories.length +
          " chapter(s) in recording order as an editable Word document. Audio files are available separately in each chapter."
        : stories.length
          ? "Finish all transcripts before exporting. Open any chapter with missing text to retry or type it in."
          : "Record your first story to start your Word manuscript. Sample chapters are excluded.") +
      "</p>" +
      (ready
        ? window.papa
          ? '<button class="primary" id="docx">Download Word document</button>'
          : '<a class="primary" href="/api/book" download>Download Word document</a>'
        : '<button class="primary" id="next">' +
          (stories.length ? "Review chapters" : "Record a story") +
          "</button>"),
  );
  if ($("#docx"))
    $("#docx").onclick = () =>
      window.papa
        .book(stories)
        .catch(() => ($("#docx").textContent = "Export failed. Retry"));
  if ($("#next"))
    $("#next").onclick = () => {
      closePanel();
      if (stories.length) location.hash = "chapters";
      else prepare();
    };
};

if (window.papa)
  $("#backups").onclick = () => window.papa.controls(modal, refresh);
