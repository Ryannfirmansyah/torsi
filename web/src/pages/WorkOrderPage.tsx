import { useQuery } from "@tanstack/react-query";
import { useState, type ReactNode } from "react";
import { useParams } from "react-router";
import {
  FAILURE_CAUSES,
  PRIORITIES,
  TASK_RESULTS,
  type PartSummary,
  type TaskResult,
  type TeamMember,
  type WorkOrderAction,
  type WorkOrderDetail,
} from "@torsi/shared";
import { api } from "../lib/api";
import { hours, labels, minutes, moment, money, number, plural } from "../lib/format";
import {
  Button,
  Dialog,
  Due,
  Form,
  Loaded,
  numberOf,
  OrderState,
  PriorityMark,
  SelectField,
  Tag,
  TextArea,
  TextField,
  textOf,
  useChange,
  useTitle,
} from "../components/ui";

export function WorkOrderPage() {
  const { id } = useParams();
  const order = useQuery({ queryKey: ["work-order", id], queryFn: () => api.get<WorkOrderDetail>(`/work-orders/${id}`), refetchInterval: 60_000 });
  useTitle(order.data ? `${order.data.number} ${order.data.title}` : "Work order");
  return <Loaded query={order}>{(data) => <WorkOrder order={data} />}</Loaded>;
}

type Open = "assign" | "plan" | "wait" | "complete" | "reopen" | "cancel" | "verify" | null;

