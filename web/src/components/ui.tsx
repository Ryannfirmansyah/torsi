import { useMutation } from "@tanstack/react-query";
import {
  useEffect,
  useId,
  useRef,
  type ButtonHTMLAttributes,
  type FormEvent,
  type InputHTMLAttributes,
  type ReactNode,
  type SelectHTMLAttributes,
  type TextareaHTMLAttributes,
} from "react";
import { Link } from "react-router";
import type { AssetStatus, Priority, WorkOrderStatus, WorkOrderSummary } from "@torsi/shared";
import { refreshAll, RequestError } from "../lib/api";
import { day, dayOf, daysFromToday, dueIn, labels } from "../lib/format";

/* ---------- Marks ---------- */

/** A machine's code, drawn like the riveted plate on the machine itself. */
export const Tag = ({ code, link = true }: { code: string; link?: boolean }) =>
  link ? (
    <Link className="tag" to={`/assets/${code}`}>
      {code}
    </Link>
  ) : (
    <span className="tag">{code}</span>
  );

export const AssetState = ({ status }: { status: AssetStatus }) => <span className={`state state-${status}`}>{labels.assetStatus[status]}</span>;

export const OrderState = ({ status }: { status: WorkOrderStatus }) => <span className={`state state-${status}`}>{labels.orderStatus[status]}</span>;

/** Normal and low priority stay quiet, so that the others stand out. */
export const PriorityMark = ({ priority }: { priority: Priority }) => (
  <span className={`priority priority-${priority}`}>{labels.priority[priority]}</span>
);

export function Due({ on, overdue }: { on: string | null; overdue: boolean }) {
  if (!on) return <span className="muted">No date</span>;
  return (
    <span className={overdue ? "late" : undefined}>
      {day(on)} <span className={overdue ? undefined : "muted"}>({dueIn(daysFromToday(on))})</span>
    </span>
  );
}

/* ---------- Page parts ---------- */

export function PageHeader({ title, children, note }: { title: ReactNode; children?: ReactNode; note?: ReactNode }) {
  return (
    <header className="page-header">
      <div>
        <h1>{title}</h1>
        {note && <p className="muted">{note}</p>}
      </div>
      {children && <div className="actions">{children}</div>}
    </header>
  );
}

export function useTitle(title: string) {
  useEffect(() => {
    document.title = title ? `${title} | Torsi` : "Torsi";
  }, [title]);
}

export const Empty = ({ children }: { children: ReactNode }) => <p className="empty">{children}</p>;

/** Shows loading and errors in one place, so that pages only describe what they have. */
export function Loaded<T>({
  query,
  children,
}: {
  query: { data: T | undefined; error: Error | null; refetch: () => unknown };
  children: (data: T) => ReactNode;
}) {
  if (query.data !== undefined) return <>{children(query.data)}</>;
  if (query.error) {
    return (
      <div className="notice" role="alert">
        <p>{query.error.message}.</p>
        {!(query.error instanceof RequestError && query.error.status === 404) && (
          <Button kind="plain" onClick={() => query.refetch()}>
            Try again
          </Button>
        )}
      </div>
    );
  }
  return (
    <p className="loading" role="status">
      Loading…
    </p>
  );
}

/* ---------- Controls ---------- */

export const Button = ({
  kind = "main",
  busy = false,
  className = "",
  ...rest
}: ButtonHTMLAttributes<HTMLButtonElement> & { kind?: "main" | "plain" | "text"; busy?: boolean }) => (
  <button type="button" {...rest} className={`button button-${kind} ${className}`} disabled={rest.disabled || busy} aria-busy={busy || undefined} />
);

function Labelled({
  label,
  hint,
  error,
  children,
}: {
  label: string;
  hint?: ReactNode;
  error?: string | undefined;
  children: (props: { id: string; "aria-describedby": string | undefined; "aria-invalid": true | undefined }) => ReactNode;
}) {
  const id = useId();
  const describedBy = [hint && `${id}-hint`, error && `${id}-error`].filter(Boolean).join(" ") || undefined;
  return (
    <div className="field">
      <label htmlFor={id}>{label}</label>
      {children({ id, "aria-describedby": describedBy, "aria-invalid": error ? true : undefined })}
      {hint && (
        <p className="hint" id={`${id}-hint`}>
          {hint}
        </p>
      )}
      {error && (
        <p className="error" id={`${id}-error`}>
          {error}
        </p>
      )}
    </div>
  );
}

interface FieldProps {
  label: string;
  hint?: ReactNode;
  error?: string | undefined;
}

export const TextField = ({ label, hint, error, ...rest }: FieldProps & InputHTMLAttributes<HTMLInputElement>) => (
  <Labelled {...{ label, hint, error }}>{(props) => <input {...rest} {...props} />}</Labelled>
);

export const TextArea = ({ label, hint, error, ...rest }: FieldProps & TextareaHTMLAttributes<HTMLTextAreaElement>) => (
  <Labelled {...{ label, hint, error }}>{(props) => <textarea rows={3} {...rest} {...props} />}</Labelled>
);

export const SelectField = ({ label, hint, error, children, ...rest }: FieldProps & SelectHTMLAttributes<HTMLSelectElement>) => (
  <Labelled {...{ label, hint, error }}>
    {(props) => (
      <select {...rest} {...props}>
        {children}
      </select>
    )}
  </Labelled>
);

