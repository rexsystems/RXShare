import { useState } from "react";
import { btnPrimary, btnSecondary, TextField } from "~/components/form";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "~/components/ui/dialog";
import { toast } from "~/hooks/use-toast";
import { csrfHeaders } from "~/lib/csrf";
import { api } from "~/lib/library-api";
import { faceUrl, type Person } from "~/lib/photos";

/** Gives a face a name. A name that is already taken usually means the same person was found twice, so it offers to join them. */
export function NamePerson({ person, onClose, onDone }: { person: Pick<Person, "id" | "name" | "faceId">; onClose: () => void; onDone: (id: string) => void }) {
  const [name, setName] = useState(person.name ?? "");
  const [same, setSame] = useState<{ id: string; name: string } | null>(null);
  const [busy, setBusy] = useState(false);

  const save = async (keepApart: boolean) => {
    setBusy(true);
    try {
      const res = await fetch("/api/people", { method: "PATCH", headers: csrfHeaders({ "Content-Type": "application/json" }), body: JSON.stringify({ id: person.id, name, keepApart }) });
      const body = await res.json().catch(() => null);
      if (res.status === 409 && body?.same) { setSame(body.same); return; }
      if (!res.ok) throw new Error(body?.error || "Try again.");
      onDone(person.id);
    } catch (err: any) { toast({ title: "Name not saved", description: err.message, variant: "destructive" }); }
    finally { setBusy(false); }
  };
  const join = async () => {
    setBusy(true);
    try { await api("POST", "/api/people", { action: "merge", into: same!.id, ids: [person.id] }); onDone(same!.id); }
    catch (err: any) { toast({ title: "Not joined", description: err.message, variant: "destructive" }); setBusy(false); }
  };

  return (
    <Dialog open onOpenChange={(o) => { if (!o) onClose(); }}>
      <DialogContent className="max-w-sm">
        <DialogHeader>
          <DialogTitle>{same ? `Is this ${same.name} too?` : "Who is this?"}</DialogTitle>
          <DialogDescription className={same ? undefined : "sr-only"}>{same ? `You already have somebody called ${same.name}.` : "Type a name."}</DialogDescription>
        </DialogHeader>
        {person.faceId && <img src={faceUrl(person.faceId)} alt="" width={112} height={112} className="mx-auto size-28 rounded-full object-cover" />}
        {same ? (
          <div className="flex flex-wrap justify-end gap-2">
            <button type="button" className={btnSecondary} disabled={busy} onClick={() => save(true)}>No, someone else</button>
            <button type="button" className={btnPrimary} disabled={busy} onClick={join}>Yes, same person</button>
          </div>
        ) : (
          <form onSubmit={(e) => { e.preventDefault(); void save(false); }} className="space-y-5">
            <TextField fieldId="person-name" label="Name" value={name} onChange={setName} autoFocus autoComplete="off" maxLength={80} />
            <div className="flex justify-end gap-2">
              <button type="button" className={btnSecondary} onClick={onClose}>Cancel</button>
              <button type="submit" className={btnPrimary} disabled={busy || (!name.trim() && !person.name)}>Save name</button>
            </div>
          </form>
        )}
      </DialogContent>
    </Dialog>
  );
}
