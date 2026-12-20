import { build } from "esbuild";
import { mkdir, readFile, writeFile, copyFile } from "node:fs/promises";
const dir = "docs/";
await mkdir(dir + "icons", { recursive: true });
const copy = (file, name) => copyFile(file, dir + name);
const read = (name) => readFile("public/" + name, "utf8");
const html = (await read("index.html"))
  .replace('src="/app.js"', 'src="app.js"')
  .replace('href="/styles.css"', 'href="styles.css"')
  .replaceAll("/icons/", "icons/")
  .replace(
    "<main",
    '<aside class="wrap storage"><span id="state">Stories are saved in this browser</span><button class="link" id="backups">Backups</button></aside><main',
  );
await writeFile(dir + "index.html", html);
await writeFile(
  dir + "styles.css",
  (await read("styles.css")).replaceAll(/\/font\/([a-z-]+)/g, "$1.woff2") +
    ".storage{display:flex;align-items:center;justify-content:flex-end;gap:16px;padding-top:18px;font-size:14px;color:var(--muted)}.storage button{flex-shrink:0}main.wrap{padding-top:22px}#panel .small{overflow-wrap:anywhere}",
);
for (const family of ["dm-sans", "lora"])
  await copy(
    "node_modules/@fontsource-variable/" +
      family +
      "/files/" +
      family +
      "-latin-wght-normal.woff2",
    family + ".woff2",
  );
for (const file of [
  "prompts.js",
  "house.webp",
  "scene0.webp",
  "scene1.webp",
  "scene2.webp",
])
  await copy("public/" + file, file);
for (const file of [
  "transformers.min.js",
  "ort-wasm-simd-threaded.jsep.wasm",
  "ort-wasm-simd-threaded.jsep.mjs",
])
  await copy("node_modules/@huggingface/transformers/dist/" + file, file);
for (const name of [
  "house",
  "book-open",
  "message-circle",
  "download",
  "coffee",
  "mic",
  "shuffle",
  "arrow-right",
  "audio-lines",
  "calendar-days",
  "plus",
  "x",
  "upload",
  "square",
])
  await copy(
    "node_modules/lucide-static/icons/" + name + ".svg",
    "icons/" + name + ".svg",
  );
await copy("pages/worker.js", "worker.js");
await build({
  entryPoints: ["pages/browser.js"],
  bundle: true,
  minify: true,
  outfile: dir + "app.js",
});
await writeFile(dir + ".nojekyll", "");
let credits =
  'ONNX Runtime (MIT)\nCopyright (c) Microsoft Corporation\n\nPermission is hereby granted, free of charge, to any person obtaining a copy of this software and associated documentation files (the "Software"), to deal in the Software without restriction, including without limitation the rights to use, copy, modify, merge, publish, distribute, sublicense, and/or sell copies of the Software, and to permit persons to whom the Software is furnished to do so, subject to the following conditions:\nThe above copyright notice and this permission notice shall be included in all copies or substantial portions of the Software.\nTHE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY, FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM, OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE SOFTWARE.\n';
for (const name of [
  "@supabase/supabase-js",
  "@fontsource-variable/lora",
  "@fontsource-variable/dm-sans",
  "lucide-static",
  "@huggingface/transformers",
  "docx",
  "fflate",
  "idb",
]) {
  credits +=
    "\n" +
    name +
    "\n" +
    (await readFile("node_modules/" + name + "/LICENSE", "utf8"));
}
await writeFile(dir + "licenses.txt", credits);
await copy("supabase/setup.sql", "setup.sql");