export const CheckField = ({ label, hint, ...rest }: { label: string; hint?: ReactNode } & InputHTMLAttributes<HTMLInputElement>) => {
  const id = useId();
  return (
    <div className="check">
      <input type="checkbox" id={id} aria-describedby={hint ? `${id}-hint` : undefined} {...rest} />
      <label htmlFor={id}>{label}</label>
      {hint && (
        <p className="hint" id={`${id}-hint`}>
          {hint}
        </p>
      )}
    </div>
  );
};

/* ---------- Dialogs and forms ---------- */

/** A native modal dialog: the browser handles focus, Escape and the page behind it. */
export function Dialog({ title, onClose, children }: { title: string; onClose: () => void; children: ReactNode }) {
  const ref = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  useEffect(() => {
    const dialog = ref.current!;
    const opener = document.activeElement as HTMLElement | null;
    if (!dialog.open) dialog.showModal();
    return () => {
      dialog.close();
      // The browser cannot do this itself, because the dialog leaves the page while it closes.
      opener?.focus();
    };
  }, []);
  return (
    <dialog
      ref={ref}
      aria-labelledby={titleId}
      onCancel={(event) => {
        event.preventDefault();
        onClose();
      }}
    >
      <div className="dialog-head">
        <h2 id={titleId}>{title}</h2>
        <button type="button" className="close" onClick={onClose} aria-label="Close">
          <svg viewBox="0 0 16 16" aria-hidden="true">
            <path d="m3 3 10 10M13 3 3 13" />
          </svg>
        </button>
      </div>
      {children}
    </dialog>
  );
}

/** Sends a change, refreshes what is on screen, and hands back errors for the form to show. */
export function useChange<Input, Output>(send: (input: Input) => Promise<Output>, onDone?: (output: Output) => void) {
  const mutation = useMutation({
    mutationFn: send,
    onSuccess: async (output) => {
      await refreshAll();
      onDone?.(output);
    },
  });
  const error = mutation.error as RequestError | null;
  return { run: mutation.mutate, busy: mutation.isPending, error, fields: error?.fields ?? {}, reset: mutation.reset };
}

export function Form({
  onSubmit,
  error,
  fields = {},
  busy,
  submit,
  onCancel,
  children,
  extra,
}: {
  onSubmit: (values: FormData) => void;
  error: Error | null;
  /** Errors already shown next to a field; the message is not repeated at the bottom. */
  fields?: Record<string, string>;
  busy: boolean;
  submit: string;
  onCancel?: () => void;
  children: ReactNode;
  extra?: ReactNode;
}) {
  const ref = useRef<HTMLFormElement>(null);
  useEffect(() => {
    if (error) ref.current?.querySelector<HTMLElement>('[aria-invalid="true"]')?.focus();
  }, [error]);
  const handle = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    onSubmit(new FormData(event.currentTarget));
  };
  const shown = Object.values(fields).includes(error?.message ?? "");
  return (
    <form ref={ref} onSubmit={handle} noValidate className="form">
      {children}
      {error && !shown && (
        <p className="error" role="alert">
          {error.message}.
        </p>
      )}
      <div className="form-actions">
        <Button type="submit" busy={busy}>
          {submit}
        </Button>
        {onCancel && (
          <Button kind="plain" onClick={onCancel}>
            Cancel
          </Button>
        )}
        {extra}
      </div>
    </form>
  );
}

export const textOf = (values: FormData, name: string) => String(values.get(name) ?? "");
/** An empty number box is "nothing entered", which is not the same as zero. */
export const numberOf = (values: FormData, name: string) => {
  const text = textOf(values, name).trim();
  return text === "" ? null : Number(text);
};

/* ---------- Work order list, used on several pages ---------- */

export const WorkOrderList = ({ items, showAsset = true }: { items: WorkOrderSummary[]; showAsset?: boolean }) => (
  <ul className="orders">
    {items.map((order) => {
      const finished = order.status === "completed" || order.status === "verified" || order.status === "cancelled";
      return (
        <li key={order.id} className={order.assetStopped ? "order stopped" : "order"}>
          {showAsset && <Tag code={order.assetCode} />}
          <div className="order-main">
            <Link className="order-title" to={`/work-orders/${order.id}`}>
              {order.title}
            </Link>
            <p className="muted">
              {showAsset && `${order.assetName}, `}
              {order.type === "preventive" ? (showAsset ? "planned service" : "Planned service") : showAsset ? "repair" : "Repair"}, {order.number}
            </p>
          </div>
          <div className="order-who">{order.assignee ?? <span className="muted">Nobody yet</span>}</div>
          <div className="order-when">
            {finished ? (
              <span className="muted">{order.completedAt ? day(dayOf(order.completedAt)) : ""}</span>
            ) : (
              <Due on={order.dueOn} overdue={order.overdue} />
            )}
          </div>
          <div className="order-state">
            <OrderState status={order.status} />
            {!finished && (order.priority === "urgent" || order.priority === "high") && <PriorityMark priority={order.priority} />}
          </div>
        </li>
      );
    })}
  </ul>
);
