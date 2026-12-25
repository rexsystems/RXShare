import { useEffect, useState } from "react";
import { Copy } from "lucide-react";
import QRCode from "qrcode";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "~/components/ui/dialog";
import { btnPrimary, btnSecondary, CheckField, controlClass, PasswordField, SelectField } from "~/components/form";
import { toast } from "~/hooks/use-toast";
import { api, copyText } from "~/lib/library-api";
import { countLabel } from "~/lib/photos";

interface ShareDialogProps {
  album?: { id: string; name: string };
  ids?: string[];
  baseUrl?: string | null;
  onClose: () => void;
  onCreated?: () => void;
}

export const shareUrl = (code: string, baseUrl?: string | null) => `${baseUrl?.trim().replace(/\/$/, "") || window.location.origin}/share/${code}`;

export function ShareDialog({ album, ids = [], baseUrl, onClose, onCreated }: ShareDialogProps) {
  const [password, setPassword] = useState("");
  const [days, setDays] = useState("");
  const [download, setDownload] = useState(true);
  const [busy, setBusy] = useState(false);
  const [link, setLink] = useState<string | null>(null);
  const [qr, setQr] = useState("");

  useEffect(() => {
    if (link) QRCode.toDataURL(link, { width: 480, margin: 2 }).then(setQr).catch(() => {});
  }, [link]);

  const copy = async (url: string) => toast((await copyText(url)) ? { title: "Link copied" } : { title: "Copy the link by hand", description: "The browser did not allow copying." });

  const create = async () => {
    setBusy(true);
    try {
      const { code } = await api<{ code: string }>("POST", "/api/shares", {
        albumId: album?.id, ids, password: password || undefined, allowDownload: download,
        expiresAt: days ? new Date(Date.now() + Number(days) * 86400000).toISOString() : null,
      });
      const url = shareUrl(code, baseUrl);
      setLink(url);
      onCreated?.();
      await copy(url);
    } catch (err: any) {
      toast({ title: "Link not created", description: err.message, variant: "destructive" });
    } finally { setBusy(false); }
  };

  const what = album ? album.name : countLabel(ids.length);

  return (
    <Dialog open onOpenChange={(o) => { if (!o) onClose(); }}>
      <DialogContent className="z-[70] max-w-md">
        <DialogHeader>
          <DialogTitle className="pr-8">{link ? "Link ready" : `Share ${what}`}</DialogTitle>
          <DialogDescription>
            {link ? "Anyone with this link can open it, without an account." : album ? "Photos you add to the album later show up in the link too." : "The link shows only these, even if you add more photos later."}
          </DialogDescription>
        </DialogHeader>
        {link ? (
          <div className="space-y-4">
            <div className="flex gap-2">
              <label htmlFor="share-link" className="sr-only">Link</label>
              <input id="share-link" readOnly value={link} onFocus={(e) => e.target.select()} className={`${controlClass} text-ellipsis`} />
              <button type="button" onClick={() => copy(link)} className={`${btnPrimary} shrink-0 gap-2 px-4`}><Copy className="size-4" aria-hidden />Copy</button>
            </div>
            {qr && <img src={qr} alt="QR code for the link" className="mx-auto size-48 rounded-md" />}
            <div className="flex justify-end gap-2">
              {typeof navigator !== "undefined" && "share" in navigator && <button type="button" className={btnSecondary} onClick={() => void navigator.share({ title: what, url: link }).catch(() => {})}>Send to…</button>}
              <button type="button" className={btnSecondary} onClick={onClose}>Done</button>
            </div>
          </div>
        ) : (
          <form onSubmit={(e) => { e.preventDefault(); void create(); }} className="space-y-5">
            <PasswordField fieldId="share-password" label="Password" optional value={password} onChange={setPassword} autoComplete="new-password" />
            <SelectField fieldId="share-days" label="Link works for" value={days} onChange={setDays}
              options={[{ value: "", label: "As long as you keep it" }, { value: "1", label: "1 day" }, { value: "7", label: "7 days" }, { value: "30", label: "30 days" }, { value: "365", label: "1 year" }]} />
            <CheckField label="Allow downloads" checked={download} onChange={setDownload}
              description={download ? "Visitors get the original files, including camera details and where each photo was taken." : "Photos are shown at screen size without camera or location details. Videos always play from the original file."} />
            <div className="flex justify-end gap-2">
              <button type="button" className={btnSecondary} onClick={onClose}>Cancel</button>
              <button type="submit" className={btnPrimary} disabled={busy}>{busy ? "Creating…" : "Create link"}</button>
            </div>
          </form>
        )}
      </DialogContent>
    </Dialog>
  );
}
