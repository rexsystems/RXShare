import { useEffect, useRef, useState, type ReactNode } from "react";
import { Link, useLocation, useNavigate } from "react-router";
import {
  Archive, Copy, Ellipsis, File, Heart, Images, Image as ImageIcon, Link2, Map as MapIcon, ScanFace, Settings, Share2, Shield, Trash2, type LucideIcon,
} from "lucide-react";
import { formatFileSize, getAvatarUrl } from "~/lib/utils-format";
import { DEFAULT_LOGO } from "~/lib/brand";
import { cn } from "~/lib/utils";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "~/components/ui/dropdown-menu";

interface NavItem {
  label: string;
  path: string;
  icon: LucideIcon;
  group: "Library" | "Sharing" | "Clean up" | "Account";
  /** hidden when this feature is off */
  feature?: string;
  adminOnly?: boolean;
  /** tucked behind "More" where space is short */
  minor?: boolean;
}

const NAV: NavItem[] = [
  { label: "Photos", path: "/dashboard/photos", icon: ImageIcon, group: "Library", feature: "photo_library" },
  { label: "Albums", path: "/dashboard/albums", icon: Images, group: "Library", feature: "photo_library" },
  { label: "People", path: "/dashboard/people", icon: ScanFace, group: "Library", feature: "photo_library" },
  { label: "Favorites", path: "/dashboard/favorites", icon: Heart, group: "Library", feature: "photo_library", minor: true },
  { label: "Files", path: "/dashboard", icon: File, group: "Library" },
  { label: "Map", path: "/dashboard/map", icon: MapIcon, group: "Library", feature: "photo_map" },
  { label: "Shared links", path: "/dashboard/shared", icon: Share2, group: "Sharing", feature: "photo_library", minor: true },
  { label: "Short links", path: "/dashboard/short-links", icon: Link2, group: "Sharing", feature: "short_links", minor: true },
  { label: "Archive", path: "/dashboard/archive", icon: Archive, group: "Clean up", feature: "photo_library", minor: true },
  { label: "Duplicates", path: "/dashboard/duplicates", icon: Copy, group: "Clean up", feature: "photo_library", minor: true },
  { label: "Trash", path: "/dashboard/trash", icon: Trash2, group: "Clean up", feature: "trash", minor: true },
  { label: "Settings", path: "/dashboard/settings", icon: Settings, group: "Account" },
  { label: "Admin", path: "/dashboard/admin", icon: Shield, group: "Account", adminOnly: true },
];

const getLogo = (s: any) => s?.logo_url?.trim() || DEFAULT_LOGO;
const isActive = (itemPath: string, currentPath: string) =>
  itemPath === "/dashboard" ? currentPath === "/dashboard" : currentPath.startsWith(itemPath);

/** The map fills everything around the navigation, without margins */
const isFlush = (path: string) => path === "/dashboard/map";
/** Photo pages use the whole window; lists and forms stay at a readable width. */
const isWide = (path: string) => /^\/dashboard\/(photos|favorites|archive|trash|albums|people|map|duplicates)/.test(path);

interface ShellProps { children: ReactNode; user: any; systemSettings: any; isAdmin: boolean; features: Record<string, boolean>; storage: { used: number; quota: number } }

const useNav = (admin: boolean, features: Record<string, boolean>) =>
  NAV.filter((i) => (!i.adminOnly || admin) && (!i.feature || features[i.feature]) && (i.path !== "/dashboard/map" || features.photo_library));

function useSignOut() {
  const navigate = useNavigate();
  return async () => {
    await fetch("/api/auth/logout", { method: "POST" });
    navigate("/auth/login");
  };
}

function Brand({ systemSettings, home }: { systemSettings: any; home: string }) {
  return (
    <Link to={home} className="flex min-w-0 items-center gap-2.5 rounded-md text-base font-semibold text-foreground">
      <img src={getLogo(systemSettings)} alt="" width={28} height={28} className="size-7 object-contain" />
      <span className="truncate">{systemSettings?.site_name || "RXShare"}</span>
    </Link>
  );
}

