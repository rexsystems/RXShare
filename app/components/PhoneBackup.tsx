import { useState } from "react";
import { useRevalidator } from "react-router";
import { Check, Copy, Smartphone } from "lucide-react";
import { useToast } from "~/components/ui/use-toast";
import { getCsrfToken } from "~/lib/csrf";
import { countLabel } from "~/lib/photos";
import { formatRelativeDate } from "~/lib/utils-format";

interface Device { id: string; name: string; created_at: string; last_used_at: string | null }

const send = (method: string, body: unknown) =>
  fetch("/api/tokens", { method, headers: { "Content-Type": "application/json", "X-CSRF-Token": getCsrfToken() ?? "" }, body: JSON.stringify(body) });

function Field({ label, value }: { label: string; value: string }) {
  const [copied, setCopied] = useState(false);
  const { toast } = useToast();
  const copy = async () => {
    // Browsers only offer the clipboard on https, and home servers often are not
    try { await navigator.clipboard.writeText(value); setCopied(true); setTimeout(() => setCopied(false), 1500); }
    catch { toast({ title: "Select the text to copy it", description: "This browser only allows the copy button over https." }); }
  };
  return (
    <div className="flex items-center gap-2 border-b border-border py-2 last:border-0">
      <dt className="w-20 shrink-0 text-sm text-muted-foreground">{label}</dt>
      <dd className="min-w-0 flex-1 select-all break-all font-mono text-sm text-foreground">{value}</dd>
      <button type="button" onClick={copy} aria-label={`Copy ${label.toLowerCase()}`} className="flex size-10 shrink-0 items-center justify-center rounded-md text-muted-foreground hover:bg-white/10 hover:text-foreground">
        {copied ? <Check className="size-4 text-primary" aria-hidden /> : <Copy className="size-4" aria-hidden />}
      </button>
    </div>
  );
}

/** Settings section for WebDAV: one password per phone, and what to type into the app. */
export function PhoneBackup({ username, devices, files }: { username: string; devices: Device[]; files: number }) {
  const { toast } = useToast();
  const { revalidate } = useRevalidator();
  const [name, setName] = useState("");
  const [password, setPassword] = useState<string | null>(null);

  const add = async (e: React.FormEvent) => {
    e.preventDefault();
    const res = await send("POST", { name: name.trim() || "Phone", scope: "backup" });
    const body = await res.json().catch(() => null);
    if (!res.ok) { toast({ title: "Could not add the phone", description: body?.error, variant: "destructive" }); return; }
    setPassword(body.token);
    setName("");
    void revalidate();
  };
  const remove = async (device: Device) => {
    if (!confirm(`Stop backups from ${device.name}? Photos already here stay.`)) return;
    await send("DELETE", { id: device.id });
    void revalidate();
  };

  return (
    <section id="phone-backup" className="space-y-6 rounded-lg border border-border bg-card p-8">
      <div>
        <h3 className="text-xl font-semibold text-foreground">Phone backup</h3>
        <p className="mt-2 max-w-[65ch] text-sm text-muted-foreground">
          A sync app on your phone sends new photos here by itself, also while RXShare is closed. PhotoSync works on iPhone and Android, FolderSync on Android; any app that speaks WebDAV will do.
        </p>
      </div>

      {password ? (
        <div className="space-y-4">
          <p className="max-w-[65ch] text-sm text-foreground">In the app, add a WebDAV server with these details. The password is only shown now.</p>
          <dl className="rounded-md border border-border bg-background px-4 py-1">
            <Field label="Address" value={`${window.location.origin}/dav`} />
            <Field label="Username" value={username} />
            <Field label="Password" value={password} />
          </dl>
          <ol className="max-w-[65ch] list-decimal space-y-1.5 pl-5 text-sm text-muted-foreground">
            <li>Choose the camera roll (on Android the DCIM folder) as the source, and a folder named after the phone as the target.</li>
            <li>Pick one-way sync, from the phone to the server.</li>
            <li>Turn on automatic transfer in the app: on a schedule, while charging, or on your home Wi-Fi.</li>
          </ol>
          <button type="button" onClick={() => setPassword(null)} className="min-h-10 rounded-md border border-border px-4 text-sm font-medium hover:bg-white/10">Done</button>
        </div>
      ) : (
        <form onSubmit={add} className="flex flex-wrap gap-2">
          <input aria-label="Phone name" placeholder="Phone name, such as Pixel 9" value={name} maxLength={100} onChange={(e) => setName(e.target.value)}
            className="min-w-0 flex-1 basis-56 rounded-lg border border-[var(--control-border)] bg-background px-4 py-2.5 text-sm text-foreground focus:border-primary focus:outline-none" />
          <button type="submit" className="rounded-lg bg-primary px-4 py-2.5 text-sm font-semibold text-primary-foreground hover:bg-[var(--primary-hover)]">Add phone</button>
        </form>
      )}

      {devices.length > 0 && (
        <ul className="divide-y divide-border border-y border-border">
          {devices.map((d) => (
            <li key={d.id} className="flex items-center gap-3 py-3">
              <Smartphone className="size-5 shrink-0 text-muted-foreground" aria-hidden />
              <span className="min-w-0 flex-1">
                <span className="block truncate text-sm font-medium text-foreground">{d.name}</span>
                <span className="block text-xs text-muted-foreground">{d.last_used_at ? `Last connected ${formatRelativeDate(d.last_used_at)}` : "Has not connected yet"}</span>
              </span>
              <button type="button" onClick={() => remove(d)} className="min-h-10 rounded-md px-3 text-sm text-muted-foreground hover:bg-red-500/10 hover:text-red-300">Remove</button>
            </li>
          ))}
        </ul>
      )}
      <p className="max-w-[65ch] text-sm text-muted-foreground">
        {files > 0 && `${countLabel(files, "file")} backed up so far. `}Backed-up photos are private. Deleting one on the phone keeps it here, and deleting one here does not bring it back with the next backup.
      </p>
    </section>
  );
}
