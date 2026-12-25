/**
 * Offline reverse geocoding. cities.txt is derived from GeoNames (CC BY 4.0): places with 2,000+ people,
 * grouped by "#COUNTRY" with coordinates in hundredths of a degree. No coordinates ever leave the server.
 */
interface City { name: string; country: string; lat: number; lon: number }

let grid: Map<number, City[]> | null = null;
const cellKey = (lat: number, lon: number) => (Math.floor(lat) + 90) * 360 + ((Math.floor(lon) + 180 + 360) % 360);

async function loadGrid(): Promise<Map<number, City[]>> {
  if (grid) return grid;
  const { default: text } = await import("./cities.txt?raw");
  const map = new Map<number, City[]>();
  let country = "";
  for (const line of text.split("\n")) {
    if (line[0] === "#") { country = line.slice(1); continue; }
    const [name, lat, lon] = line.split("\t");
    if (!lon) continue;
    const city = { name, country, lat: Number(lat) / 100, lon: Number(lon) / 100 };
    const key = cellKey(city.lat, city.lon);
    const cell = map.get(key);
    if (cell) cell.push(city); else map.set(key, [city]);
  }
  return (grid = map);
}

const MAX_KM = 60;
const regions = new Intl.DisplayNames(["en"], { type: "region" });

export async function reverseGeocode(lat: number, lon: number): Promise<{ city: string; country: string } | null> {
  const cells = await loadGrid();
  const cos = Math.max(Math.cos((lat * Math.PI) / 180), 0.05);
  // One degree of longitude shrinks towards the poles, so look further sideways there
  const reach = Math.min(Math.ceil(MAX_KM / (111 * cos)), 8);
  let best: City | null = null;
  let bestKm = MAX_KM;
  for (let y = -1; y <= 1; y++) {
    for (let x = -reach; x <= reach; x++) {
      for (const c of cells.get(cellKey(lat + y, lon + x)) ?? []) {
        let dLon = Math.abs(c.lon - lon);
        if (dLon > 180) dLon = 360 - dLon;
        const km = Math.hypot((c.lat - lat) * 111, dLon * 111 * cos);
        if (km < bestKm) { bestKm = km; best = c; }
      }
    }
  }
  if (!best) return null;
  let country = best.country;
  try { country = regions.of(best.country) || best.country; } catch {}
  return { city: best.name, country };
}
