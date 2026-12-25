import { useEffect, useRef } from "react";
import type { Map as LeafletMap } from "leaflet";
import "leaflet/dist/leaflet.css";
import { mediaUrl } from "~/lib/photos";
import { cn } from "~/lib/utils";

export interface MapPoint { id: string; lat: number; lon: number }

const TILES = "https://tile.openstreetmap.org/{z}/{x}/{y}.png";
const ATTRIBUTION = '&copy; <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener">OpenStreetMap</a> contributors';
const CELL = 72; // photos closer than this on screen share a marker

interface MapViewProps {
  points: MapPoint[];
  /** a single pin on a small map, instead of photo markers */
  pin?: boolean;
  focus?: { lat: number; lon: number; zoom: number; at: number } | null;
  onOpen?: (ids: string[]) => void;
  className?: string;
}

export function MapView({ points, pin, focus, onOpen, className }: MapViewProps) {
  const box = useRef<HTMLDivElement>(null);
  const map = useRef<LeafletMap | null>(null);
  const open = useRef(onOpen);
  open.current = onOpen;

  useEffect(() => {
    let stop = false;
    let cleanup = () => {};
    void import("leaflet").then(({ default: L }) => {
      if (stop || !box.current) return;
      const m = L.map(box.current, { zoomControl: false, scrollWheelZoom: !pin, dragging: !pin, worldCopyJump: true, maxBoundsViscosity: 1, minZoom: 2, attributionControl: true });
      map.current = m;
      if (!pin) L.control.zoom({ position: "bottomright" }).addTo(m);
      m.attributionControl.setPrefix(false);
      L.tileLayer(TILES, { attribution: ATTRIBUTION, maxZoom: 19, className: "rx-tiles" }).addTo(m);

      if (points.length === 0) m.setView([30, 15], 2);
      else if (points.length === 1) m.setView([points[0].lat, points[0].lon], pin ? 12 : 13);
      else m.fitBounds(L.latLngBounds(points.map((p) => [p.lat, p.lon])), { padding: [60, 60], maxZoom: 14 });

      const layer = L.layerGroup().addTo(m);
      const draw = () => {
        layer.clearLayers();
        if (pin) {
          for (const p of points) L.marker([p.lat, p.lon], { interactive: false, icon: L.divIcon({ className: "", html: '<span class="rx-pin"></span>', iconSize: [18, 18] }) }).addTo(layer);
          return;
        }
        const zoom = m.getZoom();
        const bounds = m.getBounds().pad(0.3);
        const cells = new Map<string, MapPoint[]>();
        for (const p of points) {
          const at = m.project([p.lat, p.lon], zoom);
          const key = `${Math.floor(at.x / CELL)}:${Math.floor(at.y / CELL)}`;
          const cell = cells.get(key);
          if (cell) cell.push(p); else cells.set(key, [p]);
        }
        for (const group of cells.values()) {
          const lat = group.reduce((n, p) => n + p.lat, 0) / group.length;
          const lon = group.reduce((n, p) => n + p.lon, 0) / group.length;
          if (!bounds.contains([lat, lon])) continue;
          const el = document.createElement("div");
          el.className = "rx-marker";
          const img = document.createElement("img");
          img.src = mediaUrl(group[0].id, "thumb");
          img.alt = "";
          el.append(img);
          if (group.length > 1) {
            const n = document.createElement("span");
            n.textContent = group.length > 999 ? "999+" : String(group.length);
            el.append(n);
          }
          const marker = L.marker([lat, lon], { icon: L.divIcon({ className: "", html: el, iconSize: [56, 56] }), title: group.length === 1 ? "1 photo" : `${group.length} photos`, keyboard: true });
          const activate = () => {
            const area = L.latLngBounds(group.map((p) => [p.lat, p.lon]));
            const spread = area.getNorthEast().distanceTo(area.getSouthWest());
            if (group.length > 1 && zoom < 17 && spread > 40) m.fitBounds(area, { padding: [80, 80], maxZoom: 18 });
            else open.current?.(group.map((p) => p.id));
          };
          marker.on("click", activate).on("keypress", (e: any) => { if (e.originalEvent.key === "Enter") activate(); });
          marker.addTo(layer);
        }
      };
      draw();
      m.on("moveend", draw);
      const resize = new ResizeObserver(() => m.invalidateSize());
      resize.observe(box.current);
      cleanup = () => { resize.disconnect(); m.remove(); map.current = null; };
    });
    return () => { stop = true; cleanup(); };
  }, [points, pin]);

  useEffect(() => {
    if (focus) map.current?.setView([focus.lat, focus.lon], focus.zoom);
  }, [focus]);

  return <div ref={box} className={cn("rx-map", className)} />;
}
