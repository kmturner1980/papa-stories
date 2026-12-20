const $ = (selector) => document.querySelector(selector);
const scenes = Array.from(document.querySelectorAll("section"));
const audio = $("audio");
const reduce = matchMedia("(prefers-reduced-motion: reduce)").matches;
const text = "When I was your age, Christmas morning began…";
const times = [0, 0, 10.71, 21.43, 32.14, 42.86, 53.57, 64.29];
let scene = 0,
  elapsed = 0,
  playing = false,
  sound = true,
  start = 0;
function shape(parent, tag, styles, letter = "") {
  const part = document.createElement(tag);
  part.style.cssText = styles;
  part.textContent = letter;
  parent.append(part);
  return part;
}
for (let i = 0; i < 54; i++) {
  shape(
    $("#glitter"),
    "i",
    "left:" +
      Math.random() * 100 +
      "%;top:" +
      Math.random() * 100 +
      "%;font-size:" +
      (Math.random() * 14 + 6) +
      "px;animation-delay:-" +
      Math.random() * 14 +
      "s",
    i % 3 ? "·" : "✦",
  );
}
for (const holder of document.querySelectorAll(".lights")) {
  const lights = holder.parentNode
    .querySelector("img")
    .src.endsWith("papa.webp")
    ? [
        [78, 22],
        [80, 35],
        [73, 40],
        [85, 44],
        [84, 52],
        [72, 27],
        [76, 49],
      ]
    : [
        [32, 26],
        [54, 39],
        [39, 52],
        [61, 31],
        [71, 42],
      ];
  for (const [x, y] of lights)
    shape(
      holder,
      "i",
      "left:" +
        x +
        "%;top:" +
        y +
        "%;width:7%;aspect-ratio:1;animation-delay:-" +
        Math.random() * 5 +
        "s",
    );
}
"Jan Feb Mar Apr May Jun Jul Aug Sep Oct Nov Dec"
  .split(" ")
  .forEach((m, i) =>
    shape($(".months"), "span", "animation-delay:" + (i * 0.52 + 0.6) + "s", m),
  );
for (let i = 0; i < 32; i++)
  shape(
    $(".wave"),
    "i",
    "animation-delay:-" +
      Math.random() +
      "s;animation-duration:" +
      (Math.random() * 0.5 + 0.25) +
      "s",
  );
const steps = scenes.slice(1).map((section, i) => {
  const button = shape($("#steps"), "button", "");
  button.setAttribute("aria-label", section.querySelector("small").textContent);
  shape(button, "b", "");
  button.onclick = () => go(i + 1);
  return button;
});
function icon(button, name) {
  $(button + " use").setAttribute("href", "#" + name);
}
function volume(enabled) {
  sound = enabled;
  $("#music").setAttribute("aria-pressed", sound);
  $("#music span").textContent = sound ? "Music on" : "Music off";
  icon("#music", sound ? "sound" : "mute");
  audio.muted = !enabled;
}
function playAudio() {
  if (!playing || !sound) return;
  if (audio.ended && scene === 7) return;
  if (audio.readyState && Math.abs(audio.currentTime - elapsed) > 0.5)
    audio.currentTime = elapsed;
  audio.play().catch((error) => {
    if (error.name !== "AbortError") volume(false);
  });
}
function setPlayback(enabled) {
  playing = enabled;
  document.body.classList.toggle("paused", !playing);
  start = performance.now() - elapsed * 1000;
  if (playing) playAudio();
  else audio.pause();
  const finished = scene === 7;
  icon("#toggle", finished ? "replay" : playing ? "pause" : "play");
  $("#toggle").setAttribute(
    "aria-label",
    finished ? "Replay" : playing ? "Pause" : "Play",
  );
}
function show(n) {
  scenes[scene].hidden = true;
  scenes[scene].classList.remove("current");
  scene = n;
  scenes[scene].hidden = false;
  scenes[scene].classList.add("current");
  $("footer").hidden = !scene;
  $("#next").hidden = scene === 7;
  steps.forEach((b, i) => b.setAttribute("aria-current", i + 1 === scene));
  if (scene === 7) {
    icon("#toggle", "replay");
    $("#toggle").setAttribute("aria-label", "Replay");
  }
  paint();
}
function go(n) {
  const run = playing || scene === 0 || scene === 7;
  elapsed = times[n];
  show(n);
  audio.currentTime = elapsed;
  setPlayback(n === 0 ? false : run);
  if (!n) {
    document.body.classList.remove("paused");
    $("#open").focus();
  }
}
function paint() {
  if (!scene) return;
  const fraction =
    scene === 7
      ? 1
      : Math.max(
          0,
          (elapsed - times[scene]) / (times[scene + 1] - times[scene]),
        );
  $("#steps").style.setProperty(
    "--progress",
    Math.min(100, fraction * 100) + "%",
  );
  if (scene === 4)
    $("#writing").textContent = reduce
      ? text
      : text.slice(
          0,
          Math.max(0, Math.floor((fraction - 0.1) * text.length * 1.55)),
        );
}
function tick() {
  if (!playing) return;
  elapsed = (performance.now() - start) / 1000;
  if (scene < 7 && elapsed >= times[scene + 1]) show(scene + 1);
  paint();
  if (elapsed >= 74) {
    audio.pause();
    playing = false;
  }
}
function toggle() {
  if (scene === 7) go(1);
  else if (scene) setPlayback(!playing);
}
$("#open").onclick = () => go(1);
$("#next").onclick = () => go(Math.min(7, scene + 1));
$("#prev").onclick = () => go(Math.max(0, scene - 1));
$("#toggle").onclick = toggle;
$("#music").onclick = () => {
  volume(!sound);
  if (sound) playAudio();
};
document.addEventListener("keydown", (e) => {
  if (!scene) return;
  if (e.key === "ArrowLeft") $("#prev").click();
  if (e.key === "ArrowRight" && scene < 7) $("#next").click();
  if (e.key === " " && !e.target.closest("button,a")) {
    e.preventDefault();
    toggle();
  }
});
document.addEventListener("visibilitychange", () => {
  if (document.hidden && playing) setPlayback(false);
});
setInterval(tick, 75);
