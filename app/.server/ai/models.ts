import crypto from "crypto";
import { createWriteStream, existsSync } from "fs";
import { mkdir, readFile, rename, rm, stat, writeFile } from "fs/promises";
import { join } from "path";
import { Readable, Transform } from "stream";
import { pipeline } from "stream/promises";
import { hashFile } from "~/.server/incoming";
import type { SmartSearchStatus } from "~/lib/photos";

/**
 * Where the models for smart search are: the Docker image brings them along in models/. Other installations put the
 * same files in data/models, or set AI_MODELS_URL to a web address that has them. See models/build.py for how they are made.
 */
const BUNDLED = join(process.cwd(), "models");
const ADDED = join(process.cwd(), "data", "models");
const has = (dir: string) => existsSync(join(dir, "manifest.json"));
const source = () => process.env.AI_MODELS_URL?.replace(/\/+$/, "");
export const modelsDir = () => (has(BUNDLED) ? BUNDLED : ADDED);
export const modelsAvailable = () => has(BUNDLED) || has(ADDED) || !!source();

interface ModelFile { name: string; bytes: number; sha256: string }
let state: SmartSearchStatus["models"] = { phase: "missing", done: 0, total: 0 };
export const modelsState = () => state;

let running: Promise<boolean> | null = null;
/** Resolves to true once all models are in place, downloading them first where that is set up */
export function ensureModels(): Promise<boolean> {
  if (state.phase === "ready") return Promise.resolve(true);
  running ??= prepare().finally(() => { running = null; });
  return running;
}

function readManifest(text: string): ModelFile[] {
  const files = JSON.parse(text) as ModelFile[];
  if (!Array.isArray(files) || !files.length || !files.every((f) => /^[\w.-]+$/.test(f.name) && f.bytes > 0 && /^[0-9a-f]{64}$/.test(f.sha256))) throw new Error("the list of models is not readable");
  return files;
}

async function prepare(): Promise<boolean> {
  state = { phase: "downloading", done: 0, total: 0 };
  try {
    const dir = modelsDir();
    let manifest: string;
    if (has(dir)) manifest = await readFile(join(dir, "manifest.json"), "utf8");
    else {
      if (!source()) throw new Error("they are not installed");
      const res = await fetch(`${source()}/manifest.json`);
      if (!res.ok) throw new Error(`the download server answered ${res.status}`);
      manifest = await res.text();
      await mkdir(dir, { recursive: true });
    }
    const files = readManifest(manifest);
    state.total = files.reduce((n, f) => n + f.bytes, 0);
    for (const file of files) {
      const path = join(dir, file.name);
      const size = (await stat(path).catch(() => null))?.size;
      // Checked in full once per start: a damaged model crashes the reader instead of failing nicely
      if (size === file.bytes && await hashFile(path) === file.sha256) state.done += file.bytes;
      else if (dir === ADDED && source()) await fetchFile(file, path);
      else throw new Error(`${file.name} is ${size === undefined ? "missing" : "damaged"}`);
    }
    if (dir === ADDED && !has(ADDED)) await writeFile(join(dir, "manifest.json"), manifest);
    state = { phase: "ready", done: state.total, total: state.total };
    return true;
  } catch (err: any) {
    const reason = err?.cause?.code || err?.message || String(err);
    console.warn(`[rxshare] The smart search models cannot be used: ${reason}`);
    state = { ...state, phase: "failed", error: reason };
    return false;
  }
}

async function fetchFile(file: ModelFile, path: string): Promise<void> {
  const part = `${path}.part`;
  const before = state.done;
  for (let attempt = 1; ; attempt++) {
    try {
      const res = await fetch(`${source()}/${file.name}`);
      if (!res.ok || !res.body) throw new Error(`the download server answered ${res.status}`);
      const hash = crypto.createHash("sha256");
      const meter = new Transform({ transform(chunk, _enc, done) { hash.update(chunk); state.done += chunk.length; done(null, chunk); } });
      await pipeline(Readable.fromWeb(res.body as any), meter, createWriteStream(part));
      if (hash.digest("hex") !== file.sha256) throw new Error(`${file.name} arrived damaged`);
      await rename(part, path);
      return;
    } catch (err) {
      await rm(part, { force: true });
      state.done = before;
      if (attempt === 3) throw err;
      await new Promise((r) => setTimeout(r, 2000 * attempt));
    }
  }
}