function NavLink({ item, onNavigate }: { item: NavItem; onNavigate?: () => void }) {
  const { pathname } = useLocation();
  const active = isActive(item.path, pathname);
  return (
    <Link
      to={item.path}
      onClick={onNavigate}
      aria-current={active ? "page" : undefined}
      className={cn(
        "flex min-h-11 items-center gap-3 whitespace-nowrap rounded-md px-3 text-sm transition-colors lg:min-h-9",
        active ? "bg-white/10 font-medium text-foreground" : "text-muted-foreground hover:bg-white/5 hover:text-foreground"
      )}
    >
      <item.icon className={cn("size-[18px] shrink-0", active && "text-primary")} aria-hidden />
      {item.label}
    </Link>
  );
}

function NavGroups({ items, onNavigate }: { items: NavItem[]; onNavigate?: () => void }) {
  const groups = Array.from(new Set(items.map((i) => i.group)));
  return (
    <nav aria-label="Main" className="space-y-5">
      {groups.map((g) => (
        <div key={g}>
          <p className="px-3 pb-1 text-xs text-muted-foreground">{g}</p>
          <div className="space-y-0.5">{items.filter((i) => i.group === g).map((i) => <NavLink key={i.path} item={i} onNavigate={onNavigate} />)}</div>
        </div>
      ))}
    </nav>
  );
}

/** One row: the main pages, with the rest behind a menu */
function NavRow({ items }: { items: NavItem[] }) {
  const { pathname } = useLocation();
  const minor = items.filter((i) => i.minor);
  const main = items.filter((i) => !i.minor && i.group !== "Account");
  const account = items.filter((i) => i.group === "Account");
  return (
    <nav aria-label="Main" className="flex items-center gap-1">
      {main.map((i) => <NavLink key={i.path} item={i} />)}
      {minor.length > 0 && (
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <button type="button" className={cn("flex min-h-11 items-center gap-3 rounded-md px-3 text-sm transition-colors lg:min-h-9", minor.some((i) => isActive(i.path, pathname)) ? "bg-white/10 font-medium text-foreground" : "text-muted-foreground hover:bg-white/5 hover:text-foreground")}>
              <Ellipsis className="size-[18px]" aria-hidden />More
            </button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="start" className="min-w-48">
            {minor.map((i) => <DropdownMenuItem key={i.path} asChild><Link to={i.path}><i.icon aria-hidden />{i.label}</Link></DropdownMenuItem>)}
          </DropdownMenuContent>
        </DropdownMenu>
      )}
      {account.map((i) => <NavLink key={i.path} item={i} />)}
    </nav>
  );
}

function StorageMeter({ used, quota }: { used: number; quota: number }) {
  if (quota === 0) return <p className="px-3 text-xs text-muted-foreground">{formatFileSize(used)} used</p>;
  const percent = Math.min((used / quota) * 100, 100);
  return (
    <div className="px-3 text-xs text-muted-foreground">
      <p>{formatFileSize(used)} of {formatFileSize(quota)} used</p>
      <div role="progressbar" aria-label="Storage used" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(percent)} className="mt-1.5 h-1 overflow-hidden rounded-sm bg-white/10">
        <div className={cn("h-full", percent > 90 ? "bg-red-400" : "bg-primary")} style={{ width: `${percent}%` }} />
      </div>
    </div>
  );
}

function UserBlock({ user, compact }: { user: any; compact?: boolean }) {
  const signOut = useSignOut();
  return (
    <div className={cn("flex items-center gap-3", compact ? "" : "min-w-0")}>
      <img
        src={getAvatarUrl(user?.username || user?.email || "", 64, user?.avatar_url)}
        alt="" width={28} height={28} className="size-7 shrink-0 rounded-full object-cover"
      />
      {!compact && (
        <div className="min-w-0 flex-1">
          <p className="truncate text-sm font-medium text-foreground">{user?.username || "User"}</p>
          <p className="truncate text-xs text-muted-foreground">{user?.email}</p>
        </div>
      )}
      <button
        type="button" onClick={signOut}
        className="min-h-11 shrink-0 whitespace-nowrap rounded-md px-2 text-sm text-muted-foreground hover:text-foreground lg:min-h-9"
      >
        Sign out
      </button>
    </div>
  );
}