function WorkOrder({ order }: { order: WorkOrderDetail }) {
  const [open, setOpen] = useState<Open>(null);
  const can = (action: WorkOrderAction) => order.actions.includes(action);
  const close = () => setOpen(null);
  const path = `/work-orders/${order.id}`;
  const quick = useChange((step: { path: string; body?: unknown }) => api.post(`${path}/${step.path}`, step.body));
  const step = (label: string, to: string, body?: unknown, kind: "main" | "plain" = "main") => (
    <Button kind={kind} busy={quick.busy} onClick={() => quick.run({ path: to, body })}>
      {label}
    </Button>
  );

  const answered = order.tasks.filter((task) => task.result !== null).length;
  // One clear next step; everything else is quieter.
  const next: ReactNode = can("claim") ? (
    step("Take this job", "claim")
  ) : can("start") ? (
    step("Start work", "transition", { to: "in_progress" })
  ) : can("resume") ? (
    step("Parts are here, resume", "transition", { to: "in_progress" })
  ) : can("restore") && can("complete") ? (
    step("Machine is running again", "restore")
  ) : can("complete") ? (
    <Button onClick={() => setOpen("complete")}>Complete job</Button>
  ) : can("verify") ? (
    <Button onClick={() => setOpen("verify")}>Check and close</Button>
  ) : can("assign") && !order.assigneeId ? (
    <Button onClick={() => setOpen("assign")}>Assign someone</Button>
  ) : null;

  return (
    <article className="work-order">
      <header className="wo-head">
        <p className="wo-line">
          <Tag code={order.assetCode} /> <span>{order.assetName}</span>
          <span className="muted">{order.number}</span>
        </p>
        <h1>{order.title}</h1>
        <p className="wo-line">
          <OrderState status={order.status} />
          <PriorityMark priority={order.priority} />
          {order.assetStopped && <strong className="late">Machine stopped since {moment(order.stoppedAt)}</strong>}
        </p>
        {(next || order.actions.length > 0) && (
          <div className="wo-actions">
            {next}
            {can("restore") && !can("complete") && step("Machine is running again", "restore", undefined, "plain")}
            {can("wait") && (
              <Button kind="plain" onClick={() => setOpen("wait")}>
                Wait for parts
              </Button>
            )}
            {can("assign") && order.assigneeId && (
              <Button kind="plain" onClick={() => setOpen("assign")}>
                Reassign
              </Button>
            )}
            {can("plan") && (
              <Button kind="plain" onClick={() => setOpen("plan")}>
                Change priority or date
              </Button>
            )}
            {can("reopen") && (
              <Button kind="plain" onClick={() => setOpen("reopen")}>
                Send back
              </Button>
            )}
            {can("cancel") && (
              <Button kind="text" onClick={() => setOpen("cancel")}>
                Cancel job
              </Button>
            )}
          </div>
        )}
        {quick.error && (
          <p className="error" role="alert">
            {quick.error.message}.
          </p>
        )}
      </header>

      <div className="split">
        <div className="stack">
          {order.description && (
            <section aria-labelledby="report-title">
              <h2 id="report-title">What was reported</h2>
              <p className="prose">{order.description}</p>
            </section>
          )}
          {order.tasks.length > 0 && (
            <section aria-labelledby="tasks-title">
              <div className="section-head">
                <h2 id="tasks-title">Checklist</h2>
                <span className="muted">
                  {answered} of {order.tasks.length} answered
                </span>
              </div>
              <ol className="tasks">
                {order.tasks.map((task) => (
                  <Task key={task.id} order={order} task={task} editable={can("log")} />
                ))}
              </ol>
            </section>
          )}
          {(order.parts.length > 0 || can("log")) && <Parts order={order} editable={can("log")} />}
          {(order.status === "completed" || order.status === "verified") && (
            <section aria-labelledby="done-title">
              <h2 id="done-title">What was done</h2>
              {order.resolution && <p className="prose">{order.resolution}</p>}
              <dl className="facts">
                {order.cause && <Fact label="Cause">{labels.cause[order.cause]}</Fact>}
                {order.laborMinutes && <Fact label="Time spent">{minutes(order.laborMinutes)}</Fact>}
                {order.stoppedAt && order.restoredAt && (
                  <Fact label="Machine was stopped">{hours((Date.parse(order.restoredAt) - Date.parse(order.stoppedAt)) / 3_600_000)}</Fact>
                )}
                <Fact label="Completed">
                  {moment(order.completedAt)} by {order.completedBy}
                </Fact>
              </dl>
            </section>
          )}
        </div>

        <aside className="stack">
          <section aria-labelledby="facts-title">
            <h2 id="facts-title">Details</h2>
            <dl className="facts">
              <Fact label="Assigned to">{order.assignee ?? "Nobody yet"}</Fact>
              <Fact label="Due">
                {order.completedAt && order.dueOn ? (
                  order.dueOn && <Due on={order.dueOn} overdue={false} />
                ) : (
                  <Due on={order.dueOn} overdue={order.overdue} />
                )}
              </Fact>
              <Fact label="Kind">{order.type === "preventive" ? "Planned service" : "Repair"}</Fact>
              <Fact label={order.type === "preventive" ? "Raised" : "Reported"}>
                {moment(order.createdAt)}
                {order.requestedBy && ` by ${order.requestedBy}`}
              </Fact>
              {order.startedAt && <Fact label="Started">{moment(order.startedAt)}</Fact>}
            </dl>
          </section>
          <History order={order} />
        </aside>
      </div>

      {open === "assign" && <AssignDialog order={order} onClose={close} />}
      {open === "plan" && <PlanDialog order={order} onClose={close} />}
      {open === "complete" && <CompleteDialog order={order} onClose={close} />}
      {open === "wait" && (
        <NoteDialog
          order={order}
          to="waiting_parts"
          title="Wait for parts"
          label="What is the job waiting for?"
          submit="Pause the job"
          onClose={close}
        />
      )}
      {open === "reopen" && (
        <NoteDialog
          order={order}
          to="in_progress"
          title="Send back"
          label="What still has to be done?"
          submit={`Send back to ${order.assignee ?? "the team"}`}
          onClose={close}
        />
      )}
      {open === "cancel" && (
        <NoteDialog
          order={order}
          to="cancelled"
          title="Cancel this job"
          label="Why is it cancelled?"
          submit="Cancel job"
          keep="Keep job"
          onClose={close}
        >
          {order.assetStopped ? (
            <p>This job still marks {order.assetCode} as stopped. Choose “Machine is running again” first.</p>
          ) : (
            order.type === "preventive" && <p>This skips the service once. The next one is due a full interval later.</p>
          )}
        </NoteDialog>
      )}
      {open === "verify" && (
        <NoteDialog order={order} to="verified" title="Check and close" label="Remark (optional)" submit="Close job" onClose={close}>
          <p>You confirm that you have seen the result. A closed job cannot be changed any more.</p>
        </NoteDialog>
      )}
    </article>
  );
}

