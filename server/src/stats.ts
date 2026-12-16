/** Polling statistics: averages and smoothed trend lines. */

export interface PollRow {
  id: number;
  pollster: string;
  endDate: string;
  sampleSize: number | null;
  values: Record<string, number>;
}

export interface AverageEntry { label: string; value: number; change: number | null; polls: number }
export interface PollAverage {
  asOf: string;
  windowStart: string;
  nPolls: number;
  pollsters: string[];
  values: AverageEntry[];
}

const DAY = 86_400_000;
const toMs = (d: string) => Date.parse(d + 'T00:00:00Z');
const toIso = (ms: number) => new Date(ms).toISOString().slice(0, 10);

/**
 * Average of the latest poll from each pollster within `windowDays` of the
 * reference date (widened until at least `minPolls` polls are included).
 */
export function pollAverage(polls: PollRow[], opts: { asOf?: string; windowDays?: number; minPolls?: number; withChange?: boolean } = {}): PollAverage | null {
  const windowDays = opts.windowDays ?? 30;
  const minPolls = opts.minPolls ?? 3;
  const sorted = [...polls].filter((p) => !opts.asOf || p.endDate <= opts.asOf).sort((a, b) => b.endDate.localeCompare(a.endDate));
  if (!sorted.length) return null;
  const asOf = opts.asOf ?? sorted[0]!.endDate;
  let start = toIso(toMs(asOf) - windowDays * DAY);
  let window = sorted.filter((p) => p.endDate >= start);
  if (window.length < minPolls) {
    window = sorted.slice(0, Math.min(sorted.length, Math.max(minPolls, 5)));
    start = window[window.length - 1]!.endDate;
  }
  // Latest poll per pollster so prolific firms don't dominate.
  const byPollster = new Map<string, PollRow>();
  for (const p of window) {
    const key = p.pollster.toLowerCase().replace(/[^a-z0-9]/g, '');
    if (!byPollster.has(key)) byPollster.set(key, p);
  }
  const chosen = [...byPollster.values()];
  const sums = new Map<string, { s: number; n: number }>();
  for (const p of chosen) {
    for (const [label, v] of Object.entries(p.values)) {
      const e = sums.get(label) ?? { s: 0, n: 0 };
      e.s += v;
      e.n += 1;
      sums.set(label, e);
    }
  }
  // Ignore parties only a small minority of pollsters ask about.
  const minN = Math.max(1, Math.floor(chosen.length * 0.34));
  let values: AverageEntry[] = [...sums.entries()]
    .filter(([, e]) => e.n >= minN)
    .map(([label, e]) => ({ label, value: round1(e.s / e.n), change: null, polls: e.n }));

  // Change vs. the average a month earlier.
  if (opts.withChange !== false) {
    const prevAsOf = toIso(toMs(asOf) - 30 * DAY);
    const prevPolls = sorted.filter((p) => p.endDate <= prevAsOf);
    if (prevPolls.length >= minPolls) {
      const prev = pollAverage(prevPolls, { asOf: prevAsOf, windowDays, minPolls, withChange: false });
      if (prev) {
        const pm = new Map(prev.values.map((v) => [v.label, v.value]));
        values = values.map((v) => ({ ...v, change: pm.has(v.label) ? round1(v.value - pm.get(v.label)!) : null }));
      }
    }
  }
  values.sort((a, b) => b.value - a.value);
  return { asOf, windowStart: start, nPolls: chosen.length, pollsters: chosen.map((p) => p.pollster), values };
}

export interface TrendPoint { date: string; [label: string]: number | string }

/**
 * Gaussian-kernel smoothed trend, sampled every `stepDays`. Each party's
 * line only spans the period it was polled.
 */
export function smoothTrend(polls: PollRow[], opts: { bandwidthDays?: number; stepDays?: number } = {}): TrendPoint[] {
  if (polls.length < 2) return [];
  const h = (opts.bandwidthDays ?? 12) * DAY;
  const sorted = [...polls].sort((a, b) => a.endDate.localeCompare(b.endDate));
  const t0 = toMs(sorted[0]!.endDate);
  const t1 = toMs(sorted[sorted.length - 1]!.endDate);
  const span = (t1 - t0) / DAY;
  const step = (opts.stepDays ?? (span > 1500 ? 14 : span > 400 ? 7 : span > 120 ? 3 : 1)) * DAY;
  const labels = new Set(sorted.flatMap((p) => Object.keys(p.values)));
  const range = new Map<string, [number, number]>();
  for (const p of sorted) {
    const t = toMs(p.endDate);
    for (const l of Object.keys(p.values)) {
      const r = range.get(l);
      range.set(l, r ? [Math.min(r[0], t), Math.max(r[1], t)] : [t, t]);
    }
  }
  const times = sorted.map((p) => toMs(p.endDate));
  const weightN = sorted.map((p) => Math.sqrt(Math.min(Math.max(p.sampleSize ?? 1000, 300), 5000) / 1000));
  const out: TrendPoint[] = [];
  let lo = 0;
  for (let t = t0; t <= t1 + 1; t += step) {
    while (lo < times.length && times[lo]! < t - 3 * h) lo++;
    const point: TrendPoint = { date: toIso(t) };
    const acc = new Map<string, { s: number; w: number }>();
    for (let i = lo; i < times.length && times[i]! <= t + 3 * h; i++) {
      const d = (times[i]! - t) / h;
      const w = Math.exp(-0.5 * d * d) * weightN[i]!;
      for (const [l, v] of Object.entries(sorted[i]!.values)) {
        const a = acc.get(l) ?? { s: 0, w: 0 };
        a.s += v * w;
        a.w += w;
        acc.set(l, a);
      }
    }
    for (const l of labels) {
      const r = range.get(l)!;
      const a = acc.get(l);
      if (!a || a.w < 1e-3 || t < r[0] - step || t > r[1] + step) continue;
      point[l] = round1(a.s / a.w);
    }
    if (Object.keys(point).length > 1) out.push(point);
  }
  return out;
}

export const round1 = (x: number) => Math.round(x * 10) / 10;
