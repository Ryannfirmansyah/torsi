import { z } from "zod";
import { CRITICALITIES, FAILURE_CAUSES, PLAN_TRIGGERS, PRIORITIES, ROLES, TASK_RESULTS } from "./vocabulary";

/* What the API accepts. The server checks every request against these. */

/** PostgreSQL cannot store the null character, so it is refused here instead of failing there. */
const string = () => z.string().refine((value) => !value.includes("\u0000"), "This contains a character that cannot be saved");
const text = (max: number) => string().trim().min(1, "This cannot be empty").max(max);
const optionalText = (max: number) => string().trim().max(max).optional().default("");
const whole = (min: number, max: number) =>
  z
    .number({ error: "Enter a whole number" })
    .int("Enter a whole number")
    .min(min, `Must be at least ${min}`)
    .max(max, `Must be at most ${max.toLocaleString("en")}`);
/** The largest number an integer column can hold. */
export const MAX_ID = 2 ** 31 - 1;
const id = z.number({ error: "Choose one from the list" }).int().positive("Choose one from the list").max(MAX_ID, "Choose one from the list");
export const isoDate = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, "Choose a date")
  .refine((value) => {
    const parsed = new Date(`${value}T00:00:00Z`);
    return !Number.isNaN(parsed.getTime()) && parsed.toISOString().startsWith(value);
  }, "That date does not exist")
  .refine((value) => value >= "1950-01-01" && value <= "2100-12-31", "Choose a year between 1950 and 2100");

/* What the address may contain. */
export const idParam = z.coerce.number().int().positive().max(MAX_ID);
export const codeParam = string().min(1).max(24);
export const searchParam = string().trim().max(100);

const newPassword = z.string().min(10, "Use at least 10 characters").max(200);

export const loginBody = z.object({
  email: string().trim().toLowerCase().max(200),
  password: z.string().min(1).max(200),
});

export const assetBody = z.object({
  code: string()
    .trim()
    .toUpperCase()
    .regex(/^[A-Z0-9]+(-[A-Z0-9]+)*$/, "Use letters, numbers and hyphens, such as CMP-01")
    .max(24),
  name: text(120),
  areaId: id,
  category: text(60),
  criticality: z.enum(CRITICALITIES),
  status: z.enum(["running", "standby", "retired"]),
  manufacturer: optionalText(80),
  model: optionalText(80),
  serialNo: optionalText(80),
  installedOn: isoDate,
  hasMeter: z.boolean(),
  notes: optionalText(1000),
});
export type AssetInput = z.infer<typeof assetBody>;

export const areaBody = z.object({ name: text(80) });
export const meterBody = z.object({
  hours: whole(0, 1_000_000),
  /** The last reading was a mistake, and this one takes its place. */
  correction: z.boolean().optional().default(false),
});

const planFields = z.object({
  assetId: id,
  title: text(120),
  trigger: z.enum(PLAN_TRIGGERS),
  intervalDays: whole(1, 3650).nullable(),
  intervalHours: whole(1, 100_000).nullable(),
  leadDays: whole(0, 90),
  estMinutes: whole(5, 10_000),
  lastDoneOn: isoDate,
  lastDoneHours: whole(0, 1_000_000).nullable(),
  active: z.boolean(),
  tasks: z.array(text(200)).min(1, "Add at least one checklist step").max(40),
});
export type PlanInput = z.infer<typeof planFields>;

function checkInterval(plan: PlanInput, ctx: z.RefinementCtx<PlanInput>): void {
  if (plan.trigger === "calendar" && plan.intervalDays === null) {
    ctx.addIssue({ code: "custom", path: ["intervalDays"], message: "Set how many days between services" });
  }
  if (plan.trigger === "meter" && plan.intervalHours === null) {
    ctx.addIssue({ code: "custom", path: ["intervalHours"], message: "Set how many running hours between services" });
  }
  if (plan.trigger === "calendar" && plan.intervalDays !== null && plan.leadDays >= plan.intervalDays) {
    ctx.addIssue({ code: "custom", path: ["leadDays"], message: "Lead time must be shorter than the interval" });
  }
}
export const planBody = planFields.superRefine(checkInterval);
/** `basedOn` is the last service as the form showed it, so that a service completed meanwhile is not undone. */
export const planUpdateBody = planFields
  .extend({ basedOn: z.object({ lastDoneOn: isoDate, lastDoneHours: z.number().int().nullable() }) })
  .superRefine(checkInterval);
export type PlanUpdate = z.infer<typeof planUpdateBody>;

export const workOrderBody = z.object({
  assetId: id,
  title: text(140),
  description: optionalText(2000),
  priority: z.enum(PRIORITIES),
  dueOn: isoDate.nullable(),
  assetStopped: z.boolean(),
});
export type WorkOrderInput = z.infer<typeof workOrderBody>;

export const assignBody = z.object({ userId: id.nullable() });
export const planWorkBody = z.object({ priority: z.enum(PRIORITIES), dueOn: isoDate.nullable() });
export const transitionBody = z.object({
  to: z.enum(["in_progress", "waiting_parts", "verified", "cancelled"]),
  note: optionalText(500),
});
export const completeBody = z.object({
  resolution: optionalText(2000),
  cause: z.enum(FAILURE_CAUSES).nullable(),
  /** Checked together with the cause and resolution, so that people see everything that is missing at once. */
  laborMinutes: whole(1, 100_000).nullable(),
  /** Needed when the service is scheduled by running hours. */
  meterHours: whole(0, 1_000_000).nullable(),
});
export const taskBody = z.object({
  result: z.enum(TASK_RESULTS).nullable(),
  note: optionalText(300),
});
export const commentBody = z.object({ message: text(1000) });
export const partUseBody = z.object({ partId: id, quantity: whole(1, 10_000) });

export const partBody = z.object({
  sku: string().trim().toUpperCase().min(1).max(40),
  name: text(120),
  unit: text(16),
  minStock: whole(0, 1_000_000),
  unitCost: whole(0, 1_000_000_000),
  bin: optionalText(40),
});
export type PartInput = z.infer<typeof partBody>;

export const stockBody = z.discriminatedUnion("reason", [
  z.object({ reason: z.literal("receive"), quantity: whole(1, 1_000_000), note: optionalText(200) }),
  z.object({ reason: z.literal("adjust"), counted: whole(0, 1_000_000), note: text(200) }),
]);

export const userBody = z.object({
  name: text(80),
  email: string().trim().toLowerCase().pipe(z.email("Enter a valid email address")),
  role: z.enum(ROLES),
  password: newPassword,
});
export const passwordBody = z.object({ password: newPassword });
export const ownPasswordBody = z.object({ current: z.string().max(200), password: newPassword });
export const userUpdateBody = z.object({
  name: text(80),
  role: z.enum(ROLES),
  active: z.boolean(),
});