/** Phones and tablets: tabs within thumb reach, everything else in a sheet behind "More". */
function TabBar({ items, user, storage }: { items: NavItem[]; user: any; storage: ShellProps["storage"] }) {
  const [open, setOpen] = useState(false);
  const button = useRef<HTMLButtonElement>(null);
  const { pathname } = useLocation();
  const tabs = items.filter((i) => !i.minor && i.group !== "Account").slice(0, 4);
  const rest = items.filter((i) => !tabs.includes(i));

  useEffect(() => setOpen(false), [pathname]);
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") { setOpen(false); button.current?.focus(); } };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [open]);

  const tab = "flex min-h-14 flex-1 flex-col items-center justify-center gap-1 text-[11px]";
  return (
    <div className="lg:hidden">
      {open && <div aria-hidden className="fixed inset-0 z-30 bg-black/60" onClick={() => setOpen(false)} />}
      <div className="fixed inset-x-0 bottom-0 z-30 border-t border-border bg-card pb-[env(safe-area-inset-bottom)]">
        {open && (
          <div id="more-nav" className="max-h-[70dvh] space-y-5 overflow-y-auto border-b border-border px-3 py-5">
            <NavGroups items={rest} onNavigate={() => setOpen(false)} />
            <StorageMeter {...storage} />
            <div className="border-t border-border px-3 pt-4"><UserBlock user={user} /></div>
          </div>
        )}
        <div className="flex">
          <nav aria-label="Tabs" className="flex flex-[4]">
            {tabs.map((i) => {
              const active = isActive(i.path, pathname) && !open;
              return <Link key={i.path} to={i.path} aria-current={active ? "page" : undefined} className={cn(tab, active ? "font-medium text-primary" : "text-muted-foreground")}><i.icon className="size-5" aria-hidden />{i.label}</Link>;
            })}
          </nav>
          <button ref={button} type="button" aria-expanded={open} aria-controls="more-nav" onClick={() => setOpen((v) => !v)} className={cn(tab, open || rest.some((i) => isActive(i.path, pathname)) ? "font-medium text-primary" : "text-muted-foreground")}>
            <Ellipsis className="size-5" aria-hidden />More
          </button>
        </div>
      </div>
    </div>
  );
}

function SkipLink() {
  return (
    <a href="#main" className="sr-only z-[100] rounded-md bg-primary px-4 py-2 text-sm font-semibold text-primary-foreground focus:not-sr-only focus:fixed focus:left-4 focus:top-4">
      Skip to content
    </a>
  );
}

/** Optional decorative pattern, chosen by the admin. Off by default. */
function Pattern({ systemSettings }: { systemSettings: any }) {
  const pat = systemSettings?.background_pattern || "none";
  if (pat === "none") return null;
  return <div aria-hidden="true" className={cn("pointer-events-none fixed inset-0 z-0 opacity-30", `bg-pattern-${pat}`)} />;
}

const homeFor = (features: Record<string, boolean>) => (features.photo_library ? "/dashboard/photos" : "/dashboard");
const MobileTop = ({ systemSettings, home }: { systemSettings: any; home: string }) => (
  <div className="relative z-10 border-b border-border px-5 py-3 lg:hidden"><Brand systemSettings={systemSettings} home={home} /></div>
);

