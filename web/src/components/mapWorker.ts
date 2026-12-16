/// <reference lib="webworker" />
// Parses the world atlas and projects it to SVG path strings off the main thread. The 50m atlas is
// ~750 kB of TopoJSON; parsing and projecting it took over a second of blocked main thread on a
// mid-range phone, which froze scrolling and taps while the home page loaded.
import { geoMercator, geoNaturalEarth1, geoPath, type GeoPermissibleObjects } from 'd3-geo';
import { feature } from 'topojson-client';
import type { Feature, FeatureCollection, Geometry } from 'geojson';
import type { GeometryCollection, Topology } from 'topojson-specification';
import atlas50 from 'world-atlas/countries-50m.json?url';
import atlas110 from 'world-atlas/countries-110m.json?url';
import { NAME_TO_ISO3, NUMERIC_TO_ISO3 } from '../lib/isoCodes';

export type Resolution = '50m' | '110m';
export type View = 'world' | 'europe';
export interface MapRequest { id: number; resolution: Resolution; view: View; width: number; height: number; withData: string[] }
export interface MapResult { id: number; view: View; width: number; height: number; empty: string; shapes: [iso3: string, d: string][] }

type CountryFeature = Feature<Geometry, { name: string }> & { iso3?: string };

// Bounding box as a GeoJSON MultiPoint for fitExtent.
const EUROPE_BOX: GeoPermissibleObjects = { type: 'MultiPoint', coordinates: [[-24, 35], [44, 35], [44, 70.5], [-24, 70.5], [10, 34]] };

const atlases = new Map<Resolution, Promise<CountryFeature[]>>();
function load(res: Resolution) {
  let p = atlases.get(res);
  if (!p) {
    p = fetch(res === '50m' ? atlas50 : atlas110)
      .then((r) => r.json() as Promise<Topology<{ countries: GeometryCollection<{ name: string }> }>>)
      .then((topo) => (feature(topo, topo.objects.countries) as unknown as FeatureCollection<Geometry, { name: string }>).features
        .filter((f) => f.properties.name !== 'Antarctica')
        .map((f) => Object.assign(f, { iso3: NUMERIC_TO_ISO3[String(f.id ?? '')] ?? NAME_TO_ISO3[f.properties.name] })));
    atlases.set(res, p);
  }
  return p;
}

self.onmessage = async (e: MessageEvent<MapRequest>) => {
  const { id, resolution, view, width, height, withData } = e.data;
  const features = await load(resolution);
  const projection = view === 'world' ? geoNaturalEarth1() : geoMercator();
  const target = view === 'world' ? ({ type: 'FeatureCollection', features } as GeoPermissibleObjects) : EUROPE_BOX;
  projection.fitExtent([[8, 8], [width - 8, height - 8]], target);
  // Don't build path data for land far outside the zoomed-in view.
  if (view === 'europe') projection.clipExtent([[-20, -20], [width + 20, height + 20]]);
  const path = geoPath(projection).digits(1);
  const data = new Set(withData);
  const empty: string[] = [];
  const merged = new Map<string, string[]>();
  for (const f of features) {
    const d = path(f);
    if (!d) continue;
    if (f.iso3 && data.has(f.iso3)) merged.set(f.iso3, [...(merged.get(f.iso3) ?? []), d]);
    else empty.push(d);
  }
  const result: MapResult = { id, view, width, height, empty: empty.join(''), shapes: [...merged].map(([iso3, ds]) => [iso3, ds.join('')]) };
  self.postMessage(result);
};
