import { useMemo } from "react";
import { useLoaderData, useOutletContext } from "react-router";
import { requirePage } from "~/.server/api";
import { getBuckets } from "~/.server/library";
import { Empty, PageHeader } from "~/components/photos/PageHeader";
import { PhotoBrowser } from "~/components/photos/PhotoBrowser";
import { useUploadTarget } from "~/components/upload/UploadProvider";

const QUERY = "view=archive";

export async function loader({ request }: { request: Request }) {
  const { user } = await requirePage(request);
  return { buckets: await getBuckets(user.id, new URLSearchParams(QUERY)) };
}

export const meta = () => [{ title: "Archive" }];

export default function ArchivePage() {
  const { buckets } = useLoaderData<typeof loader>();
  const { systemSettings, features } = useOutletContext<any>();
  const source = useMemo(() => ({ type: "api" as const, query: QUERY, buckets }), [buckets]);
  useUploadTarget({ label: "Photos", media: true });
  return (
    <div className="space-y-4">
      <PageHeader title="Archive" hint="Kept out of Photos, but still in albums, search and on disk." />
      <PhotoBrowser
        source={source} view="archive" baseUrl={systemSettings?.base_url} showMap={features.photo_map}
        empty={<Empty title="Nothing archived">Archive screenshots, receipts and anything else that clutters your timeline.</Empty>}
      />
    </div>
  );
}
