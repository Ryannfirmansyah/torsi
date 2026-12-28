import { addDays, DAY_MS, daysBetween } from "./dates.js";

export interface ScheduledPlan {
  trigger: "calendar" | "meter";
  intervalDays: number | null;
  intervalHours: number | null;
  leadDays: number;
  lastDoneOn: string;
  lastDoneHours: number | null;
  /** Set when a service was cancelled: the next one counts from here if this is later. */
  skippedOn?: string | null;
  skippedHours?: number | null;
}

export interface MeterState {
  hours: number | null;
  readOn: string | null;
  hoursPerDay: number | null;
  /** The day of the first reading at or above the hours this plan is due at. */
  reachedOn?: string | null;
}

export interface Reading {
  hours: number;
  readAt: Date;
}

export interface Due {
  on: string | null;
  hours: number | null;
}

/** Look back this far when working out how many hours a day a machine runs. */
const RATE_WINDOW_DAYS = 60;
/** Too short a span turns one busy shift into a wrong forecast. */
const MIN_RATE_SPAN_DAYS = 3;

/**
 * Average running hours per day from recent meter readings, or null when there
 * is too little to go on. `readings` may be in any order.
 */
export function runningHoursPerDay(readings: Reading[], now: Date): number | null {
  const since = now.getTime() - RATE_WINDOW_DAYS * DAY_MS;
  const recent = readings.filter((reading) => reading.readAt.getTime() >= since).sort((a, b) => a.readAt.getTime() - b.readAt.getTime());
  const first = recent[0];
  const last = recent.at(-1);
  if (!first || !last) return null;
  const days = (last.readAt.getTime() - first.readAt.getTime()) / DAY_MS;
  if (days < MIN_RATE_SPAN_DAYS) return null;
  const rate = (last.hours - first.hours) / days;
  return rate > 0 ? Math.min(rate, 24) : null;
}

/**
 * When a plan is next due.
 *
 * The interval counts from when the service was really done, not from when it was
 * due: oil changed ten days late is still fresh oil.
 *
 * A meter plan is due at a number of hours. Its date is a forecast, made from the
 * last reading and the machine's recent running rate. Once a reading has passed
 * those hours, the date is the day of that reading and stays there.
 */
export function nextDue(plan: ScheduledPlan, meter: MeterState, today: string): Due {
  if (plan.trigger === "calendar") {
    const from = plan.skippedOn && plan.skippedOn > plan.lastDoneOn ? plan.skippedOn : plan.lastDoneOn;
    return { on: addDays(from, plan.intervalDays ?? 0), hours: null };
  }
  const dueHours = Math.max(plan.lastDoneHours ?? 0, plan.skippedHours ?? 0) + (plan.intervalHours ?? 0);
  if (meter.hours === null || meter.readOn === null) return { on: null, hours: dueHours };
  const left = dueHours - meter.hours;
  if (left <= 0) {
    const reached = meter.reachedOn ?? meter.readOn;
    return { on: reached < today ? reached : today, hours: dueHours };
  }
  if (meter.hoursPerDay === null) return { on: null, hours: dueHours };
  return { on: addDays(meter.readOn, Math.floor(left / meter.hoursPerDay)), hours: dueHours };
}

/** True once the plan is close enough to its due date for a work order to be raised. */
export function shouldRaise(due: Due, leadDays: number, today: string): boolean {
  return due.on !== null && daysBetween(today, due.on) <= leadDays;
}
