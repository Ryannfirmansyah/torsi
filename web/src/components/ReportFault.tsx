import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { useMatch, useNavigate } from "react-router";
import { PRIORITIES, type AssetSummary, type Priority } from "@torsi/shared";
import { api } from "../lib/api";
import { labels, plantToday } from "../lib/format";
import { CheckField, Dialog, Form, SelectField, TextArea, TextField, textOf, useChange } from "./ui";

/** Reporting a fault is the one thing everyone does, so the button is on every page. */
export function ReportFault() {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button type="button" className="report" onClick={() => setOpen(true)}>
        Report a fault
      </button>
      {open && <ReportDialog onClose={() => setOpen(false)} />}
    </>
  );
}

function ReportDialog({ onClose }: { onClose: () => void }) {
  const navigate = useNavigate();
  const here = useMatch("/assets/:code")?.params.code;
  const assets = useQuery({ queryKey: ["assets"], queryFn: () => api.get<AssetSummary[]>("/assets") });
  const [stopped, setStopped] = useState(false);
  const [priority, setPriority] = useState<Priority>("normal");
  const report = useChange(
    (values: FormData) =>
      api.post<{ id: number }>("/work-orders", {
        assetId: Number(textOf(values, "assetId")),
        title: textOf(values, "title"),
        description: textOf(values, "description"),
        priority,
        dueOn: textOf(values, "dueOn") || null,
        assetStopped: stopped,
      }),
    ({ id }) => {
      onClose();
      void navigate(`/work-orders/${id}`);
    },
  );
  const machines = assets.data?.filter((asset) => asset.status !== "retired") ?? [];

  return (
    <Dialog title="Report a fault" onClose={onClose}>
      <Form onSubmit={report.run} error={report.error} fields={report.fields} busy={report.busy} submit="Report fault" onCancel={onClose}>
        <SelectField
          label="Machine"
          name="assetId"
          key={machines.length}
          defaultValue={machines.find((asset) => asset.code === here)?.id ?? ""}
          error={report.fields.assetId}
        >
          <option value="">Choose a machine</option>
          {machines.map((asset) => (
            <option key={asset.id} value={asset.id}>
              {asset.code} {asset.name}
            </option>
          ))}
        </SelectField>
        <TextField label="What is wrong?" name="title" placeholder="Pump is leaking at the seal" maxLength={140} error={report.fields.title} />
        <TextArea label="Details (optional)" name="description" hint="Sounds, smells, alarms on the panel, and when it started." maxLength={2000} />
        <CheckField
          label="The machine is stopped"
          hint="Downtime is counted from now until someone marks it as running again."
          checked={stopped}
          onChange={(event) => {
            setStopped(event.target.checked);
            if (event.target.checked && priority !== "urgent") setPriority("high");
          }}
        />
        <div className="pair">
          <SelectField label="Priority" value={priority} onChange={(event) => setPriority(event.target.value as Priority)}>
            {PRIORITIES.map((value) => (
              <option key={value} value={value}>
                {labels.priority[value]}
              </option>
            ))}
          </SelectField>
          <TextField label="Needed by (optional)" name="dueOn" type="date" min={plantToday()} error={report.fields.dueOn} />
        </div>
      </Form>
    </Dialog>
  );
}
