import { useMemo, useState } from "react";
import { Link, useLoaderData, useNavigate, useOutletContext, useRevalidator } from "react-router";
import { ArrowLeft, EllipsisVertical, Eye, EyeOff, Pencil, Play } from "lucide-react";
import { findPerson, getPeople } from "~/.server/ai/people";
import { requirePage } from "~/.server/api";
import { getBuckets } from "~/.server/library";
import { btnSecondary } from "~/components/form";
import { NamePerson } from "~/components/people/NamePerson";
import { Empty } from "~/components/photos/PageHeader";
import { PhotoBrowser } from "~/components/photos/PhotoBrowser";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "~/components/ui/dropdown-menu";
import { useUploadTarget } from "~/components/upload/UploadProvider";
import { toast } from "~/hooks/use-toast";
import { api } from "~/lib/library-api";
import { countLabel, faceUrl } from "~/lib/photos";
import { cn } from "~/lib/utils";

export async function loader({ request, params }: { request: Request; params: { id: string } }) {
  const { user } = await requirePage(request);
  const found = await findPerson(user.id, params.id);
  if (!found) throw new Response(null, { status: 302, headers: { Location: "/dashboard/people" } }); // merged into somebody else, or everybody was forgotten
  const query = new URLSearchParams({ view: "person", person: found.id });
  const listed = (await getPeople(user.id, !!found.is_hidden)).find((p) => p.id === found.id);
  return { person: { id: found.id, name: found.name, hidden: !!found.is_hidden, faceId: listed?.faceId ?? "" }, query: query.toString(), buckets: await getBuckets(user.id, query) };
}

export const meta = ({ loaderData }: any) => [{ title: loaderData?.person?.name ?? "Unnamed person" }];

export default function PersonPage() {
  const { person, query, buckets } = useLoaderData<typeof loader>();
  const { systemSettings, features } = useOutletContext<any>();
  const { revalidate } = useRevalidator();
  const navigate = useNavigate();
  const [naming, setNaming] = useState(false);
  const [slideshow, setSlideshow] = useState({ requested: 0 });
  useUploadTarget({ label: "Photos", media: true });
  const source = useMemo(() => ({ type: "api" as const, query, buckets }), [query, buckets]);
  const count = buckets.reduce((n, b) => n + b.count, 0);

  const hide = async (hidden: boolean) => {
    try {
      await api("PATCH", "/api/people", { id: person.id, hidden });
      toast({ title: hidden ? "Hidden from People" : "Back on the People page" });
      if (hidden) navigate("/dashboard/people"); else void revalidate();
    } catch (err: any) { toast({ title: "That did not work", description: err.message, variant: "destructive" }); }
  };

  return (
    <div className="space-y-4">
      <Link to="/dashboard/people" className="-ml-1 inline-flex min-h-9 items-center gap-1.5 text-sm text-muted-foreground hover:text-foreground"><ArrowLeft className="size-4" aria-hidden />People</Link>
      <div className="flex flex-wrap items-center justify-between gap-x-8 gap-y-4">
        <div className="flex min-w-0 items-center gap-4">
          {person.faceId && <img src={faceUrl(person.faceId)} alt="" width={80} height={80} className="size-20 shrink-0 rounded-full object-cover" />}
          <div className="min-w-0">
            <h1 className="break-words text-3xl font-semibold tracking-tight">{person.name ?? <button type="button" onClick={() => setNaming(true)} className="text-left text-primary hover:underline">Add a name</button>}</h1>
            <p className="mt-1 text-sm text-muted-foreground">{countLabel(count, "photo")}</p>
          </div>
        </div>
        <DropdownMenu>
          <DropdownMenuTrigger asChild><button type="button" aria-label="Person options" className={cn(btnSecondary, "w-11 px-0")}><EllipsisVertical className="size-4" aria-hidden /></button></DropdownMenuTrigger>
          <DropdownMenuContent align="end" className="min-w-48">
            {count > 1 && <DropdownMenuItem onClick={() => setSlideshow({ requested: slideshow.requested + 1 })}><Play aria-hidden />Play slideshow</DropdownMenuItem>}
            <DropdownMenuItem onClick={() => setNaming(true)}><Pencil aria-hidden />{person.name ? "Change name" : "Add a name"}</DropdownMenuItem>
            {person.hidden
              ? <DropdownMenuItem onClick={() => hide(false)}><Eye aria-hidden />Show on People page</DropdownMenuItem>
              : <DropdownMenuItem onClick={() => hide(true)}><EyeOff aria-hidden />Hide from People page</DropdownMenuItem>}
          </DropdownMenuContent>
        </DropdownMenu>
      </div>
      <PhotoBrowser
        source={source} view="person" person={person} baseUrl={systemSettings?.base_url} showMap={features.photo_map} slideshow={slideshow} onChanged={revalidate}
        empty={<Empty title="No photos left">Every photo of this person was deleted, archived or marked as somebody else.</Empty>}
      />
      {naming && <NamePerson person={person} onClose={() => setNaming(false)} onDone={(id) => { setNaming(false); if (id === person.id) void revalidate(); else navigate(`/dashboard/people/${id}`, { replace: true }); }} />}
    </div>
  );
}