const Fact = ({ label, children }: { label: string; children: ReactNode }) => (
  <div>
    <dt>{label}</dt>
    <dd>{children}</dd>
  </div>
);

/* ---------- Checklist ---------- */

function Task({ order, task, editable }: { order: WorkOrderDetail; task: WorkOrderDetail["tasks"][number]; editable: boolean }) {
  const [asking, setAsking] = useState<"issue" | "skipped" | null>(null);
  const save = useChange(
    (input: { result: TaskResult | null; note: string }) => api.put(`/work-orders/${order.id}/tasks/${task.id}`, input),
    () => setAsking(null),
  );
  const choose = (result: TaskResult) => {
    save.reset();
    if (result === task.result) save.run({ result: null, note: "" });
    else if (result === "ok") save.run({ result, note: "" });
    else setAsking(result);
  };
  return (
    <li className={task.result ? `task task-${task.result}` : "task"}>
      <div className="task-row">
        <span>{task.label}</span>
        {editable ? (
          <div className="choices" role="group" aria-label={`Result for: ${task.label}`}>
            {TASK_RESULTS.map((result) => (
              <button
                key={result}
                type="button"
                aria-pressed={(asking ?? task.result) === result}
                disabled={save.busy}
                onClick={() => choose(result)}
              >
                {labels.taskResult[result]}
              </button>
            ))}
          </div>
        ) : (
          <span className={task.result ? "task-result" : "muted"}>{task.result ? labels.taskResult[task.result] : "Not done yet"}</span>
        )}
      </div>
      {task.note && !asking && <p className="task-note">{task.note}</p>}
      {asking && (
        <Form
          onSubmit={(values) => save.run({ result: asking, note: textOf(values, "note") })}
          error={save.error}
          fields={save.fields}
          busy={save.busy}
          submit="Save"
          onCancel={() => setAsking(null)}
        >
          <TextField
            label={asking === "issue" ? "What did you find?" : "Why is this step skipped?"}
            name="note"
            maxLength={300}
            error={save.fields.note}
            autoFocus
          />
        </Form>
      )}
      {!asking && save.error && (
        <p className="error" role="alert">
          {save.error.message}.
        </p>
      )}
    </li>
  );
}

/* ---------- Parts ---------- */

function Parts({ order, editable }: { order: WorkOrderDetail; editable: boolean }) {
  const [adding, setAdding] = useState(false);
  const back = useChange((partId: number) => api.post(`/work-orders/${order.id}/parts/return`, { partId, quantity: 1 }));
  const total = order.parts.reduce((sum, part) => sum + part.cost, 0);
  return (
    <section aria-labelledby="parts-title">
      <div className="section-head">
        <h2 id="parts-title">Parts used</h2>
        {editable && (
          <Button kind="plain" onClick={() => setAdding(true)}>
            Take a part
          </Button>
        )}
      </div>
      {order.parts.length === 0 ? (
        <p className="empty">No parts yet.</p>
      ) : (
        <ul className="lines">
          {order.parts.map((part) => (
            <li key={part.partId}>
              <span>
                {number(part.quantity)} {part.unit} {part.name}
              </span>
              <span className="muted">{money(part.cost)}</span>
              {editable && (
                <Button kind="text" busy={back.busy} onClick={() => back.run(part.partId)} aria-label={`Return 1 ${part.unit} ${part.name}`}>
                  Return 1
                </Button>
              )}
            </li>
          ))}
          {order.parts.length > 1 && (
            <li className="total">
              <span>Total</span>
              <span>{money(total)}</span>
            </li>
          )}
        </ul>
      )}
      {back.error && (
        <p className="error" role="alert">
          {back.error.message}.
        </p>
      )}
      {adding && <TakePart order={order} onClose={() => setAdding(false)} />}
    </section>
  );
}

