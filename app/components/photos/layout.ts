import type { Asset, Bucket } from "~/lib/photos";

/** Pure geometry for the timeline: justified rows, like text set flush left and right, with every photo uncropped. */

export interface Box { index: number; x: number; y: number; w: number; h: number }
export interface DayGroup { day: string; place: string | null; x: number; y: number; w: number; h: number; from: number; to: number; boxes: Box[] }
export interface MonthLayout { height: number; groups: DayGroup[] }

export interface Metrics { width: number; rowHeight: number; gap: number }
export const MONTH_HEADER = 56;
export const DAY_HEADER = 36;
const DAY_BOTTOM = 16;
const MIN_GROUP = 128; // room for "Yesterday" and a select button

const clampRatio = (r: number) => Math.min(Math.max(r || 1, 0.45), 3.2);

export function metricsFor(width: number): Metrics {
  if (width < 480) return { width, rowHeight: 118, gap: 3 };
  if (width < 900) return { width, rowHeight: 170, gap: 4 };
  return { width, rowHeight: 220, gap: 4 };
}

function justify(assets: Asset[], from: number, to: number, { width, rowHeight, gap }: Metrics): { boxes: Box[]; w: number; h: number } {
  const boxes: Box[] = [];
  let y = 0;
  let widest = 0;
  let start = from;
  let sum = 0;

  const place = (end: number, height: number) => {
    let x = 0;
    for (let i = start; i < end; i++) {
      const w = clampRatio(assets[i].ratio) * height;
      boxes.push({ index: i, x, y, w, h: height });
      x += w + gap;
    }
    widest = Math.max(widest, x - gap);
    y += height + gap;
  };

  for (let i = from; i < to; i++) {
    const ratio = clampRatio(assets[i].ratio);
    const count = i - start + 1;
    const full = (width - gap * (count - 1)) / (sum + ratio);
    if (full > rowHeight) { sum += ratio; continue; }
    // Adding this photo makes the row shorter than ideal; leaving it out makes it taller. Take the closer one.
    const without = count > 1 ? (width - gap * (count - 2)) / sum : Infinity;
    if (without - rowHeight < rowHeight - full) {
      place(i, without);
      start = i;
      sum = ratio;
      if (width / ratio <= rowHeight) { place(i + 1, width / ratio); start = i + 1; sum = 0; }
    } else {
      place(i + 1, full);
      start = i + 1;
      sum = 0;
    }
  }
  if (start < to) place(to, rowHeight); // the last row keeps its natural size instead of stretching
  return { boxes, w: Math.min(widest, width), h: Math.max(0, y - gap) };
}

export function layoutMonth(assets: Asset[], m: Metrics): MonthLayout {
  const groups: DayGroup[] = [];
  let x = 0;
  let y = MONTH_HEADER;
  let lineHeight = 0;

  for (let from = 0; from < assets.length; ) {
    const day = assets[from].takenAt.slice(0, 10);
    let to = from + 1;
    while (to < assets.length && assets[to].takenAt.startsWith(day)) to++;

    const { boxes, w, h } = justify(assets, from, to, m);
    const groupWidth = Math.min(Math.max(w, MIN_GROUP), m.width);
    // Days with only a few photos share a line
    if (x > 0 && x + groupWidth > m.width) { x = 0; y += lineHeight; lineHeight = 0; }
    const place = assets.slice(from, to).find((a) => a.place)?.place ?? null;
    groups.push({ day, place, x, y, w: groupWidth, h: DAY_HEADER + h, from, to, boxes });
    lineHeight = Math.max(lineHeight, DAY_HEADER + h + DAY_BOTTOM);
    x += groupWidth + 20;
    from = to;
  }
  return { groups, height: y + lineHeight };
}

/** Height of a month that has not been loaded yet, from its counts alone. Close enough that the page barely shifts when it arrives. */
export function estimateMonth(b: Bucket, m: Metrics): number {
  const rowsWidth = b.ratios * m.rowHeight + b.count * m.gap;
  const lines = Math.max(1, Math.ceil(rowsWidth / m.width + b.days * 0.3));
  const headers = Math.max(1, Math.min(b.days, Math.ceil(rowsWidth / m.width + b.days * 0.3)));
  return MONTH_HEADER + lines * (m.rowHeight + m.gap) + headers * (DAY_HEADER + DAY_BOTTOM);
}
