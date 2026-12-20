// Personal Google Drive. Tokens live only in this tab.
const scope = "https://www.googleapis.com/auth/drive.file";
const host = "https://www.googleapis.com";
const api = host + "/drive/v3";
const folderType = "application/vnd.google-apps.folder";
let clientId, session, loading;
export async function initialize() {
  const response = await fetch(new URL("google.json", location.href), {
    cache: "no-store",
    signal: AbortSignal.timeout(8000),
  });
  if (!response.ok) return;
  const config = await response.json();
  if (!/^[a-z0-9-]+\.apps\.googleusercontent\.com$/i.test(config.clientId))
    return;
  clientId = config.clientId;
  // Load before a tap so the OAuth popup retains user activation on mobile.
  loading = new Promise((resolve) => {
    const script = document.createElement("script");
    script.src = "https://accounts.google.com/gsi/client";
    script.onload = () => resolve(true);
    script.onerror = () => resolve(false);
    document.head.append(script);
  });
}
export const configured = () => !!clientId;
export const account = () =>
  session?.until > Date.now() ? session.owner : undefined;
export const identity = () => (account() ? session.label : "");
export const connected = (dir) =>
  dir.provider === "google" && !!account() && dir.owner === account();
export function disconnect() {
  session = undefined;
}
export async function login() {
  if (!configured() || !(await loading))
    throw Error(
      "Google sign-in is unavailable. Check your connection and reload.",
    );
  const oauth = window.google.accounts.oauth2;
  const result = await new Promise((resolve, reject) => {
    const cancel = () =>
      reject(
        Error("Google sign-in didn’t finish. Allow popups and try again."),
      );
    oauth
      .initTokenClient({
        client_id: clientId,
        scope,
        include_granted_scopes: false,
        callback: (r) =>
          r.error || !r.access_token || !oauth.hasGrantedAllScopes(r, scope)
            ? cancel()
            : resolve(r),
        error_callback: cancel,
      })
      .requestAccessToken({ prompt: "select_account" });
  });
  const token = result.access_token;
  const info = await fetch(
    api + "/about?fields=user(permissionId,emailAddress,displayName)",
    { headers: { Authorization: "Bearer " + token } },
  );
  if (!info.ok)
    throw Error("Cannot verify this Drive. Check Google Drive API access.");
  const { user } = await info.json();
  if (!user?.permissionId) throw Error("Unable to identify this Drive.");
  session = {
    token,
    owner: user.permissionId,
    label: user.emailAddress || user.displayName || "Google account",
    until: Date.now() + 1000 * (Number(result.expires_in) - 30),
  };
}
async function request(url, owner, options = {}) {
  if (!owner || owner !== account())
    throw Error("Sign in to the Google account linked to this book.");
  if (new URL(url).origin !== host) throw Error("Invalid Drive address.");
  const response = await fetch(url, {
    ...options,
    headers: { ...options.headers, Authorization: "Bearer " + session.token },
  });
  if (response.status === 401) {
    disconnect();
    throw Error("Sign in to Google again and retry.");
  }
  if (!response.ok)
    throw Error(
      "Google Drive request failed (" +
        response.status +
        "). Check your connection and storage, then retry.",
    );
  return response;
}
const quote = (s) =>
  "'" + s.replaceAll("\\", "\\\\").replaceAll("'", "\\'") + "'";
async function list(owner, q) {
  const files = [];
  let pageToken;
  do {
    const params = new URLSearchParams({
      q: "trashed = false and " + q,
      fields: "nextPageToken,files(id,name)",
      pageSize: 1000,
    });
    if (pageToken) params.set("pageToken", pageToken);
    const page = await (await request(api + "/files?" + params, owner)).json();
    files.push(...page.files);
    pageToken = page.nextPageToken;
  } while (pageToken);
  return files;
}
const describe = (file, owner) => ({
  id: file.id,
  name: file.name,
  owner,
  cloud: true,
  provider: "google",
});
export async function folders() {
  const owner = account();
  const files = await list(
    owner,
    "mimeType = '" +
      folderType +
      "' and 'me' in owners and appProperties has { key='papaStories' and value='book' }",
  );
  return files.map((f) => describe(f, owner));
}
export async function newFolder(title) {
  const owner = account();
  const name = "Papa Stories - " + title;
  if ((await folders()).some((f) => f.name === name))
    throw Error("This book already exists. Choose its folder instead.");
  const res = await request(api + "/files?fields=id,name", owner, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      name,
      mimeType: folderType,
      appProperties: { papaStories: "book" },
    }),
  });
  return describe(await res.json(), owner);
}
const children = (dir) => quote(dir.id) + " in parents";
export async function upload(dir, name, blob) {
  if (!connected(dir))
    throw Error("Sign in with the Google account linked to this book.");
  const [existing] = await list(
    dir.owner,
    children(dir) + " and name = " + quote(name),
  );
  const path = existing ? "/" + encodeURIComponent(existing.id) : "";
  const type = blob.type.split(";")[0] || "application/octet-stream";
  const init = await request(
    host + "/upload/drive/v3/files" + path + "?uploadType=resumable",
    dir.owner,
    {
      method: existing ? "PATCH" : "POST",
      headers: {
        "Content-Type": "application/json; charset=UTF-8",
        "X-Upload-Content-Type": type,
        "X-Upload-Content-Length": String(blob.size),
      },
      body: JSON.stringify(existing ? { name } : { name, parents: [dir.id] }),
    },
  );
  const url = init.headers.get("Location");
  if (!url?.startsWith(host + "/"))
    throw Error("No Google Drive upload address returned.");
  // A resumable session accepts a single full upload and avoids building a multipart copy.
  await request(url, dir.owner, {
    method: "PUT",
    headers: { "Content-Type": type },
    body: blob,
  });
}
export async function pull(dir, known, restore) {
  if (!connected(dir)) throw Error("Reconnect Google Drive.");
  let count = 0;
  for (const file of await list(dir.owner, children(dir))) {
    const match = /^\d{4}-\d\d-\d\d-([a-f0-9-]{36})\.zip$/i.exec(file.name);
    if (!match || known.has(match[1])) continue;
    const response = await request(
      api + "/files/" + encodeURIComponent(file.id) + "?alt=media",
      dir.owner,
    );
    count += await restore(await response.blob(), true);
  }
  return count;
}