function TakePart({ order, onClose }: { order: WorkOrderDetail; onClose: () => void }) {
  const parts = useQuery({ queryKey: ["parts"], queryFn: () => api.get<PartSummary[]>("/parts") });
  const [partId, setPartId] = useState("");
  const part = parts.data?.find((candidate) => String(candidate.id) === partId);
  const use = useChange((quantity: number | null) => api.post(`/work-orders/${order.id}/parts/use`, { partId: Number(partId), quantity }), onClose);
  return (
    <Dialog title="Take a part from the store" onClose={onClose}>
      <Form
        onSubmit={(values) => use.run(numberOf(values, "quantity"))}
        error={use.error}
        fields={use.fields}
        busy={use.busy}
        submit="Take part"
        onCancel={onClose}
      >
        <SelectField label="Part" value={partId} onChange={(event) => setPartId(event.target.value)} error={use.fields.partId && "Choose a part"}>
          <option value="">Choose a part</option>
          {parts.data?.map((candidate) => (
            <option key={candidate.id} value={candidate.id} disabled={candidate.stock === 0}>
              {candidate.name} ({candidate.stock === 0 ? "none left" : `${candidate.stock} ${candidate.unit}`})
            </option>
          ))}
        </SelectField>
        <TextField
          label="Quantity"
          name="quantity"
          type="number"
          inputMode="numeric"
          min={1}
          defaultValue={1}
          hint={part && `${number(part.stock)} ${part.unit} on shelf ${part.bin}`}
          error={use.fields.quantity}
        />
      </Form>
    </Dialog>
  );
}

/* ---------- History ---------- */

function History({ order }: { order: WorkOrderDetail }) {
  const [key, setKey] = useState(0);
  const comment = useChange(
    (message: string) => api.post(`/work-orders/${order.id}/comments`, { message }),
    () => setKey((value) => value + 1),
  );
  return (
    <section aria-labelledby="history-title">
      <h2 id="history-title">History</h2>
      <Form
        key={key}
        onSubmit={(values) => comment.run(textOf(values, "message"))}
        error={comment.error}
        fields={comment.fields}
        busy={comment.busy}
        submit="Add note"
      >
        <TextArea label="Note for the team" name="message" rows={2} maxLength={1000} error={comment.fields.message && "Write something first"} />
      </Form>
      <ol className="events">
        {order.events.map((event) => (
          <li key={event.id} className={event.kind === "comment" ? "comment" : undefined}>
            <p>{event.message}</p>
            <p className="muted">
              {event.by ?? "Torsi"}, {moment(event.at)}
            </p>
          </li>
        ))}
      </ol>
    </section>
  );
}

/* ---------- Dialogs ---------- */

function AssignDialog({ order, onClose }: { order: WorkOrderDetail; onClose: () => void }) {
  const team = useQuery({ queryKey: ["team"], queryFn: () => api.get<TeamMember[]>("/team") });
  const assign = useChange((userId: number | null) => api.post(`/work-orders/${order.id}/assign`, { userId }), onClose);
  return (
    <Dialog title={order.assigneeId ? "Reassign this job" : "Assign this job"} onClose={onClose}>
      <Loaded query={team}>
        {(members) => (
          <ul className="people">
            {members
              .filter((member) => member.active)
              .sort((a, b) => Number(b.role === "technician") - Number(a.role === "technician") || a.openWorkOrders - b.openWorkOrders)
              .map((member) => (
                <li key={member.id}>
                  <button type="button" disabled={assign.busy || member.id === order.assigneeId} onClick={() => assign.run(member.id)}>
                    <strong>{member.name}</strong>
                    <span>
                      {labels.role[member.role]}, {member.id === order.assigneeId ? "has this job now" : plural(member.openWorkOrders, "open job")}
                    </span>
                  </button>
                </li>
              ))}
          </ul>
        )}
      </Loaded>
      {assign.error && (
        <p className="error" role="alert">
          {assign.error.message}.
        </p>
      )}
      {order.status === "assigned" && (
        <Button kind="text" busy={assign.busy} onClick={() => assign.run(null)}>
          Remove the assignment
        </Button>
      )}
    </Dialog>
  );
}

