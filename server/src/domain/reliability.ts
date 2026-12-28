import type { FailureCause, Reliability } from "@torsi/shared";
import { HOUR_MS } from "./dates.js";

export interface Stop {
  stoppedAt: Date;
  /** Null while the machine is still down. */
  restoredAt: Date | null;
  cause?: FailureCause | null;
}

export interface Window {
  from: Date;
  to: Date;
}

interface Span {
  from: number;
  to: number;
  cause?: FailureCause | null;
}

/** Joins spans that touch or overlap, so two reports of one breakdown are not counted twice. */
export function mergeSpans(spans: Span[]): Span[] {
  const merged: Span[] = [];
  for (const span of [...spans].sort((a, b) => a.from - b.from)) {
    const last = merged.at(-1);
    if (last && span.from <= last.to) {
      last.to = Math.max(last.to, span.to);
      // The first report that names a cause speaks for the whole breakdown.
      if (last.cause || span.cause) last.cause ??= span.cause;
    } else merged.push({ ...span });
  }
  return merged;
}

/** Each breakdown that started in the window, from the first stop to the moment everything was cleared. */
const breakdowns = (stops: Stop[], window: Window): Span[] =>
  mergeSpans(
    stops.map((stop) => ({ from: stop.stoppedAt.getTime(), to: stop.restoredAt?.getTime() ?? Infinity, ...(stop.cause && { cause: stop.cause }) })),
  ).filter((event) => event.from >= window.from.getTime() && event.from < window.to.getTime());

/** The part of each stop that falls inside the window. */
function clipStops(stops: Stop[], window: Window): Span[] {
  const from = window.from.getTime();
  const to = window.to.getTime();
  return stops
    .map((stop) => ({
      from: Math.max(stop.stoppedAt.getTime(), from),
      to: Math.min(stop.restoredAt?.getTime() ?? to, to),
    }))
    .filter((span) => span.to > span.from);
}

interface Totals {
  total: number;
  down: number;
  failures: number;
  repairs: number;
  repairTime: number;
}

/**
 * Adds up one machine's hours over a window, in milliseconds.
 *
 * - A failure counts in the window it started in.
 * - Repair time uses the full length of repairs that finished, even when part of
 *   one lies outside the window. A repair still under way has no length yet.
 * - Downtime uses only the hours inside the window.
 */
function measure(stops: Stop[], window: Window): Totals {
  const from = window.from.getTime();
  const to = window.to.getTime();
  const down = mergeSpans(clipStops(stops, window)).reduce((sum, span) => sum + span.to - span.from, 0);
  const failures = breakdowns(stops, window);
  const repaired = failures.filter((event) => event.to !== Infinity);
  return {
    total: Math.max(0, to - from),
    down,
    failures: failures.length,
    repairs: repaired.length,
    repairTime: repaired.reduce((sum, event) => sum + event.to - event.from, 0),
  };
}

function summarize({ total, down, failures, repairs, repairTime }: Totals): Reliability {
  return {
    failures,
    downtimeHours: down / HOUR_MS,
    availability: total === 0 ? 1 : 1 - down / total,
    mtbfHours: failures === 0 ? null : (total - down) / failures / HOUR_MS,
    mttrHours: repairs === 0 ? null : repairTime / repairs / HOUR_MS,
  };
}

export const reliability = (stops: Stop[], window: Window): Reliability => summarize(measure(stops, window));

/** One figure for several machines: their hours are added first, so ratios are weighted correctly. */
export function combinedReliability(machines: { stops: Stop[]; window: Window }[]): Reliability {
  const sum: Totals = { total: 0, down: 0, failures: 0, repairs: 0, repairTime: 0 };
  for (const { stops, window } of machines) {
    const one = measure(stops, window);
    for (const key of Object.keys(sum) as (keyof Totals)[]) sum[key] += one[key];
  }
  return summarize(sum);
}

/** Failures and downtime by cause, counted in the same way as the totals. A breakdown without a known cause is left out. */
export function failuresByCause(machines: { stops: Stop[]; window: Window }[]): { cause: FailureCause; failures: number; downtimeHours: number }[] {
  const totals = new Map<FailureCause, { failures: number; downtimeHours: number }>();
  for (const { stops, window } of machines) {
    for (const { from, to, cause } of breakdowns(stops, window)) {
      if (!cause) continue;
      const entry = totals.get(cause) ?? { failures: 0, downtimeHours: 0 };
      entry.failures += 1;
      entry.downtimeHours += (Math.min(to, window.to.getTime()) - from) / HOUR_MS;
      totals.set(cause, entry);
    }
  }
  return [...totals].map(([cause, value]) => ({ cause, ...value })).sort((a, b) => b.downtimeHours - a.downtimeHours);
}
