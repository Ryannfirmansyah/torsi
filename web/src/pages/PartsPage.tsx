import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { Link } from "react-router";
import type { PartMovement, PartSummary } from "@torsi/shared";
import { api } from "../lib/api";
import { labels, moment, money, number, plural } from "../lib/format";
import { useManages } from "../lib/session";
import { Button, Dialog, Empty, Form, Loaded, numberOf, PageHeader, TextField, textOf, useChange, useTitle } from "../components/ui";

type Open = { kind: "edit" | "receive" | "count" | "history"; part: PartSummary } | { kind: "new" } | null;

export function PartsPage() {
  useTitle("Parts");
  const manages = useManages();
  const [open, setOpen] = useState<Open>(null);
  const [search, setSearch] = useState("");
  const [lowOnly, setLowOnly] = useState(false);
  const parts = useQuery({ queryKey: ["parts"], queryFn: () => api.get<PartSummary[]>("/parts") });
  const close = () => setOpen(null);

  return (
    <>
      <PageHeader title="Spare parts">{manages && <Button onClick={() => setOpen({ kind: "new" })}>Add a part</Button>}</PageHeader>
      <Loaded query={parts}>
        {(all) => {
          const words = search.toLowerCase().split(/\s+/).filter(Boolean);
          const shown = all.filter(
            (part) => (!lowOnly || part.low) && words.every((word) => `${part.sku} ${part.name} ${part.bin}`.toLowerCase().includes(word)),
          );
          const value = all.reduce((sum, part) => sum + part.stock * part.unitCost, 0);
          const low = all.filter((part) => part.low).length;
          return (
            <>
              <div className="filters">
                <input
                  type="search"
                  aria-label="Search parts"
                  placeholder="Search by name, SKU or shelf"
                  value={search}
                  onChange={(event) => setSearch(event.target.value)}
                />
                <label className="toggle">
                  <input type="checkbox" checked={lowOnly} onChange={(event) => setLowOnly(event.target.checked)} />
                  <span>To order ({low})</span>
                </label>
              </div>
              <p className="muted count">
                {plural(all.length, "part")}, stock worth {money(value)}
              </p>
              {shown.length === 0 ? (
                <Empty>{all.length === 0 ? "The store is empty." : "No part matches."}</Empty>
              ) : (
                <div className="table-wrap">
                  <table className="parts">
                    <thead>
                      <tr>
                        <th scope="col">Part</th>
                        <th scope="col">Shelf</th>
                        <th scope="col" className="end">
                          In stock
                        </th>
                        <th scope="col" className="end">
                          Minimum
                        </th>
                        <th scope="col" className="end">
                          Price
                        </th>
                        <th scope="col">
                          <span className="hidden">Actions</span>
                        </th>
                      </tr>
                    </thead>
                    <tbody>
                      {shown.map((part) => (
                        <tr key={part.id}>
                          <th scope="row">
                            <span className="row-name">{part.name}</span>
                            <span className="muted">{part.sku}</span>
                          </th>
                          <td>{part.bin || "–"}</td>
                          <td className="end">
                            <span className={part.stock === 0 ? "late" : part.low ? "low" : undefined}>
                              {number(part.stock)} {part.unit}
                            </span>
                          </td>
                          <td className="end">{number(part.minStock)}</td>
                          <td className="end">{money(part.unitCost)}</td>
                          <td className="row-actions">
                            {manages && (
                              <>
                                <Button kind="text" onClick={() => setOpen({ kind: "receive", part })} aria-label={`Receive ${part.name}`}>
                                  Receive
                                </Button>
                                <Button kind="text" onClick={() => setOpen({ kind: "count", part })} aria-label={`Correct the count of ${part.name}`}>
                                  Count
                                </Button>
                                <Button kind="text" onClick={() => setOpen({ kind: "edit", part })} aria-label={`Edit ${part.name}`}>
                                  Edit
                                </Button>
                              </>
                            )}
                            <Button kind="text" onClick={() => setOpen({ kind: "history", part })} aria-label={`History of ${part.name}`}>
                              History
                            </Button>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </>
          );
        }}
      </Loaded>
      {open?.kind === "new" && <PartForm onClose={close} />}
      {open?.kind === "edit" && <PartForm part={open.part} onClose={close} />}
      {(open?.kind === "receive" || open?.kind === "count") && <StockForm part={open.part} kind={open.kind} onClose={close} />}
      {open?.kind === "history" && <PartHistory part={open.part} onClose={close} />}
    </>
  );
}

function PartForm({ part, onClose }: { part?: PartSummary; onClose: () => void }) {
  const save = useChange((values: FormData) => {
    const body = {
      sku: textOf(values, "sku"),
      name: textOf(values, "name"),
      unit: textOf(values, "unit"),
      bin: textOf(values, "bin"),
      minStock: numberOf(values, "minStock"),
      unitCost: numberOf(values, "unitCost"),
    };
    return part ? api.put(`/parts/${part.id}`, body) : api.post("/parts", body);
  }, onClose);
  const { fields } = save;
  return (
    <Dialog title={part ? "Edit part" : "Add a part"} onClose={onClose}>
      <Form onSubmit={save.run} error={save.error} fields={fields} busy={save.busy} submit={part ? "Save changes" : "Add part"} onCancel={onClose}>
        <TextField label="Name" name="name" defaultValue={part?.name} maxLength={120} error={fields.name} />
        <div className="pair">
          <TextField label="SKU" name="sku" defaultValue={part?.sku} maxLength={40} error={fields.sku} />
          <TextField label="Shelf (optional)" name="bin" defaultValue={part?.bin} maxLength={40} />
        </div>
        <div className="pair">
          <TextField label="Unit" name="unit" defaultValue={part?.unit ?? "pcs"} maxLength={16} error={fields.unit} />
          <TextField
            label="Price per unit, in rupiah"
            name="unitCost"
            type="number"
            min={0}
            defaultValue={part?.unitCost ?? ""}
            error={fields.unitCost}
          />
        </div>
        <TextField
          label="Order again at"
          name="minStock"
          type="number"
          min={0}
          defaultValue={part?.minStock ?? 1}
          hint="The part shows up as “to order” at this level."
          error={fields.minStock}
        />
        {!part && <p className="muted">The part starts at zero. Use “Receive” to put the first ones in stock.</p>}
      </Form>
    </Dialog>
  );
}

function StockForm({ part, kind, onClose }: { part: PartSummary; kind: "receive" | "count"; onClose: () => void }) {
  const receive = kind === "receive";
  const save = useChange(
    (values: FormData) =>
      api.post(
        `/parts/${part.id}/stock`,
        receive
          ? { reason: "receive", quantity: numberOf(values, "amount"), note: textOf(values, "note") }
          : { reason: "adjust", counted: numberOf(values, "amount"), note: textOf(values, "note") },
      ),
    onClose,
  );
  return (
    <Dialog title={receive ? `Receive ${part.name}` : `Count ${part.name}`} onClose={onClose}>
      <Form
        onSubmit={save.run}
        error={save.error}
        fields={save.fields}
        busy={save.busy}
        submit={receive ? "Add to stock" : "Correct stock"}
        onCancel={onClose}
      >
        <TextField
          label={receive ? `How many ${part.unit} arrived?` : `How many ${part.unit} are on the shelf?`}
          name="amount"
          type="number"
          inputMode="numeric"
          min={receive ? 1 : 0}
          hint={`The records say ${number(part.stock)} ${part.unit}.`}
          error={save.fields.quantity ?? save.fields.counted}
          autoFocus
        />
        <TextField
          label={receive ? "Delivery note (optional)" : "Reason for the difference"}
          name="note"
          maxLength={200}
          error={save.fields.note && "Say why the count is different"}
        />
      </Form>
    </Dialog>
  );
}

function PartHistory({ part, onClose }: { part: PartSummary; onClose: () => void }) {
  const movements = useQuery({ queryKey: ["movements", part.id], queryFn: () => api.get<PartMovement[]>(`/parts/${part.id}/movements`) });
  return (
    <Dialog title={part.name} onClose={onClose}>
      <Loaded query={movements}>
        {(list) =>
          list.length === 0 ? (
            <Empty>Nothing has moved yet.</Empty>
          ) : (
            <ul className="lines ledger">
              {list.map((movement) => (
                <li key={movement.id}>
                  <strong className={movement.delta > 0 ? "plus" : undefined}>
                    {movement.delta > 0 ? "+" : "−"}
                    {number(Math.abs(movement.delta))}
                  </strong>
                  <span>
                    {labels.movement[movement.reason]}
                    {movement.workOrder && (
                      <>
                        {" "}
                        for <Link to={`/work-orders/${movement.workOrder.id}`}>{movement.workOrder.number}</Link>
                      </>
                    )}
                    {movement.note && `: ${movement.note}`}
                    <br />
                    <span className="muted">
                      {moment(movement.at)}
                      {movement.by && `, ${movement.by}`}
                    </span>
                  </span>
                  <span>
                    {number(movement.balance)} {part.unit} left
                  </span>
                </li>
              ))}
            </ul>
          )
        }
      </Loaded>
    </Dialog>
  );
}