// ========== SIDEBAR ==========
export function SidebarLayout({ children, user, systemSettings, isAdmin: admin, features, storage }: ShellProps) {
  const items = useNav(admin, features);
  const { pathname } = useLocation();
  const wide = isWide(pathname);
  return (
    <div className="relative min-h-screen bg-background text-foreground lg:flex">
      <SkipLink />
      <Pattern systemSettings={systemSettings} />
      <aside className="sticky top-0 z-10 hidden h-screen w-56 shrink-0 flex-col justify-between border-r border-border bg-background px-3 py-5 lg:flex">
        <div className="space-y-7 overflow-y-auto">
          <div className="px-3"><Brand systemSettings={systemSettings} home={homeFor(features)} /></div>
          <NavGroups items={items} />
        </div>
        <div className="space-y-4 pt-4">
          <StorageMeter {...storage} />
          <div className="border-t border-border px-3 pt-4"><UserBlock user={user} /></div>
        </div>
      </aside>
      <div className="relative min-w-0 flex-1">
        <MobileTop systemSettings={systemSettings} home={homeFor(features)} />
        <main id="main" className={isFlush(pathname) ? undefined : cn("px-5 pb-24 pt-5 lg:pb-8 lg:pt-6", wide ? "lg:px-6" : "lg:px-10")}>{children}</main>
      </div>
      <TabBar items={items} user={user} storage={storage} />
    </div>
  );
}

// ========== HEADER ==========
export function HeaderLayout({ children, user, systemSettings, isAdmin: admin, features, storage }: ShellProps) {
  const items = useNav(admin, features);
  const { pathname } = useLocation();
  const wide = isWide(pathname);
  const width = wide ? "lg:px-6" : "mx-auto max-w-6xl lg:px-8";
  return (
    <div className="relative min-h-screen bg-background text-foreground lg:[--shell-top:57px]">
      <SkipLink />
      <Pattern systemSettings={systemSettings} />
      <header className="sticky top-0 z-30 hidden border-b border-border bg-background lg:block">
        <div className="flex h-14 items-center justify-between gap-6 px-6">
          <div className="flex min-w-0 items-center gap-6">
            <Brand systemSettings={systemSettings} home={homeFor(features)} />
            <NavRow items={items} />
          </div>
          <UserBlock user={user} compact />
        </div>
      </header>
      <MobileTop systemSettings={systemSettings} home={homeFor(features)} />
      <main id="main" className={isFlush(pathname) ? "relative" : cn("relative px-5 pb-24 pt-5 lg:pb-8 lg:pt-6", width)}>{children}</main>
      <TabBar items={items} user={user} storage={storage} />
    </div>
  );
}

// ========== DOCK ==========
export function FloatingLayout({ children, user, systemSettings, isAdmin: admin, features, storage }: ShellProps) {
  const items = useNav(admin, features);
  const { pathname } = useLocation();
  const wide = isWide(pathname);
  return (
    <div className="relative min-h-screen bg-background text-foreground">
      <SkipLink />
      <Pattern systemSettings={systemSettings} />
      <main id="main" className={isFlush(pathname) ? "relative" : cn("relative px-5 pb-24 pt-5 lg:pt-8", wide ? "lg:px-6" : "mx-auto max-w-6xl lg:px-8")}>{children}</main>
      <div className="pointer-events-none fixed inset-x-0 bottom-3 z-30 hidden justify-center px-3 lg:flex">
        <div className="pointer-events-auto flex max-w-full items-center gap-1 rounded-lg border border-border bg-card px-2 py-1.5 shadow-lg">
          <Link to={homeFor(features)} aria-label="Home" className="flex min-h-11 items-center px-2">
            <img src={getLogo(systemSettings)} alt="" width={24} height={24} className="size-6 object-contain" />
          </Link>
          <NavRow items={items} />
          <div className="mx-1 h-6 w-px shrink-0 bg-border" aria-hidden="true" />
          <UserBlock user={user} compact />
        </div>
      </div>
      <TabBar items={items} user={user} storage={storage} />
    </div>
  );
}

// ========== MAIN EXPORT ==========
export function DashboardLayout(props: ShellProps) {
  const layout = props.systemSettings?.dashboard_layout || "sidebar";
  if (layout === "header") return <HeaderLayout {...props} />;
  if (layout === "floating") return <FloatingLayout {...props} />;
  return <SidebarLayout {...props} />;
}
