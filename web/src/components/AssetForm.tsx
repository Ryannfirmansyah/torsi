import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { CRITICALITIES, type Area, type AssetDetail, type AssetSummary } from "@torsi/shared";
import { api } from "../lib/api";
import { labels, plantToday } from "../lib/format";
import { Button, CheckField, Dialog, Form, Loaded, SelectField, TextArea, TextField, textOf, useChange } from "./ui";

const criticality = { A: "A: stops production", B: "B: slows production", C: "C: little effect" };

export function AssetForm({ asset, onClose, onSaved }: { asset?: AssetDetail; onClose: () => void; onSaved: (code: string) => void }) {
  const areas = useQuery({ queryKey: ["areas"], queryFn: () => api.get<Area[]>("/areas") });
  const assets = useQuery({ queryKey: ["assets"], queryFn: () => api.get<AssetSummary[]>("/assets") });
  const [newArea, setNewArea] = useState(false);
  const [area, setArea] = useState(String(asset?.areaId ?? ""));
  const save = useChange(
    async (values: FormData) => {
      let areaId = Number(area);
      if (newArea || areas.data?.length === 0) {
        const created = await api.post<Area>("/areas", { name: textOf(values, "areaName") });
        areaId = created.id;
        // Keep the new area chosen, in case something else in the form still needs fixing.
        await areas.refetch();
        setArea(String(created.id));
        setNewArea(false);
      }
      const body = {
        ...Object.fromEntries(
          ["code", "name", "category", "criticality", "manufacturer", "model", "serialNo", "installedOn", "notes"].map((name) => [
            name,
            textOf(values, name),
          ]),
        ),
        areaId,
        status: textOf(values, "status") || "running",
        hasMeter: values.has("hasMeter"),
      };
      return asset ? api.put<{ code: string }>(`/assets/${asset.code}`, body) : api.post<{ code: string }>("/assets", body);
    },
    ({ code }) => onSaved(code),
  );
  const { fields } = save;
  const areaTaken = fields.name === "This area already exists";
  const categories = [...new Set(assets.data?.map((item) => item.category))].sort();

  return (
    <Dialog title={asset ? `Edit ${asset.code}` : "Add a machine"} onClose={onClose}>
      <Loaded query={areas}>
        {(list) => (
          <Form
            onSubmit={save.run}
            error={save.error}
            fields={fields}
            busy={save.busy}
            submit={asset ? "Save changes" : "Add machine"}
            onCancel={onClose}
          >
            <div className="pair">
              <TextField
                label="Code"
                name="code"
                defaultValue={asset?.code}
                placeholder="CMP-01"
                maxLength={24}
                hint="As written on the machine's plate."
                error={fields.code}
              />
              <SelectField label="How critical is it?" name="criticality" defaultValue={asset?.criticality ?? "B"}>
                {CRITICALITIES.map((value) => (
                  <option key={value} value={value}>
                    {criticality[value]}
                  </option>
                ))}
              </SelectField>
            </div>
            <TextField
              label="Name"
              name="name"
              defaultValue={asset?.name}
              maxLength={120}
              error={fields.name && !areaTaken ? "Give the machine a name" : undefined}
            />
            <div className="pair">
              {newArea || list.length === 0 ? (
                <TextField label="New area" name="areaName" maxLength={80} error={areaTaken ? fields.name : undefined} />
              ) : (
                <SelectField label="Area" value={area} onChange={(event) => setArea(event.target.value)} error={fields.areaId && "Choose an area"}>
                  <option value="">Choose an area</option>
                  {list.map((item) => (
                    <option key={item.id} value={item.id}>
                      {item.name}
                    </option>
                  ))}
                </SelectField>
              )}
              <div className="field">
                <TextField
                  label="Kind of machine"
                  name="category"
                  list="categories"
                  defaultValue={asset?.category}
                  maxLength={60}
                  error={fields.category && "Say what kind of machine it is"}
                />
                <datalist id="categories">
                  {categories.map((category) => (
                    <option key={category} value={category} />
                  ))}
                </datalist>
              </div>
            </div>
            {list.length > 0 && (
              <Button kind="text" onClick={() => setNewArea(!newArea)}>
                {newArea ? "Choose an existing area" : "Add a new area"}
              </Button>
            )}
            <div className="pair">
              <TextField label="Maker (optional)" name="manufacturer" defaultValue={asset?.manufacturer} maxLength={80} />
              <TextField label="Model (optional)" name="model" defaultValue={asset?.model} maxLength={80} />
            </div>
            <div className="pair">
              <TextField label="Serial number (optional)" name="serialNo" defaultValue={asset?.serialNo} maxLength={80} />
              <TextField
                label="Installed on"
                name="installedOn"
                type="date"
                max={plantToday()}
                defaultValue={asset?.installedOn}
                error={fields.installedOn}
              />
            </div>
            <SelectField
              label="Status"
              name="status"
              defaultValue={asset?.status === "down" ? "running" : (asset?.status ?? "running")}
              disabled={asset?.status === "down"}
              hint={asset?.status === "down" ? "Stopped by a work order. It changes when that job marks the machine as running." : undefined}
            >
              {(["running", "standby", "retired"] as const).map((value) => (
                <option key={value} value={value}>
                  {labels.assetStatus[value]}
                </option>
              ))}
            </SelectField>
            <CheckField
              label="It has an hour meter"
              name="hasMeter"
              defaultChecked={asset?.hasMeter}
              hint="Needed to plan services by running hours."
            />
            <TextArea label="Notes (optional)" name="notes" defaultValue={asset?.notes} maxLength={1000} />
          </Form>
        )}
      </Loaded>
    </Dialog>
  );
}
