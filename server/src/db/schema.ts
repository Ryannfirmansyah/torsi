import { boolean, date, integer, pgTable, text, timestamp } from "drizzle-orm/pg-core";
import type {
  AssetStatus,
  Criticality,
  FailureCause,
  MovementReason,
  PlanTrigger,
  Priority,
  Role,
  TaskResult,
  WorkOrderStatus,
  WorkOrderType,
} from "@torsi/shared";

// Typed view of the tables created in migrations/. Constraints live in the SQL.

const id = () => integer().primaryKey().generatedAlwaysAsIdentity();
const at = (name: string) => timestamp(name, { withTimezone: true, mode: "date" });

export const users = pgTable("users", {
  id: id(),
  name: text().notNull(),
  email: text().notNull(),
  role: text().$type<Role>().notNull(),
  passwordHash: text("password_hash").notNull(),
  active: boolean().notNull().default(true),
  createdAt: at("created_at").notNull().defaultNow(),
});

export const sessions = pgTable("sessions", {
  tokenHash: text("token_hash").primaryKey(),
  userId: integer("user_id").notNull(),
  expiresAt: at("expires_at").notNull(),
});

export const areas = pgTable("areas", { id: id(), name: text().notNull() });

export const assets = pgTable("assets", {
  id: id(),
  code: text().notNull(),
  name: text().notNull(),
  areaId: integer("area_id").notNull(),
  category: text().notNull(),
  criticality: text().$type<Criticality>().notNull(),
  status: text().$type<AssetStatus>().notNull(),
  manufacturer: text().notNull().default(""),
  model: text().notNull().default(""),
  serialNo: text("serial_no").notNull().default(""),
  installedOn: date("installed_on", { mode: "string" }).notNull(),
  hasMeter: boolean("has_meter").notNull().default(false),
  notes: text().notNull().default(""),
  wasStandby: boolean("was_standby").notNull().default(false),
  retiredAt: at("retired_at"),
});

export const meterReadings = pgTable("meter_readings", {
  id: id(),
  assetId: integer("asset_id").notNull(),
  hours: integer().notNull(),
  readAt: at("read_at").notNull().defaultNow(),
  userId: integer("user_id"),
  voidedBy: integer("voided_by"),
});

export const plans = pgTable("plans", {
  id: id(),
  assetId: integer("asset_id").notNull(),
  title: text().notNull(),
  trigger: text().$type<PlanTrigger>().notNull(),
  intervalDays: integer("interval_days"),
  intervalHours: integer("interval_hours"),
  leadDays: integer("lead_days").notNull(),
  estMinutes: integer("est_minutes").notNull(),
  lastDoneOn: date("last_done_on", { mode: "string" }).notNull(),
  lastDoneHours: integer("last_done_hours"),
  lastOrderId: integer("last_order_id"),
  skippedOn: date("skipped_on", { mode: "string" }),
  skippedHours: integer("skipped_hours"),
  active: boolean().notNull().default(true),
  tasks: text().array().notNull(),
});

export const workOrders = pgTable("work_orders", {
  id: id(),
  assetId: integer("asset_id").notNull(),
  planId: integer("plan_id"),
  type: text().$type<WorkOrderType>().notNull(),
  priority: text().$type<Priority>().notNull(),
  status: text().$type<WorkOrderStatus>().notNull(),
  title: text().notNull(),
  description: text().notNull().default(""),
  requestedBy: integer("requested_by"),
  assignedTo: integer("assigned_to"),
  completedBy: integer("completed_by"),
  verifiedBy: integer("verified_by"),
  dueOn: date("due_on", { mode: "string" }),
  createdAt: at("created_at").notNull().defaultNow(),
  startedAt: at("started_at"),
  completedAt: at("completed_at"),
  verifiedAt: at("verified_at"),
  stoppedAt: at("stopped_at"),
  restoredAt: at("restored_at"),
  cause: text().$type<FailureCause>(),
  resolution: text().notNull().default(""),
  laborMinutes: integer("labor_minutes"),
  prevDoneOn: date("prev_done_on", { mode: "string" }),
  prevDoneHours: integer("prev_done_hours"),
});

export const workOrderTasks = pgTable("work_order_tasks", {
  id: id(),
  workOrderId: integer("work_order_id").notNull(),
  position: integer().notNull(),
  label: text().notNull(),
  result: text().$type<TaskResult>(),
  note: text().notNull().default(""),
  doneBy: integer("done_by"),
  doneAt: at("done_at"),
});

export const workOrderEvents = pgTable("work_order_events", {
  id: id(),
  workOrderId: integer("work_order_id").notNull(),
  userId: integer("user_id"),
  kind: text().notNull(),
  message: text().notNull(),
  at: at("at").notNull().defaultNow(),
});

export const parts = pgTable("parts", {
  id: id(),
  sku: text().notNull(),
  name: text().notNull(),
  unit: text().notNull(),
  stock: integer().notNull().default(0),
  minStock: integer("min_stock").notNull().default(0),
  unitCost: integer("unit_cost").notNull().default(0),
  bin: text().notNull().default(""),
});

export const stockMovements = pgTable("stock_movements", {
  id: id(),
  partId: integer("part_id").notNull(),
  workOrderId: integer("work_order_id"),
  userId: integer("user_id"),
  reason: text().$type<MovementReason>().notNull(),
  delta: integer().notNull(),
  balance: integer().notNull(),
  unitCost: integer("unit_cost").notNull().default(0),
  note: text().notNull().default(""),
  at: at("at").notNull().defaultNow(),
});

export type AssetRow = typeof assets.$inferSelect;
export type PlanRow = typeof plans.$inferSelect;
export type WorkOrderRow = typeof workOrders.$inferSelect;
export type UserRow = typeof users.$inferSelect;