function PlanDialog({ order, onClose }: { order: WorkOrderDetail; onClose: () => void }) {
  const plan = useChange(
    (values: FormData) => api.post(`/work-orders/${order.id}/plan`, { priority: textOf(values, "priority"), dueOn: textOf(values, "dueOn") || null }),
    onClose,
  );
  return (
    <Dialog title="Priority and due date" onClose={onClose}>
      <Form onSubmit={plan.run} error={plan.error} fields={plan.fields} busy={plan.busy} submit="Save" onCancel={onClose}>
        <SelectField label="Priority" name="priority" defaultValue={order.priority}>
          {PRIORITIES.map((value) => (
            <option key={value} value={value}>
              {labels.priority[value]}
            </option>
          ))}
        </SelectField>
        <TextField label="Due" name="dueOn" type="date" defaultValue={order.dueOn ?? ""} error={plan.fields.dueOn} />
      </Form>
    </Dialog>
  );
}

function CompleteDialog({ order, onClose }: { order: WorkOrderDetail; onClose: () => void }) {
  const repair = order.type === "corrective";
  const complete = useChange(
    (values: FormData) =>
      api.post(`/work-orders/${order.id}/complete`, {
        cause: textOf(values, "cause") || null,
        resolution: textOf(values, "resolution"),
        laborMinutes: numberOf(values, "laborMinutes"),
        meterHours: order.needsMeter ? numberOf(values, "meterHours") : null,
      }),
    onClose,
  );
  const { fields } = complete;
  return (
    <Dialog title="Complete this job" onClose={onClose}>
      <Form onSubmit={complete.run} error={complete.error} fields={fields} busy={complete.busy} submit="Complete job" onCancel={onClose}>
        {repair && (
          <SelectField label="What caused the fault?" name="cause" defaultValue="" error={fields.cause}>
            <option value="">Choose a cause</option>
            {FAILURE_CAUSES.map((value) => (
              <option key={value} value={value}>
                {labels.cause[value]}
              </option>
            ))}
          </SelectField>
        )}
        <TextArea
          label={repair ? "What did you do?" : "Remarks (optional)"}
          name="resolution"
          maxLength={2000}
          hint={repair ? "The next person with this fault will read it." : undefined}
          error={fields.resolution}
        />
        <div className="pair">
          <TextField
            label="Your working time, in minutes"
            name="laborMinutes"
            type="number"
            inputMode="numeric"
            min={1}
            error={fields.laborMinutes}
          />
          {order.needsMeter && (
            <TextField
              label="Hour meter now"
              name="meterHours"
              type="number"
              inputMode="numeric"
              min={order.needsMeter.lastHours ?? 0}
              hint={order.needsMeter.lastHours !== null ? `Last reading: ${number(order.needsMeter.lastHours)} h` : undefined}
              error={fields.meterHours}
            />
          )}
        </div>
      </Form>
    </Dialog>
  );
}

function NoteDialog({
  order,
  to,
  title,
  label,
  submit,
  keep,
  onClose,
  children,
}: {
  order: WorkOrderDetail;
  to: "waiting_parts" | "in_progress" | "cancelled" | "verified";
  title: string;
  label: string;
  submit: string;
  /** Replaces the word "Cancel" where it would be confusing. */
  keep?: string;
  onClose: () => void;
  children?: ReactNode;
}) {
  const move = useChange((note: string) => api.post(`/work-orders/${order.id}/transition`, { to, note }), onClose);
  return (
    <Dialog title={title} onClose={onClose}>
      {children}
      <Form
        onSubmit={(values) => move.run(textOf(values, "note"))}
        error={move.error}
        fields={move.fields}
        busy={move.busy}
        submit={submit}
        {...(keep
          ? {
              extra: (
                <Button kind="plain" onClick={onClose}>
                  {keep}
                </Button>
              ),
            }
          : { onCancel: onClose })}
      >
        <TextArea label={label} name="note" maxLength={500} error={move.fields.note} autoFocus />
      </Form>
    </Dialog>
  );
}
