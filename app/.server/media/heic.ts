import { Worker } from "worker_threads";

/**
 * iPhone HEIC photos: neither browsers (except Safari) nor sharp's prebuilt binaries can decode them.
 * libheif runs as WebAssembly and takes a second or two per photo, so it gets its own thread to keep the server responsive.
 */
const SOURCE = `
const { parentPort, workerData } = require("worker_threads");
require("heic-decode")({ buffer: workerData })
  .then(({ width, height, data }) => parentPort.postMessage({ width, height, data: new Uint8Array(data.buffer) }))
  .catch((err) => { throw err; });
`;

export function decodeHeic(buffer: Buffer): Promise<{ width: number; height: number; data: Buffer }> {
  return new Promise((resolve, reject) => {
    const worker = new Worker(SOURCE, { eval: true, workerData: new Uint8Array(buffer) });
    const timer = setTimeout(() => { void worker.terminate(); reject(new Error("HEIC decoding timed out")); }, 60_000);
    worker.once("message", (m) => { clearTimeout(timer); resolve({ width: m.width, height: m.height, data: Buffer.from(m.data.buffer) }); });
    worker.once("error", (e) => { clearTimeout(timer); reject(e); });
    worker.once("exit", () => { clearTimeout(timer); reject(new Error("HEIC decoder stopped")); });
  });
}
