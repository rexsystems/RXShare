import { useEffect } from "react";
import { Outlet, useLoaderData } from "react-router";
import { getSession } from "~/.server/session";
import { isAdmin } from "~/.server/auth";
import { queryOne } from "~/.server/db";
import { getFeatureFlagsMap } from "~/.server/features";
import { DashboardLayout } from "~/components/DashboardLayout";
import { UploadProvider } from "~/components/upload/UploadProvider";

export async function loader({ request }: { request: Request }) {
  const session = await getSession(request);
  if (!session) throw new Response(null, { status: 302, headers: { Location: "/auth/login" } });
  const systemSettings = await queryOne<any>(
    "SELECT site_name, base_url, primary_color, accent_color, dashboard_layout, user_controlled_layout, logo_url, background_pattern FROM system_settings LIMIT 1"
  );
  const userSettings = await queryOne<any>("SELECT avatar_url, dashboard_layout, max_upload_size, disk_quota, disk_used FROM user_settings WHERE user_id = ?", [session.user.id]);
  const admin = await isAdmin(session.user.id);

  // If user-controlled layout is enabled, override system layout with user's preference
  const effectiveSettings = { ...systemSettings };
  if (systemSettings?.user_controlled_layout && userSettings?.dashboard_layout) {
    effectiveSettings.dashboard_layout = userSettings.dashboard_layout;
  }

  return {
    user: { ...session.user, avatar_url: userSettings?.avatar_url || null },
    isAdmin: admin,
    systemSettings: effectiveSettings,
    features: await getFeatureFlagsMap(admin),
    maxUploadSize: userSettings?.max_upload_size ?? 104857600,
    storage: { used: userSettings?.disk_used ?? 0, quota: userSettings?.disk_quota ?? 1073741824 },
  };
}

export default function DashboardLayoutRoute() {
  useEffect(() => { navigator.serviceWorker?.register("/sw.js").catch(() => {}); }, []);
  const { user, isAdmin: admin, systemSettings, features, maxUploadSize, storage } = useLoaderData<typeof loader>();
  return (
    <UploadProvider maxSize={maxUploadSize}>
      <DashboardLayout user={user} systemSettings={systemSettings} isAdmin={admin} features={features} storage={storage}>
        <Outlet context={{ user, systemSettings, isAdmin: admin, features }} />
      </DashboardLayout>
    </UploadProvider>
  );
}
