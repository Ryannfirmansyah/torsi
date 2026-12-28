import type { AssetStatus, FailureCause, MovementReason, Priority, Role, SessionInfo, TaskResult, WorkOrderStatus } from "@torsi/shared";
import { queryClient } from "./api";

export const labels = {
  assetStatus: { running: "Running", standby: "Standby", down: "Stopped", retired: "Retired" } satisfies Record<AssetStatus, string>,
  orderStatus: {
    open: "Open",
    assigned: "Assigned",
    in_progress: "In progress",
    waiting_parts: "Waiting for parts",
    completed: "To be checked",
    verified: "Closed",
    cancelled: "Cancelled",
  } satisfies Record<WorkOrderStatus, string>,
  priority: { urgent: "Urgent", high: "High", normal: "Normal", low: "Low" } satisfies Record<Priority, string>,
  role: { admin: "Administrator", planner: "Planner", technician: "Technician" } satisfies Record<Role, string>,
  cause: {
    wear: "Wear",
    lubrication: "Lubrication",
    electrical: "Electrical",
    contamination: "Dirt or contamination",
    misalignment: "Misalignment",
    operation: "Operation or handling",
    other: "Other",
  } satisfies Record<FailureCause, string>,
  taskResult: { ok: "OK", issue: "Issue", skipped: "Skipped" } satisfies Record<TaskResult, string>,
  movement: { receive: "Received", use: "Used", return: "Returned", adjust: "Counted" } satisfies Record<MovementReason, string>,
};

const plant = () => queryClient.getQueryData<SessionInfo>(["session"]);
export const plantToday = () => plant()?.today ?? new Date().toISOString().slice(0, 10);

const dayFormat = new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });
const shortDayFormat = new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", timeZone: "UTC" });

/** "12 Jun", with the year only when it is not this year. */
export function day(value: string | null): string {
  if (!value) return "–";
  const date = new Date(`${value}T00:00:00Z`);
  return (value.slice(0, 4) === plantToday().slice(0, 4) ? shortDayFormat : dayFormat).format(date);
}
export const fullDay = (value: string) => dayFormat.format(new Date(`${value}T00:00:00Z`));

/** A moment on the plant's clock, such as "12 Jun, 14:05". */
export function moment(value: string | null): string {
  if (!value) return "–";
  const date = new Date(value);
  const timeZone = plant()?.timeZone;
  const sameYear = new Intl.DateTimeFormat("en", { year: "numeric", timeZone }).format(date) === plantToday().slice(0, 4);
  return new Intl.DateTimeFormat("en-GB", {
    day: "numeric",
    month: "short",
    ...(!sameYear && { year: "numeric" }),
    hour: "2-digit",
    minute: "2-digit",
    timeZone,
  }).format(date);
}

/** The calendar day of a moment on the plant's clock, as YYYY-MM-DD. */
export const dayOf = (value: string) =>
  new Intl.DateTimeFormat("en-CA", { timeZone: plant()?.timeZone, year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date(value));

export const daysFromToday = (value: string) => Math.round((Date.parse(`${value}T00:00:00Z`) - Date.parse(`${plantToday()}T00:00:00Z`)) / 86_400_000);

/** How far away a due date is, in words. */
export function dueIn(days: number): string {
  if (days === 0) return "today";
  if (days === 1) return "tomorrow";
  if (days === -1) return "1 day late";
  return days < 0 ? `${-days} days late` : `in ${days} days`;
}

const numberFormat = new Intl.NumberFormat("en");
export const number = (value: number) => numberFormat.format(value);
export const money = (value: number) => `Rp ${numberFormat.format(Math.round(value))}`;
export const percent = (value: number, digits = 1) => `${(value * 100).toFixed(value === 1 ? 0 : digits)}%`;

/** Short for minutes, whole hours for long spans: "40 min", "5.5 h", "1,224 h". */
export function hours(value: number | null): string {
  if (value === null) return "–";
  if (value > 0 && value < 1) return `${Math.round(value * 60)} min`;
  return value < 100 ? `${Number(value.toFixed(1))} h` : `${number(Math.round(value))} h`;
}
export const minutes = (value: number) => (value < 60 ? `${value} min` : `${Number((value / 60).toFixed(1))} h`);

export const plural = (count: number, one: string, many = `${one}s`) => `${number(count)} ${count === 1 ? one : many}`;
