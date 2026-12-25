import { existsSync } from "fs";
import { createRequire } from "module";
import { availableParallelism } from "os";
import { join } from "path";
import { Worker } from "worker_threads";
import { modelsDir } from "./models";

export interface FoundFace { x: number; y: number; w: number; h: number; score: number; vector: Int8Array }
export interface Seen { vector: Int8Array | null; faces: FoundFace[] | null }

const IDLE = 5 * 60 * 1000;
let worker: Worker | null = null;
let idle: NodeJS.Timeout | undefined;
let nextId = 1;
const waiting = new Map<number, { resolve: (r: any) => void; reject: (e: Error) => void }>();

const script = join(process.cwd(), "workers", "vision.cjs");
let supported: boolean | null = null;
/** The runtime has builds for Linux (glibc), macOS on Apple chips and Windows. Elsewhere the feature stays off. */
export function visionSupported(): boolean {
  if (supported === null) {
    try { createRequire(join(process.cwd(), "package.json"))("onnxruntime-node"); supported = existsSync(script); }
    catch { supported = false; }
  }
  return supported;
}

function stop(error: Error) {
  clearTimeout(idle);
  const old = worker;
  worker = null;
  void old?.terminate();
  for (const w of waiting.values()) w.reject(error);
  waiting.clear();
}

function ask<T>(message: Record<string, unknown>): Promise<T> {
  if (!worker) {
    // Half of the processor at most, so browsing stays quick while a large library is being read
    const w = new Worker(script, { workerData: { models: modelsDir(), threads: Math.min(4, Math.max(1, Math.floor(availableParallelism() / 2))) } });
    w.on("message", ({ id, result, error }) => {
      const call = waiting.get(id);
      waiting.delete(id);
      if (error) call?.reject(new Error(error)); else call?.resolve(result);
    });
    w.on("error", (err) => { if (worker === w) stop(err as Error); });
    w.on("exit", () => { if (worker === w) stop(new Error("The image reader stopped")); });
    w.unref();
    worker = w;
  }
  // The models take about 400 MB of memory, given back when nothing has needed them for a while
  clearTimeout(idle);
  idle = setTimeout(() => { if (waiting.size === 0) stop(new Error("idle")); }, IDLE);
  idle.unref();
  return new Promise((resolve, reject) => {
    const id = nextId++;
    const timer = setTimeout(() => { if (waiting.has(id)) stop(new Error("The image reader took too long")); }, 120_000);
    const finish = <A,>(fn: (a: A) => void) => (a: A) => { clearTimeout(timer); fn(a); };
    waiting.set(id, { resolve: finish(resolve), reject: finish(reject) });
    worker!.postMessage({ id, ...message });
  });
}

export const lookAt = (image: Buffer, want: { clip: boolean; faces: boolean }) => ask<Seen>({ image: new Uint8Array(image), ...want });
export const readWords = async (tokens: number[]) => (await ask<{ vector: Int8Array }>({ tokens })).vector;
