/* The words the API and the web app share. */

export const ROLES = ["admin", "planner", "technician"] as const;
export type Role = (typeof ROLES)[number];

export const CRITICALITIES = ["A", "B", "C"] as const;
export type Criticality = (typeof CRITICALITIES)[number];

export const ASSET_STATUSES = ["running", "standby", "down", "retired"] as const;
export type AssetStatus = (typeof ASSET_STATUSES)[number];

export const WO_TYPES = ["corrective", "preventive"] as const;
export type WorkOrderType = (typeof WO_TYPES)[number];

export const PRIORITIES = ["urgent", "high", "normal", "low"] as const;
export type Priority = (typeof PRIORITIES)[number];

export const WO_STATUSES = ["open", "assigned", "in_progress", "waiting_parts", "completed", "verified", "cancelled"] as const;
export type WorkOrderStatus = (typeof WO_STATUSES)[number];

/** Statuses in which someone still has work to do. */
export const ACTIVE_STATUSES = ["open", "assigned", "in_progress", "waiting_parts"] as const satisfies readonly WorkOrderStatus[];

export const FAILURE_CAUSES = ["wear", "lubrication", "electrical", "contamination", "misalignment", "operation", "other"] as const;
export type FailureCause = (typeof FAILURE_CAUSES)[number];

export const TASK_RESULTS = ["ok", "issue", "skipped"] as const;
export type TaskResult = (typeof TASK_RESULTS)[number];

export const PLAN_TRIGGERS = ["calendar", "meter"] as const;
export type PlanTrigger = (typeof PLAN_TRIGGERS)[number];

export const MOVEMENT_REASONS = ["receive", "use", "return", "adjust"] as const;
export type MovementReason = (typeof MOVEMENT_REASONS)[number];

export const workOrderNumber = (woId: number) => `WO-${String(woId).padStart(5, "0")}`;
