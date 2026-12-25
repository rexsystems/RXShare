import { csrfHeaders } from "~/lib/csrf";

/** JSON call to this server's own API with the CSRF token. Throws with the server's message when it fails. */
export async function api<T = any>(method: "GET" | "POST" | "PATCH" | "PUT" | "DELETE", path: string, body?: unknown): Promise<T> {
  const res = await fetch(path, {
    method,
    headers: method === "GET" ? undefined : csrfHeaders({ "Content-Type": "application/json" }),
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const data = await res.json().catch(() => null);
  if (!res.ok) throw new Error(data?.error || "Something went wrong. Try again.");
  return data;
}

export type BatchAction =
  | "favorite" | "unfavorite" | "archive" | "unarchive" | "public" | "private"
  | "trash" | "restore" | "delete" | "add_to_album" | "remove_from_album" | "date";

export const batch = (action: BatchAction, ids: Iterable<string>, extra: Record<string, unknown> = {}) =>
  api<{ count: number }>("POST", "/api/library/batch", { action, ids: [...ids], ...extra });

/** Starts a normal browser download */
export function saveUrl(url: string) {
  const a = document.createElement("a");
  a.href = url;
  a.download = "";
  document.body.append(a);
  a.click();
  a.remove();
}

export async function downloadZip(ids: string[], name = "rxshare-photos.zip") {
  const res = await fetch("/api/download-zip", { method: "POST", headers: csrfHeaders({ "Content-Type": "application/json" }), body: JSON.stringify({ ids }) });
  if (!res.ok) throw new Error((await res.json().catch(() => null))?.error || "Could not create the zip");
  const url = URL.createObjectURL(await res.blob());
  const a = document.createElement("a");
  a.href = url;
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
}

export async function copyText(text: string): Promise<boolean> {
  try { await navigator.clipboard.writeText(text); return true; } catch {}
  // The clipboard API needs HTTPS; plain http:// on a home network still gets the old way
  const box = document.createElement("textarea");
  box.value = text;
  box.style.cssText = "position:fixed;opacity:0";
  (document.querySelector("[role=dialog]") ?? document.body).append(box);
  box.select();
  const ok = document.execCommand("copy");
  box.remove();
  return ok;
}
