import { getCsrfToken } from "~/lib/csrf";

const MB = 1024 * 1024;
const WHOLE = 16 * MB; // up to here a file goes in one request
const [SMALLEST, LARGEST] = [MB / 2, 64 * MB];
const TRIES = 12;

const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
const wallClock = (ms: number) => new Date(ms - new Date(ms).getTimezoneOffset() * 60_000).toISOString().slice(0, 19);

interface Answer { status: number; body: any }

/** fetch() cannot report upload progress, so this is still XMLHttpRequest. Status 0 means the connection failed. */
function request(method: string, url: string, body: Blob | string, headers: Record<string, string>, onProgress?: (bytes: number) => void): Promise<Answer> {
  return new Promise((resolve) => {
    const xhr = new XMLHttpRequest();
    if (onProgress) xhr.upload.addEventListener("progress", (e) => onProgress(e.loaded));
    xhr.addEventListener("load", () => { let json: any = null; try { json = JSON.parse(xhr.responseText); } catch {} resolve({ status: xhr.status, body: json }); });
    xhr.addEventListener("error", () => resolve({ status: 0, body: null }));
    xhr.open(method, url);
    const csrf = getCsrfToken();
    if (csrf) xhr.setRequestHeader("X-CSRF-Token", csrf);
    for (const [name, value] of Object.entries(headers)) xhr.setRequestHeader(name, value);
    xhr.send(body);
  });
}

export interface Sent { id?: string; duplicate?: boolean; error?: string }

/** The server's own answers are JSON; a proxy in front of it answers with a page of its own */
const isFinal = (a: Answer) => a.body?.error || a.body?.file_name;
const read = (a: Answer): Sent =>
  a.status === 409 && a.body?.existingId ? { id: a.body.existingId, duplicate: true }
    : a.body?.file_name ? { id: a.body.id, duplicate: !!a.body.reused }
      : { error: a.body?.error || (a.status === 0 ? "Connection lost" : a.status === 413 ? "Too large for the proxy in front of RXShare" : "Upload failed") };

/**
 * Uploads one file. Small ones go in a single request. Large ones, and any the proxy finds too big, go in pieces: those
 * survive a lost connection, and carry on where they stopped when the same file is picked again after closing the page.
 */
export async function sendFile(file: File, options: { private: boolean }, onProgress: (bytes: number) => void): Promise<Sent> {
  const modified = wallClock(file.lastModified || Date.now());

  let piece = 8 * MB;
  let largest = LARGEST;
  if (file.size <= WHOLE) {
    const answer = await request("POST", "/api/upload", file, {
      "Content-Type": file.type || "application/octet-stream", "X-File-Name": encodeURIComponent(file.name), "X-Modified": modified,
      ...(options.private ? { "X-Visibility": "private" } : {}),
    }, onProgress);
    if (isFinal(answer) || (answer.status !== 0 && answer.status !== 413 && answer.status < 500)) return read(answer);
    if (answer.status === 413) piece = largest = MB;
  }

  const attempt = crypto.getRandomValues(new Uint32Array(3)).join("-");
  const headers = { "X-Attempt": attempt };
  const open = () => request("POST", "/api/upload/session",
    JSON.stringify({ name: file.name, type: file.type, size: file.size, modified, private: options.private }), { ...headers, "Content-Type": "application/json" });

  let state = await open();
  for (let failures = 0; ;) {
    if (isFinal(state)) return read(state);
    if (state.status !== 200) {
      if ((state.status !== 0 && state.status < 500 && state.status !== 408 && state.status !== 429) || ++failures > TRIES) return read(state);
      await wait(Math.min(30_000, 500 * 2 ** failures));
      state = await open();
      continue;
    }
    if (state.body.busy) { // the server is still working on the last piece it got
      await wait(2000);
      state = await open();
      continue;
    }

    const { id, offset } = state.body as { id: string; offset: number };
    onProgress(offset);
    const end = Math.min(offset + piece, file.size);
    const started = Date.now();
    const answer = await request("PUT", `/api/upload/session/${id}?offset=${offset}`, file.slice(offset, end), { ...headers, "Content-Type": "application/octet-stream" },
      (bytes) => onProgress(Math.min(offset + bytes, file.size)));

    if (answer.status === 413 && !answer.body?.error && piece > SMALLEST) { piece = largest = Math.max(SMALLEST, piece / 4); continue; }
    if (answer.status === 200 && end - offset === piece) {
      failures = 0;
      // Pieces of a few seconds each: little is lost when one fails, and a fast line is not slowed down by the gaps
      const seconds = (Date.now() - started) / 1000;
      if (seconds < 3) piece = Math.min(largest, piece * 2); else if (seconds > 20) piece = Math.max(SMALLEST, piece / 2);
    }
    state = answer;
  }
}
