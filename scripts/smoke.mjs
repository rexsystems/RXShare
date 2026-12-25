// Goes through the things that depend on what is installed around the app (native modules, ffmpeg, a writable volume)
// against a running, empty RXShare. CI does this with the Docker image before publishing it.
//   node scripts/smoke.mjs http://localhost:6910          first run: sets it up and uploads
//   node scripts/smoke.mjs http://localhost:6910 again    after a restart: everything is still there
import { readFile } from "node:fs/promises";

const [base, again] = process.argv.slice(2);
const account = { email: "smoke@example.com", password: "smoke-test-password", username: "smoke" };
const cookies = new Map();
let csrf = "";

function check(name, ok, detail = "") {
  console.log(`${ok ? "ok  " : "FAIL"} ${name}${ok || !detail ? "" : `: ${detail}`}`);
  if (!ok) process.exitCode = 1;
  return ok;
}

async function call(path, init = {}) {
  const res = await fetch(base + path, {
    redirect: "manual", ...init,
    headers: { Cookie: [...cookies].map(([k, v]) => `${k}=${v}`).join("; "), "X-CSRF-Token": csrf, ...init.headers },
  });
  for (const c of res.headers.getSetCookie()) { const [, k, v] = c.match(/^([^=]+)=([^;]*)/); cookies.set(k, v); }
  return res;
}
const post = (path, body) => call(path, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });

for (let i = 0; ; i++) {
  if (await fetch(`${base}/api/system-settings/public`).then((r) => r.ok, () => false)) break;
  if (i === 60) { check("the server starts", false); process.exit(1); }
  await new Promise((r) => setTimeout(r, 1000));
}

const page = await (await call(again ? "/auth/login" : "/setup")).text();
csrf = page.match(/csrf-token" content="([0-9a-f]+)"/)?.[1] ?? page.match(/content="([0-9a-f]+)" name="csrf-token"/)?.[1] ?? "";
check("the first page renders", csrf !== "");

if (again) {
  const login = await post("/api/auth/login", account);
  check("the account survived the restart", login.ok, await login.text());
  const months = await (await call("/api/library/buckets")).json();
  check("so did the photos", months.length > 0, JSON.stringify(months));
  process.exit();
}

const config = await post("/api/setup/config", { dbType: "sqlite", storageType: "local" });
check("database and storage work", config.ok, await config.clone().text());
const signup = await post("/api/auth/signup", { ...account, isSetup: true, siteName: "Smoke test" });
check("the first account is created", signup.ok, await signup.clone().text());

for (const [file, type] of [["sample.heic", "image/heic"], ["sample.mp4", "video/mp4"]]) {
  const body = await readFile(new URL(`./smoke/${file}`, import.meta.url));
  const res = await call("/api/upload", { method: "POST", headers: { "Content-Type": type, "X-File-Name": file }, body });
  const upload = await res.json();
  if (!check(`${file} uploads`, res.ok, JSON.stringify(upload))) continue;
  const thumb = await call(`/api/media/${upload.id}/thumb`);
  check(`${file} has a thumbnail`, thumb.headers.get("content-type") === "image/webp", `${thumb.status} ${thumb.headers.get("content-type")}`);
  const original = Buffer.from(await (await call(`/api/media/${upload.id}/original`)).arrayBuffer());
  check(`${file} comes back unchanged`, original.equals(body));
}

// Smart search: the native runtime, the models in the image and the thread that uses them
const people = async () => (await call("/api/people")).json();
if (!check("smart search has its models", (({ supported, available }) => supported && available)((await people()).status), JSON.stringify((await people()).status))) process.exit(1);
await post("/api/people", { action: "enable" });
await post("/api/people", { action: "find", on: true });
let smart;
for (let i = 0; i < 120; i++) {
  smart = (await people()).status;
  if (smart.models.phase === "failed" || (smart.models.phase === "ready" && smart.remaining.vectors + smart.remaining.faces === 0)) break;
  await new Promise((r) => setTimeout(r, 1000));
}
check("it reads the photos", smart.models.phase === "ready" && smart.remaining.vectors + smart.remaining.faces === 0, JSON.stringify(smart));
const search = async (q) => (await (await call(`/api/library/buckets?q=${encodeURIComponent(q)}`)).json()).reduce((n, b) => n + b.count, 0);
check('"mountains" finds the picture of mountains', (await search("mountains")) === 1, String(await search("mountains")));
check('"birthday cake" finds nothing', (await search("birthday cake")) === 0);

const { token } = await (await post("/api/tokens", { name: "phone", scope: "backup" })).json();
const dav = (path, init) => fetch(`${base}/dav${path}`, { ...init, headers: { Authorization: `Basic ${Buffer.from(`smoke:${token}`).toString("base64")}`, ...init.headers } });
check("phone backup accepts a file", (await dav("/Phone/note.txt", { method: "PUT", body: "hello" })).status === 201);
check("and lists it", (await (await dav("/Phone/", { method: "PROPFIND", headers: { Depth: "1" } })).text()).includes("/dav/Phone/note.txt"));
for (const path of ["/dashboard", "/dashboard/photos", "/dashboard/albums", "/dashboard/people", "/dashboard/map", "/dashboard/settings", "/dashboard/admin"]) check(`${path} renders`, (await call(path)).status === 200);
