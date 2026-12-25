import { redirect } from "react-router";
import { isAdmin } from "~/.server/auth";
import { isFeatureEnabled } from "~/.server/features";
import { getSession } from "~/.server/session";

export async function loader({ request }: { request: Request }) {
  const session = await getSession(request);
  if (!session) return redirect("/auth/login");
  return redirect(await isFeatureEnabled("photo_library", await isAdmin(session.user.id)) ? "/dashboard/photos" : "/dashboard");
}

export default function Home() {
  return null;
}
