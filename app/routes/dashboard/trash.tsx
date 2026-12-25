import { useMemo, useState } from "react";
import { useLoaderData, useRevalidator } from "react-router";
import { requirePage } from "~/.server/api";
import { queryOne } from "~/.server/db";
import { getBuckets } from "~/.server/library";
import { btnSecondary } from "~/components/form";
import { Empty, PageHeader } from "~/components/photos/PageHeader";
import { PhotoBrowser } from "~/components/photos/PhotoBrowser";
import { toast } from "~/hooks/use-toast";
import { api } from "~/lib/library-api";
import { countLabel } from "~/lib/photos";
import { formatFileSize } from "~/lib/utils-format";

const QUERY = "view=trash";

export async function loader({ request }: { request: Request }) {
  const { user } = await requirePage(request, "trash");
  const size = (await queryOne<{ size: number }>("SELECT COALESCE(SUM(file_size), 0) AS size FROM uploads WHERE user_id = ? AND deleted_at IS NOT NULL", [user.id]))!.size;
  return { buckets: await getBuckets(user.id, new URLSearchParams(QUERY)), size };
}

export const meta = () => [{ title: "Trash" }];

export default function TrashPage() {
  const { buckets, size } = useLoaderData<typeof loader>();
  const revalidator = useRevalidator();
  const [busy, setBusy] = useState(false);
  const source = useMemo(() => ({ type: "api" as const, query: QUERY, buckets }), [buckets]);
  const count = buckets.reduce((n, b) => n + b.count, 0);

  const empty = async () => {
    if (!window.confirm(`Delete ${countLabel(count, "file")} for good? This cannot be undone.`)) return;
    setBusy(true);
    try {
      const { deleted } = await api("POST", "/api/trash", { action: "empty" });
      toast({ title: `Deleted ${countLabel(deleted, "file")}` });
      revalidator.revalidate();
    } catch (err: any) { toast({ title: "Trash not emptied", description: err.message, variant: "destructive" }); }
    finally { setBusy(false); }
  };

  return (
    <div className="space-y-4">
      <PageHeader title="Trash" hint={count > 0 ? `Links to these files no longer work. They still take up ${formatFileSize(size)} until you delete them for good.` : undefined}>
        {count > 0 && <button type="button" className={btnSecondary} disabled={busy} onClick={empty}>{busy ? "Emptying…" : "Empty trash"}</button>}
      </PageHeader>
      <PhotoBrowser source={source} view="trash" onChanged={() => revalidator.revalidate()} empty={<Empty title="Trash is empty">Deleted photos and files land here first, so you can bring them back.</Empty>} />
    </div>
  );
}
