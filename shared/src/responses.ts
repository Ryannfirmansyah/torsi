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
} from "./vocabulary";

/* What the API answers. */

export interface SessionUser {
  id: number;
  name: string;
  email: string;
  role: Role;
}

export interface SessionInfo {
  user: SessionUser | null;
  /** Dates and times are shown on the plant's clock, wherever the browser is. */
  timeZone: string;
  today: string;
  demo: { password: string; accounts: { name: string; email: string; role: Role }[] } | null;
}

export interface TeamMember extends SessionUser {
  active: boolean;
  openWorkOrders: number;
}

export interface Area {
  id: number;
  name: string;
}

export interface AssetSummary {
  id: number;
  code: string;
  name: string;
  area: string;
  areaId: number;
  category: string;
  criticality: Criticality;
  status: AssetStatus;
  hasMeter: boolean;
  meterHours: number | null;
  openWorkOrders: number;
  nextDueOn: string | null;
}

export interface PlanSummary {
  id: number;
  assetId: number;
  assetCode: string;
  assetName: string;
  title: string;
  trigger: PlanTrigger;
  intervalDays: number | null;
  intervalHours: number | null;
  leadDays: number;
  estMinutes: number;
  lastDoneOn: string;
  lastDoneHours: number | null;
  /** The day a service was cancelled for, when that came after the last one that was done. */
  skippedOn: string | null;
  active: boolean;
  tasks: string[];
  /** For meter plans this is an estimate from recent running hours; null when there is not enough data. */
  nextDueOn: string | null;
  nextDueHours: number | null;
  daysLeft: number | null;
  openWorkOrderId: number | null;
}

export interface Reliability {
  failures: number;
  downtimeHours: number;
  /** Share of the period the asset was able to run, from 0 to 1. */
  availability: number;
  /** Mean time between failures in hours; null when nothing failed. */
  mtbfHours: number | null;
  /** Mean time to repair in hours; null when nothing was repaired. */
  mttrHours: number | null;
}

export interface AssetDetail extends AssetSummary {
  manufacturer: string;
  model: string;
  serialNo: string;
  installedOn: string;
  notes: string;
  hoursPerDay: number | null;
  plans: PlanSummary[];
  workOrders: WorkOrderSummary[];
  readings: { hours: number; readAt: string; by: string | null }[];
  reliability: Reliability;
  partsCost: number;
}

export interface WorkOrderSummary {
  id: number;
  number: string;
  assetId: number;
  assetCode: string;
  assetName: string;
  type: WorkOrderType;
  priority: Priority;
  status: WorkOrderStatus;
  title: string;
  dueOn: string | null;
  overdue: boolean;
  assetStopped: boolean;
  assigneeId: number | null;
  assignee: string | null;
  createdAt: string;
  completedAt: string | null;
}

export type WorkOrderAction =
  "assign" | "plan" | "claim" | "start" | "wait" | "resume" | "restore" | "complete" | "verify" | "reopen" | "cancel" | "log";

export interface WorkOrderDetail extends WorkOrderSummary {
  description: string;
  planId: number | null;
  /** The last meter reading when this service is scheduled by running hours, else null. */
  needsMeter: { lastHours: number | null } | null;
  requestedBy: string | null;
  completedBy: string | null;
  startedAt: string | null;
  verifiedAt: string | null;
  stoppedAt: string | null;
  restoredAt: string | null;
  cause: FailureCause | null;
  resolution: string;
  laborMinutes: number | null;
  tasks: { id: number; label: string; result: TaskResult | null; note: string; by: string | null; at: string | null }[];
  parts: { partId: number; sku: string; name: string; unit: string; quantity: number; cost: number }[];
  events: { id: number; at: string; by: string | null; kind: string; message: string }[];
  /** What the signed-in person may do right now, decided by the server. */
  actions: WorkOrderAction[];
}

export interface PartSummary {
  id: number;
  sku: string;
  name: string;
  unit: string;
  stock: number;
  minStock: number;
  unitCost: number;
  bin: string;
  low: boolean;
}

export interface PartMovement {
  id: number;
  at: string;
  delta: number;
  balance: number;
  reason: MovementReason;
  note: string;
  by: string | null;
  workOrder: { id: number; number: string } | null;
}

export interface PlantStrip {
  asset: { id: number; code: string; name: string; criticality: Criticality; status: AssetStatus };
  availability: number;
  /** Periods when the asset was stopped, as fractions of the window from 0 (oldest) to 1 (now). */
  stops: { from: number; to: number; workOrderId: number; title: string; hours: number }[];
  services: { at: number; workOrderId: number; title: string; late: boolean }[];
}

export interface PlantOverview {
  today: string;
  windowDays: number;
  strips: PlantStrip[];
  counts: {
    assets: number;
    down: number;
    active: number;
    overdue: number;
    unassigned: number;
    awaitingVerification: number;
    lowParts: number;
  };
  compliance: { due: number; onTime: number; rate: number | null };
  fleet: Reliability;
  attention: WorkOrderSummary[];
  upcoming: PlanSummary[];
  lowParts: PartSummary[];
}

export interface ReliabilityRow extends Reliability {
  assetId: number;
  code: string;
  name: string;
  area: string;
  criticality: Criticality;
  partsCost: number;
  laborMinutes: number;
}

export interface ReliabilityReport {
  from: string;
  to: string;
  fleet: Reliability;
  rows: ReliabilityRow[];
  causes: { cause: FailureCause; failures: number; downtimeHours: number }[];
  compliance: { due: number; onTime: number; rate: number | null };
}

export interface ApiError {
  error: string;
  fields?: Record<string, string>;
}
