import { useMemo } from "react";
import { useLoaderData, useOutletContext } from "react-router";
import { requirePage } from "~/.server/api";
import { getBuckets } from "~/.server/library";
import { Empty, PageHeader } from "~/components/photos/PageHeader";
import { PhotoBrowser } from "~/components/photos/PhotoBrowser";
import { useUploadTarget } from "~/components/upload/UploadProvider";

const QUERY = "view=favorites";

export async function loader({ request }: { request: Request }) {
  const { user } = await requirePage(request);
  return { buckets: await getBuckets(user.id, new URLSearchParams(QUERY)) };
}

export const meta = () => [{ title: "Favorites" }];

export default function FavoritesPage() {
  const { buckets } = useLoaderData<typeof loader>();
  const { systemSettings, features } = useOutletContext<any>();
  const source = useMemo(() => ({ type: "api" as const, query: QUERY, buckets }), [buckets]);
  useUploadTarget({ label: "Photos", media: true });
  return (
    <div className="space-y-4">
      <PageHeader title="Favorites" hint="Photos you marked with a heart." />
      <PhotoBrowser
        source={source} view="favorites" baseUrl={systemSettings?.base_url} showMap={features.photo_map}
        empty={<Empty title="No favorites yet">Open a photo and press the heart, or press F.</Empty>}
      />
    </div>
  );
}
