/**
 * Capture dates are stored as wall-clock time without a zone ("2026-12-25T10:30:00"): the time the camera showed.
 * A photo taken at 23:50 on holiday stays on that day, whatever zone the server or the viewer is in.
 */
const pad = (n: number) => String(n).padStart(2, "0");

function build(y: number, mo: number, d: number, h = 12, mi = 0, s = 0): string | null {
  if (y < 1900 || y > new Date().getUTCFullYear() + 1 || mo < 1 || mo > 12 || d < 1 || d > 31 || h > 23 || mi > 59 || s > 59) return null;
  const check = new Date(Date.UTC(y, mo - 1, d));
  if (check.getUTCMonth() !== mo - 1) return null; // 31 February and friends
  return `${y}-${pad(mo)}-${pad(d)}T${pad(h)}:${pad(mi)}:${pad(s)}`;
}

/** EXIF "2026:12:25 10:30:00" or ISO "2026-12-25T10:30:00+0200" (the zone is dropped on purpose) */
export function parseWallClock(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const m = value.trim().match(/^(\d{4})[:\-/](\d{2})[:\-/](\d{2})(?:[ T](\d{2}):(\d{2})(?::(\d{2}))?)?/);
  if (!m) return null;
  return build(+m[1], +m[2], +m[3], m[4] ? +m[4] : 12, m[5] ? +m[5] : 0, m[6] ? +m[6] : 0);
}

/** IMG_20260814_103000.jpg, PXL_20260814_103000123.jpg, Screenshot_2026-08-14-10-30-00.png, WhatsApp Image 2026-08-14 at 10.30.00.jpeg */
const NAME_DATE = /(?:^|\D)((?:199|20\d)\d)[-_.]?(\d{2})[-_.]?(\d{2})(?!\d{1,2}(?:\D|$))(?:(?: at |[-_ .T])(\d{2})[-_.:]?(\d{2})[-_.:]?(\d{2}))?/;

export function dateFromFileName(name: string): string | null {
  const m = name.match(NAME_DATE);
  if (!m) return null;
  const [y, mo, d] = [+m[1], +m[2], +m[3]];
  return (m[4] && build(y, mo, d, +m[4], +m[5], +m[6])) || build(y, mo, d);
}
