import { PublicClientApplication } from "@azure/msal-browser";

// One registration per deployment. This file contains no credentials.
const validId = (value) =>
  typeof value === "string" &&
  /^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/i.test(value);
const scopes = ["Files.ReadWrite.AppFolder"];
const api = "https://graph.microsoft.com/v1.0";
let client;
export async function initialize() {
  const response = await fetch(new URL("microsoft.json", location.href), {
    cache: "no-store",
    signal: AbortSignal.timeout(8000),
  });
  if (!response.ok) throw Error("Cannot load Microsoft sign-in settings.");
  const { clientId } = await response.json();
  if (!clientId) return;
  if (!validId(clientId)) throw Error("Invalid Microsoft sign-in settings.");
  const app = new PublicClientApplication({
    auth: {
      clientId,
      authority: "https://login.microsoftonline.com/consumers",
      redirectUri: new URL("./", location.href).href,
      navigateToLoginRequestUrl: false,
    },
    cache: { cacheLocation: "localStorage" },
  });
  await app.initialize();
  client = app;
  const result = await client.handleRedirectPromise();
  if (result?.account) client.setActiveAccount(result.account);
}
export const configured = () => !!client;
export const identity = () =>
  client?.getActiveAccount()?.username || "Microsoft account";
export async function disconnect() {
  const user = client?.getActiveAccount();
  if (!user) return;
  await client.clearCache({ account: user });
  client.setActiveAccount(null);
}
export const account = () => client?.getActiveAccount()?.homeAccountId;
export async function login() {
  if (!client) throw Error("Microsoft sign-in is not available yet.");
  try {
    await client.loginRedirect({ scopes, prompt: "select_account" });
  } catch {
    sessionStorage.removeItem("book-draft");
    throw Error("Microsoft sign-in could not start. Reload and try again.");
  }
}
async function graph(path, options = {}) {
  const url = path.startsWith("/") ? api + path : path;
  if (!url.startsWith(api + "/")) throw Error("Unexpected Microsoft address.");
  const user = client.getActiveAccount();
  if (!user) throw Error("Sign in to Microsoft first.");
  const { accessToken } = await client.acquireTokenSilent({
    scopes,
    account: user,
  });
  const response = await fetch(url, {
    ...options,
    headers: { ...options.headers, Authorization: "Bearer " + accessToken },
  });
  if (!response.ok)
    throw Error(
      response.status === 409
        ? "A folder with this name already exists. Open it or choose another name."
        : "OneDrive request failed (" +
            response.status +
            "). Check your connection and sign in again.",
    );
  return response.json();
}
const item = (id) => "/me/drive/items/" + encodeURIComponent(id);
const post = (data) => ({
  method: "POST",
  headers: { "Content-Type": "application/json" },
  body: JSON.stringify(data),
});
async function children(id) {
  const result = [];
  let next = item(id) + "/children";
  while (next) {
    const page = await graph(next);
    result.push(...page.value);
    next = page["@odata.nextLink"];
  }
  return result;
}
function descriptor(dir) {
  return { cloud: true, id: dir.id, name: dir.name, owner: account() };
}
export async function folders() {
  const root = await graph("/me/drive/special/approot");
  return (await children(root.id)).filter((d) => d.folder).map(descriptor);
}
export async function newFolder(title) {
  const root = await graph("/me/drive/special/approot");
  return descriptor(
    await graph(
      item(root.id) + "/children",
      post({
        name: title,
        folder: {},
        "@microsoft.graph.conflictBehavior": "fail",
      }),
    ),
  );
}
export function connected(dir) {
  return dir.owner === account() && !!dir.owner;
}
export async function upload(dir, name, blob) {
  if (!connected(dir))
    throw Error("Sign in with the Microsoft account linked to this book.");
  const path = item(dir.id) + ":/" + encodeURIComponent(name) + ":";
  if (blob.size <= 4 * 1024 ** 2) {
    return graph(path + "/content", {
      method: "PUT",
      body: blob,
      headers: { "Content-Type": "application/octet-stream" },
    });
  }
  const { uploadUrl } = await graph(
    path + "/createUploadSession",
    post({ item: { "@microsoft.graph.conflictBehavior": "replace" } }),
  );
  if (!uploadUrl.startsWith("https://"))
    throw Error("Invalid upload destination.");
  // OneDrive upload URLs are preauthorized. Never forward the Graph token.
  const chunk = 10 * 320 * 1024;
  for (let start = 0; start < blob.size; start += chunk) {
    const end = Math.min(start + chunk, blob.size);
    const response = await fetch(uploadUrl, {
      method: "PUT",
      headers: {
        "Content-Range": "bytes " + start + "-" + (end - 1) + "/" + blob.size,
      },
      body: blob.slice(start, end),
    });
    if (!response.ok || (end === blob.size && response.status === 202))
      throw Error("Upload interrupted. Retry from OneDrive.");
  }
}
export async function pull(dir, known, restore) {
  if (!connected(dir)) throw Error("Sign in to the linked account.");
  let count = 0;
  for (const file of await children(dir.id)) {
    if (!file.name.endsWith(".zip") || known.has(file.name.slice(11, -4)))
      continue;
    const url = file["@microsoft.graph.downloadUrl"];
    if (!url?.startsWith("https://"))
      throw Error("Unable to retrieve this chapter from OneDrive.");
    const response = await fetch(url);
    if (!response.ok) throw Error("Download interrupted.");
    count += await restore(await response.blob(), true);
  }
  return count;
}
