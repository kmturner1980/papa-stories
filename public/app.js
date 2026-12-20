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
const papa = window.papa;
const prompts = window.storyPrompts;
const bookTitle = () => papa?.current?.title || "Papa’s Stories";
let chosen = [],
  session = "",
  filter = "",
  query = "",
  unanswered = false;
const microsoftButton =
  '<button id="signin" class="microsoft"><span aria-hidden="true"></span>Sign in with Microsoft</button>';
function startBook(
  title = "",
  link = false,
  service = papa.googleDrive.configured() ? "google" : "microsoft",
) {
  const isGoogle = service === "google";
  const drive = isGoogle ? papa.googleDrive : papa.drive;
  const providerName = isGoogle ? "Google Drive" : "OneDrive";
  const configured = drive.configured();
  const logged = !!drive.account();
  modal(
    link ? "Book storage" : "Create a New Book",
    '<h2>Give your stories a home</h2><label>Book title<input id="bookname" maxlength="90" placeholder="Papa’s Stories" ' +
      (link ? "readonly" : "") +
      "></label>" +
      (configured
        ? isGoogle
          ? "<p>Save to your personal Google Drive. Papa Stories can access only the files it creates or you explicitly open with it.</p>"
          : "<p>Connect your personal Microsoft account to save recordings and transcripts in OneDrive. Papa Stories only requests access to its own app folder.</p>"
        : "<p>Save on this device, then use Backups to download a ZIP for your Google Drive after each visit.</p>") +
      (logged
        ? '<p class="small">Signed in as ' +
          escapeHTML(drive.identity()) +
          '</p><button class="primary" id="cloud">Create ' +
          providerName +
          ' folder</button><button id="existing">Choose an existing book folder</button><button id="signin" class="small">Switch account</button><div id="folders"></div>'
        : configured
          ? isGoogle
            ? '<button id="signin" class="outline">Sign in with Google</button>'
            : microsoftButton
          : "") +
      (!link && papa.googleDrive.configured() && papa.drive.configured()
        ? '<button id="switch-drive" class="small">Use ' +
          (isGoogle ? "OneDrive" : "Google Drive") +
          "</button>"
        : "") +
      (window.showDirectoryPicker
        ? '<button class="outline" id="local">Choose a synced folder</button>'
        : "") +
      (!link
        ? '<button id="offline" class="' +
          (configured ? "small" : "primary") +
          '">Start on this device only</button>'
        : "") +
      '<p role="alert" id="problem"></p>',
  );
  $("#bookname").value = title;
  if ($("#switch-drive"))
    $("#switch-drive").onclick = () =>
      startBook($("#bookname").value, link, isGoogle ? "microsoft" : "google");
  const run = (selector, fn) => {
    const button = $(selector);
    if (button)
      button.onclick = async () => {
        if (busy) return;
        const name = $("#bookname").value.trim();
        const error = $("#problem");
        error.textContent = "";
        if (!name && !["#existing", "#signin"].includes(selector)) {
          error.textContent = "Enter a book title first.";
          return;
        }
        busy = true;
        button.disabled = true;
        try {
          await fn(name);
        } catch (e) {
          error.textContent =
            e.name === "AbortError" ? "Folder selection cancelled." : e.message;
        } finally {
          busy = false;
          button.disabled = false;
        }
      };
  };
  async function finish(name, dir, existing = false) {
    const library = await papa.books();
    let id = link ? papa.current.id : undefined;
    if (dir?.cloud) {
      for (const b of library) {
        const f = await papa.folder(b.id);
        if (f?.cloud && f.id === dir.id && f.owner === dir.owner) {
          if (link && b.id !== id)
            throw Error("This folder already belongs to another book.");
          id = b.id;
        }
      }
    }
    if (
      link &&
      !confirm("Save all chapters in this book to the selected folder?")
    )
      return;
    await papa.create(name, dir, id);
    if (link || existing) {
      try {
        await papa.sync();
      } catch {
        notice("Book opened. Use Backups to retry syncing.");
      }
    }
    await enterBook();
  }
  const draft = (name) =>
    sessionStorage.setItem("book-draft", JSON.stringify({ title: name, link }));
  run("#signin", async (name) => {
    if (isGoogle) {
      await drive.login();
      startBook(name, link, service);
      return;
    }
    draft(name);
    busy = false;
    await drive.login();
  });
  run("#cloud", async (name) => finish(name, await drive.newFolder(name)));
  run("#local", async (name) =>
    finish(name, await window.showDirectoryPicker({ mode: "readwrite" })),
  );
  run("#offline", (name) => finish(name, null));
  run("#existing", async () => {
    const dirs = await drive.folders();
    $("#folders").innerHTML =
      dirs
        .map(
          (d, i) =>
            '<button id="dir' + i + '">' + escapeHTML(d.name) + "</button>",
        )
        .join("") || "No book folders found.";
    dirs.forEach((d, i) => {
      $("#dir" + i).onclick = async () => {
        if (busy) return;
        busy = true;
        try {
          await finish(
            link
              ? title
              : isGoogle
                ? d.name.replace(/^Papa Stories - /, "")
                : d.name,
            d,
            true,
          );
        } catch (e) {
          $("#problem").textContent = e.message;
        } finally {
          busy = false;
        }
      };
    });
  });
}
async function enterBook() {
  sessionStorage.removeItem("book-draft");
  dialog.close();
  panel.replaceChildren();
  chosen = [];
  session = "";
  filter = "";
  query = "";
  unanswered = false;
  stories = [];
  location.hash = "home";
  await refresh();
}
async function library() {
  const books = await papa.books();
  modal(
    "Your books",
    "<h2>Choose a book</h2>" +
      books
        .map(
          (b, i) =>
            '<button class="outline" data-book="' +
            i +
            '">' +
            escapeHTML(b.title) +
            "</button>",
        )
        .join("") +
      '<button class="primary" id="create">Create a New Book</button>',
  );
  $("#create").onclick = () => startBook();
  document.querySelectorAll("[data-book]").forEach(
    (b) =>
      (b.onclick = async () => {
        await papa.select(books[b.dataset.book].id);
        await enterBook();
      }),
  );
}
function landing() {
  $("main").innerHTML =
    '<section class="hero welcome"><div class="label">' +
    icon("coffee") +
    ' Coffee with Papa</div><h1>Every family has a story.</h1><p>Turn conversations over coffee into a book your family can keep.</p><div class="actions"><button class="primary" id="create">' +
    icon("book-open") +
    'Create a New Book</button></div></section><div class="steps">' +
    [
      [
        "01",
        "Name your book",
        "Choose where to keep your family’s recordings and stories.",
      ],
      [
        "02",
        "Pick a few questions",
        "Choose from " +
          prompts.length +
          " prompts or ask something of your own.",
      ],
      [
        "03",
        "Tell a story",
        "Record or upload each answer. Edit the transcript and export your book.",
      ],
    ]
      .map(
        ([n, t, p]) =>
          '<section><span class="label">' +
          n +
          "</span><h3>" +
          t +
          "</h3><p>" +
          p +
          "</p></section>",
      )
      .join("") +
    "</div>";
  $("#create").onclick = () => startBook();
}
function choosePrompts() {
  const topics = [...new Set(prompts.map((p) => p[0]))];
  $("main").innerHTML =
    '<div class="section"><h2>Story prompts</h2><button id="custom" class="link">Ask your own ' +
    icon("plus") +
    '</button></div><div class="filters"><input id="search" type="search" placeholder="Search ' +
    prompts.length +
    ' questions" aria-label="Search prompts"><select id="topic" aria-label="Topic"><option value="">All topics</option>' +
    topics.map((t) => "<option>" + escapeHTML(t) + "</option>").join("") +
    '</select><label><input type="checkbox" id="unused"> Unanswered</label></div><div class="tray"><span id="count"></span><button class="primary" id="begin"></button></div><div class="grid" id="questions"></div>';
  $("#custom").onclick = () => {
    chosen = [];
    session = crypto.randomUUID();
    prepare(true);
  };
  const answered = new Set(stories.map((s) => s.question || s.title));
  function update() {
    $("#count").textContent = chosen.length
      ? chosen.length + " selected"
      : "Pick one or more questions";
    $("#begin").disabled = !chosen.length;
    $("#begin").textContent = session ? "Continue session" : "Start session";
    document.querySelectorAll("[data-prompt]").forEach((b) => {
      const position = chosen.indexOf(+b.dataset.prompt);
      b.setAttribute("aria-pressed", position >= 0);
      b.querySelector("b").textContent = position < 0 ? "+" : position + 1;
    });
  }
  function display() {
    $("#questions").innerHTML =
      prompts
        .map(([topic, q], i) => {
          if (
            (filter && filter !== topic) ||
            (unanswered && answered.has(q)) ||
            !(topic + " " + q).toLowerCase().includes(query.toLowerCase())
          )
            return "";
          return (
            '<button class="prompt" data-prompt="' +
            i +
            '"><span class="label">' +
            escapeHTML(topic) +
            "<b></b></span><h3>" +
            escapeHTML(q) +
            "</h3>" +
            (answered.has(q)
              ? '<span class="small">Already answered</span>'
              : "") +
            "</button>"
          );
        })
        .join("") || "<p>No matches. Try another topic.</p>";
    document.querySelectorAll("[data-prompt]").forEach(
      (b) =>
        (b.onclick = () => {
          const i = +b.dataset.prompt;
          chosen = chosen.includes(i)
            ? chosen.filter((x) => x !== i)
            : [...chosen, i];
          update();
        }),
    );
    update();
  }
  $("#search").value = query;
  $("#topic").value = filter;
  $("#unused").checked = unanswered;
  $("#search").oninput = (e) => {
    query = e.target.value;
    display();
  };
  $("#topic").onchange = (e) => {
    filter = e.target.value;
    display();
  };
  $("#unused").onchange = (e) => {
    unanswered = e.target.checked;
    display();
  };
  $("#begin").onclick = () => {
    session ||= crypto.randomUUID();
    choice = chosen[0];
    prepare();
  };
  display();
}
function savedStory(s) {
  if (chosen[0] === choice) chosen.shift();
  active = null;
  const more = chosen.length > 0;
  modal(
    "Story saved",
    "<h2>" +
      escapeHTML(s.title) +
      "</h2><p>" +
      (papa
        ? s.saved
          ? "Saved to your linked folder."
          : "Saved in this browser only. Open Backups to save a copy or retry."
        : "Audio saved.") +
      " Keep this tab open for transcription. You can record another answer now.</p>" +
      (more
        ? "<p>Up next · " + escapeHTML(prompts[chosen[0]][1]) + "</p>"
        : "") +
      '<button class="primary" id="continue">' +
      (more ? "Next question" : "Choose another prompt") +
      '</button><button id="end">Finish session</button>',
  );
  $("#continue").onclick = () => {
    if (more) {
      choice = chosen[0];
      prepare();
    } else {
      closePanel();
      location.hash = "prompts";
      render();
    }
  };
  $("#end").onclick = () => {
    session = "";
    chosen = [];
    closePanel();
    location.hash = "chapters";
    render();
  };
}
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
  if (papa) {
    const first = !papa.current;
    for (const selector of ["nav", "#export", ".storage"])
      $(selector).hidden = first;
    if (first) return landing();
    if (!$("#books")) {
      const button = document.createElement("button");
      button.id = "books";
      button.className = "link";
      button.onclick = library;
      $(".storage").prepend(button);
    }
    $("#books").textContent = bookTitle() + " ▾";
  }
  if (page === "prompts") return choosePrompts();
  const home = page === "home";
  const list = stories;
  $("main").innerHTML =
    (home
      ? '<section class="hero welcome"><div class="label">' +
        icon("coffee") +
        " Coffee with Papa</div><h1>" +
        escapeHTML(bookTitle()) +
        '</h1><p>Choose a question or two for today’s conversation.</p><div class="actions"><a class="primary" href="#prompts">' +
        icon("message-circle") +
        (chosen.length ? "Resume session" : "Choose prompts") +
        '</a><button id="record">Record or upload</button></div></section>'
      : "") +
    '<div class="section"><h2>' +
    (home ? "Recent chapters" : "All chapters") +
    '</h2><a class="link" href="' +
    (home && list.length ? "#chapters" : "#prompts") +
    '">' +
    (home && list.length ? "View all" : "Add a story") +
    icon("arrow-right") +
    "</a></div>" +
    (!list.length
      ? '<p class="empty">Your first recording or upload will appear here.</p>'
      : "") +
    '<div class="grid">' +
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
          icon("audio-lines") +
          statusText(s) +
          "</div></div></button>",
      )
      .join("") +
    "</div>";
  document
    .querySelectorAll(".card")
    .forEach((b) => (b.onclick = () => openStory(list[b.dataset.index])));
  if ($("#record"))
    $("#record").onclick = () => {
      session = crypto.randomUUID();
      chosen = [];
      prepare(true);
    };
}
window.onhashchange = () => {
  render();
  scrollTo(0, 0);
};
async function refresh() {
  try {
    stories = await api();
    if (location.hash !== "#prompts" || !$("#questions")) render();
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

let customQuestion = false;
function prepare(custom = false) {
  customQuestion = custom;
  modal(
    "Coffee with Papa",
    "<h2>" +
      (custom ? "Ask your own question" : escapeHTML(prompts[choice][1])) +
      '</h2><input aria-label="Chapter title" id="title" maxlength="200" placeholder="Chapter title or question"><p>Ask everyone before recording. ' +
      (window.papa
        ? "Keep this tab open for English transcription. Your first story downloads a speech model. Audio saves here and in your folder if linked."
        : "Your audio stays on this server. After you finish, Whisper will transcribe it in English.") +
      '</p><div class="actions"><button class="primary" id="start">' +
      icon("mic") +
      'Start recording</button><button id="upload">' +
      icon("upload") +
      'Upload recording</button></div><input hidden type="file" accept="audio/*,video/mp4" id="file"><p role="alert" id="error" hidden></p>',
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
      "?" +
        new URLSearchParams({
          title,
          cover: prompts[choice][2],
          question: customQuestion ? title : prompts[choice][1],
          session,
        }),
      { method: "POST", body: blob },
    );
    pending = null;
    savedStory(s);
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
    "<h2>" +
      escapeHTML(bookTitle()) +
      "</h2><p>" +
      (ready
        ? "Download " +
          stories.length +
          " chapter(s) in recording order as an editable Word document. Audio files are available separately in each chapter."
        : stories.length
          ? "Finish all transcripts before exporting. Open any chapter with missing text to retry or type it in."
          : "Record your first story to start your Word manuscript.") +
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
      else location.hash = "prompts";
    };
};

if (window.papa)
  $("#backups").onclick = () => window.papa.controls(modal, refresh);

if (papa) {
  papa.link = startBook;
  if (sessionStorage.getItem("return-to-drive")) {
    sessionStorage.removeItem("return-to-drive");
    if (papa.current) papa.controls(modal, refresh);
  }
  const draft = sessionStorage.getItem("book-draft");
  if (draft) {
    sessionStorage.removeItem("book-draft");
    const { title, link } = JSON.parse(draft);
    startBook(title, link, "microsoft");
    if (!papa.drive.account())
      $("#problem").textContent = "Sign-in didn’t finish. Please try again.";
  }
}
