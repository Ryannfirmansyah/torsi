import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import type { AssetSummary, PlanSummary, PlanTrigger } from "@torsi/shared";
import { api } from "../lib/api";
import { number, plantToday } from "../lib/format";
import { CheckField, Dialog, Form, Loaded, numberOf, SelectField, TextArea, TextField, textOf, useChange } from "./ui";

export function PlanForm({ plan, assetId, onClose }: { plan?: PlanSummary; assetId?: number; onClose: () => void }) {
  const assets = useQuery({ queryKey: ["assets"], queryFn: () => api.get<AssetSummary[]>("/assets") });
  const [chosen, setChosen] = useState(String(plan?.assetId ?? assetId ?? ""));
  const [opened] = useState(plan);
  const [trigger, setTrigger] = useState<PlanTrigger>(plan?.trigger ?? "calendar");
  const asset = assets.data?.find((item) => String(item.id) === chosen);
  const byMeter = trigger === "meter" && (asset?.hasMeter ?? true);

  const save = useChange((values: FormData) => {
    const body = {
      assetId: Number(chosen),
      title: textOf(values, "title"),
      trigger: byMeter ? "meter" : "calendar",
      intervalDays: byMeter ? null : numberOf(values, "intervalDays"),
      intervalHours: byMeter ? numberOf(values, "intervalHours") : null,
      leadDays: numberOf(values, "leadDays"),
      estMinutes: numberOf(values, "estMinutes"),
      lastDoneOn: textOf(values, "lastDoneOn"),
      lastDoneHours: byMeter ? numberOf(values, "lastDoneHours") : null,
      active: values.has("active"),
      tasks: textOf(values, "tasks")
        .split("\n")
        .map((line) => line.trim())
        .filter(Boolean),
    };
    if (!plan) return api.post("/plans", body);
    // Tells the server which last service this form was opened with, in case someone completes one meanwhile.
    return api.put(`/plans/${plan.id}`, { ...body, basedOn: { lastDoneOn: opened!.lastDoneOn, lastDoneHours: opened!.lastDoneHours } });
  }, onClose);
  const { fields } = save;
  const taskError = fields.tasks ?? Object.entries(fields).find(([key]) => key.startsWith("tasks."))?.[1];

  return (
    <Dialog title={plan ? "Edit service" : "Plan a service"} onClose={onClose}>
      <Loaded query={assets}>
        {(list) => (
          <Form
            onSubmit={save.run}
            error={save.error}
            fields={fields}
            busy={save.busy}
            submit={plan ? "Save changes" : "Plan service"}
            onCancel={onClose}
          >
            <SelectField
              label="Machine"
              value={chosen}
              disabled={plan !== undefined}
              onChange={(event) => setChosen(event.target.value)}
              error={fields.assetId}
            >
              <option value="">Choose a machine</option>
              {list
                .filter((item) => item.status !== "retired")
                .map((item) => (
                  <option key={item.id} value={item.id}>
                    {item.code} {item.name}
                  </option>
                ))}
            </SelectField>
            <TextField
              label="Name of the service"
              name="title"
              defaultValue={plan?.title}
              placeholder="Oil and filter change"
              maxLength={120}
              error={fields.title && "Give the service a name"}
            />
            <div className="pair">
              <SelectField
                label="Repeat by"
                value={byMeter ? "meter" : "calendar"}
                onChange={(event) => setTrigger(event.target.value as PlanTrigger)}
                error={fields.trigger}
              >
                <option value="calendar">Days</option>
                <option value="meter" disabled={asset !== undefined && !asset.hasMeter}>
                  Running hours
                </option>
              </SelectField>
              {byMeter ? (
                <TextField
                  key="hours"
                  label="Every … running hours"
                  name="intervalHours"
                  type="number"
                  min={1}
                  defaultValue={plan?.intervalHours ?? ""}
                  error={fields.intervalHours}
                />
              ) : (
                <TextField
                  key="days"
                  label="Every … days"
                  name="intervalDays"
                  type="number"
                  min={1}
                  defaultValue={plan?.intervalDays ?? ""}
                  error={fields.intervalDays}
                />
              )}
            </div>
            <div className="pair">
              <TextField
                label="Last done on"
                name="lastDoneOn"
                type="date"
                max={plantToday()}
                defaultValue={plan?.lastDoneOn ?? plantToday()}
                error={fields.lastDoneOn}
              />
              {byMeter && (
                <TextField
                  label="Hour meter at that time"
                  name="lastDoneHours"
                  type="number"
                  min={0}
                  key={chosen}
                  defaultValue={plan?.lastDoneHours ?? asset?.meterHours ?? 0}
                  hint={asset?.meterHours != null && `Now at ${number(asset.meterHours)} h`}
                  error={fields.lastDoneHours}
                />
              )}
            </div>
            <div className="pair">
              <TextField
                label="Raise the job … days before"
                name="leadDays"
                type="number"
                min={0}
                defaultValue={plan?.leadDays ?? 7}
                error={fields.leadDays}
              />
              <TextField
                label="Expected work, in minutes"
                name="estMinutes"
                type="number"
                min={5}
                defaultValue={plan?.estMinutes ?? 60}
                error={fields.estMinutes}
              />
            </div>
            <TextArea label="Checklist" name="tasks" rows={6} defaultValue={plan?.tasks.join("\n")} hint="One step per line." error={taskError} />
            <CheckField
              label="This service is active"
              name="active"
              defaultChecked={plan?.active ?? true}
              hint="Turn it off to pause the schedule without losing it."
            />
          </Form>
        )}
      </Loaded>
    </Dialog>
  );
}
