import type { Role, WorkOrderAction, WorkOrderStatus } from "@torsi/shared";

/** The moves a work order can make. Anything not listed here is refused. */
const TRANSITIONS: Record<WorkOrderStatus, readonly WorkOrderStatus[]> = {
  open: ["assigned", "in_progress", "cancelled"],
  assigned: ["open", "in_progress", "cancelled"],
  in_progress: ["waiting_parts", "completed", "cancelled"],
  waiting_parts: ["in_progress", "cancelled"],
  completed: ["verified", "in_progress"],
  verified: [],
  cancelled: [],
};

export const canMove = (from: WorkOrderStatus, to: WorkOrderStatus) => TRANSITIONS[from].includes(to);

export interface WorkOrderState {
  status: WorkOrderStatus;
  assignedTo: number | null;
  completedBy: number | null;
  stoppedAt: Date | null;
  restoredAt: Date | null;
}

/**
 * What this person may do with this work order right now.
 *
 * The API checks every request against this list and also sends it to the browser,
 * so the buttons on screen and the rules on the server cannot drift apart.
 */
export function allowedActions(order: WorkOrderState, user: { id: number; role: Role }): WorkOrderAction[] {
  const actions: WorkOrderAction[] = [];
  const manages = user.role === "admin" || user.role === "planner";
  const isMine = order.assignedTo === user.id;
  const { status } = order;
  const active = status === "open" || status === "assigned" || status === "in_progress" || status === "waiting_parts";

  if (manages && active) actions.push("assign", "plan");
  if (status === "open" && !manages) actions.push("claim");
  if (status === "assigned" && isMine) actions.push("start");
  if (isMine && status === "in_progress") actions.push("wait", "log", "complete");
  if (isMine && status === "waiting_parts") actions.push("resume");
  if (order.stoppedAt && !order.restoredAt && active && (isMine || manages)) actions.push("restore");
  if (manages && status === "completed") {
    if (order.completedBy !== user.id) actions.push("verify");
    actions.push("reopen");
  }
  if (manages && active) actions.push("cancel");
  return actions;
}
