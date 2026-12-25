import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { Asset, Bucket } from "~/lib/photos";

export type TimelineSource =
  | { type: "api"; /** query string for /api/library */ query: string; buckets: Bucket[] }
  | { type: "static"; assets: Asset[] };

const clamp = (r: number) => Math.min(Math.max(r || 1, 0.45), 3.2);
const monthOf = (a: Asset) => a.takenAt.slice(0, 7);

function toBuckets(assets: Asset[]): { buckets: Bucket[]; months: Map<string, Asset[]> } {
  const months = new Map<string, Asset[]>();
  for (const a of assets) {
    const list = months.get(monthOf(a));
    if (list) list.push(a); else months.set(monthOf(a), [a]);
  }
  const buckets = [...months].map(([month, list]) => ({
    month, count: list.length,
    ratios: list.reduce((n, a) => n + clamp(a.ratio), 0),
    days: new Set(list.map((a) => a.takenAt.slice(0, 10))).size,
  }));
  return { buckets, months };
}

export interface TimelineData {
  buckets: Bucket[];
  months: Map<string, Asset[]>;
  total: number;
  load: (month: string) => Promise<Asset[]>;
  /** Everything loaded so far, in display order */
  loaded: Asset[];
  neighbor: (id: string, step: 1 | -1) => Promise<Asset | null>;
  patch: (ids: Set<string>, change: Partial<Asset>) => void;
  remove: (ids: Set<string>) => void;
  refresh: (fresh?: Bucket[]) => Promise<void>;
}

/** Holds the timeline's data: month sizes up front, photos month by month as they come into view. */
export function useTimeline(source: TimelineSource): TimelineData {
  const isStatic = source.type === "static";
  const seed = isStatic ? source.assets : source.buckets;
  const query = isStatic ? "" : source.query;

  const [state, setState] = useState(() => (isStatic ? toBuckets(source.assets) : { buckets: source.buckets, months: new Map<string, Asset[]>() }));
  const inFlight = useRef(new Map<string, Promise<Asset[]>>());
  const generation = useRef(0);
  const current = useRef(state);
  current.current = state;

  const fetchMonth = useCallback(async (month: string): Promise<Asset[]> => {
    const res = await fetch(`/api/library/bucket?month=${month}${query ? `&${query}` : ""}`);
    if (!res.ok) throw new Error("Could not load photos");
    return res.json();
  }, [query]);

  const load = useCallback((month: string): Promise<Asset[]> => {
    const ready = current.current.months.get(month);
    if (ready) return Promise.resolve(ready);
    const pending = inFlight.current.get(month);
    if (pending) return pending;
    const gen = generation.current;
    const request = fetchMonth(month).then((assets) => {
      if (gen === generation.current) setState((s) => ({ ...s, months: new Map(s.months).set(month, assets) }));
      return assets;
    }).finally(() => { if (gen === generation.current) inFlight.current.delete(month); });
    inFlight.current.set(month, request);
    return request;
  }, [fetchMonth]);

  /** Brings the months already on screen up to date without emptying the page first */
  const refresh = useCallback(async (fresh?: Bucket[]) => {
    if (isStatic) return;
    const gen = generation.current;
    const buckets: Bucket[] = fresh ?? (await fetch(`/api/library/buckets?${query}`).then((r) => r.json()));
    const keep = [...current.current.months.keys()].filter((m) => buckets.some((b) => b.month === m));
    const months = new Map(await Promise.all(keep.map(async (m) => [m, await fetchMonth(m)] as const)));
    if (gen === generation.current) setState({ buckets, months });
  }, [isStatic, query, fetchMonth]);

  const previous = useRef({ seed, query });
  useEffect(() => {
    const last = previous.current;
    if (last.seed === seed) return;
    previous.current = { seed, query };
    if (!isStatic && last.query === query) { void refresh(seed as Bucket[]).catch(() => {}); return; }
    // A new search, filter or page: start over with what the loader sent
    generation.current++;
    inFlight.current.clear();
    setState(isStatic ? toBuckets(seed as Asset[]) : { buckets: seed as Bucket[], months: new Map() });
  }, [seed, query, isStatic, refresh]);

  const change = useCallback((edit: (list: Asset[]) => Asset[]) => {
    setState((s) => {
      const months = new Map(s.months);
      const buckets: Bucket[] = [];
      for (const b of s.buckets) {
        const list = months.get(b.month);
        if (!list) { buckets.push(b); continue; }
        const next = edit(list);
        if (next.length === 0) { months.delete(b.month); continue; }
        months.set(b.month, next);
        buckets.push(next.length === list.length ? b : { ...toBuckets(next).buckets[0], month: b.month });
      }
      return { buckets, months };
    });
  }, []);
  const patch = useCallback((ids: Set<string>, values: Partial<Asset>) => change((l) => (l.some((a) => ids.has(a.id)) ? l.map((a) => (ids.has(a.id) ? { ...a, ...values } : a)) : l)), [change]);
  const remove = useCallback((ids: Set<string>) => change((l) => (l.some((a) => ids.has(a.id)) ? l.filter((a) => !ids.has(a.id)) : l)), [change]);

  const loaded = useMemo(() => state.buckets.flatMap((b) => state.months.get(b.month) ?? []), [state]);
  const total = useMemo(() => state.buckets.reduce((n, b) => n + b.count, 0), [state.buckets]);

  const neighbor = useCallback(async (id: string, step: 1 | -1): Promise<Asset | null> => {
    const { buckets, months } = current.current;
    let at = buckets.findIndex((b) => months.get(b.month)?.some((a) => a.id === id));
    if (at < 0) return null;
    const list = months.get(buckets[at].month)!;
    const beside = list[list.findIndex((a) => a.id === id) + step];
    if (beside) return beside;
    for (at += step; at >= 0 && at < buckets.length; at += step) {
      const next = await load(buckets[at].month);
      if (next.length) return step > 0 ? next[0] : next[next.length - 1];
    }
    return null;
  }, [load]);

  return { ...state, total, load, loaded, neighbor, patch, remove, refresh };
}
