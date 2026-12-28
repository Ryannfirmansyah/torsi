import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { useNavigate, useParams } from "react-router";
import type { AssetDetail, PlanSummary } from "@torsi/shared";
import { api } from "../lib/api";
import { day, dueIn, fullDay, hours, moment, money, number, percent, plural } from "../lib/format";
import { useManages } from "../lib/session";
import { AssetForm } from "../components/AssetForm";
import { PlanForm } from "../components/PlanForm";
import {
  AssetState,
  Button,
  CheckField,
  Dialog,
  Empty,
  Form,
  Loaded,
  numberOf,
  TextField,
  useChange,
  useTitle,
  WorkOrderList,
} from "../components/ui";

export function AssetPage() {
  const { code = "" } = useParams();
  const asset = useQuery({ queryKey: ["asset", code.toUpperCase()], queryFn: () => api.get<AssetDetail>(`/assets/${encodeURIComponent(code)}`) });
  useTitle(asset.data ? `${asset.data.code} ${asset.data.name}` : "Machine");
  return <Loaded query={asset}>{(data) => <Asset asset={data} />}</Loaded>;
}

function Asset({ asset }: { asset: AssetDetail }) {
  const navigate = useNavigate();
  const manages = useManages();
  const [dialog, setDialog] = useState<"edit" | "meter" | "plan" | PlanSummary | null>(null);
  const [all, setAll] = useState(false);
  const close = () => setDialog(null);
  const { reliability } = asset;
  const orders = all ? asset.workOrders : asset.workOrders.slice(0, 8);

  return (
    <>
      {/* The nameplate: what is stamped on the machine, plus its label to scan. */}
      <header className="plate">
        <div className="plate-main">
          <p className="plate-code">{asset.code}</p>
          <h1>{asset.name}</h1>
          <p>
            <AssetState status={asset.status} />
          </p>
          <dl>
            <div>
              <dt>Area</dt>
              <dd>{asset.area}</dd>
            </div>
            <div>
              <dt>Kind</dt>
              <dd>{asset.category}</dd>
            </div>
            <div>
              <dt>Critical</dt>
              <dd>{asset.criticality}</dd>
            </div>
            {(asset.manufacturer || asset.model) && (
              <div>
                <dt>Make</dt>
                <dd>{[asset.manufacturer, asset.model].filter(Boolean).join(" ")}</dd>
              </div>
            )}
            {asset.serialNo && (
              <div>
                <dt>Serial no.</dt>
                <dd>{asset.serialNo}</dd>
              </div>
            )}
            <div>
              <dt>Installed</dt>
              <dd>{fullDay(asset.installedOn)}</dd>
            </div>
          </dl>
        </div>
        <img
          className="plate-qr"
          src={`/api/assets/${asset.code}/qr.svg`}
          alt={`QR code that opens the page of ${asset.code}`}
          width="116"
          height="116"
        />
      </header>
      {asset.notes && <p className="plate-notes">{asset.notes}</p>}
      {(manages || asset.hasMeter) && (
        <div className="actions">
          {asset.hasMeter && asset.status !== "retired" && <Button onClick={() => setDialog("meter")}>Enter meter reading</Button>}
          {manages && (
            <Button kind="plain" onClick={() => setDialog("edit")}>
              Edit machine
            </Button>
          )}
        </div>
      )}

      <dl className="figures">
        <div className="figure">
          <dt>Able to run</dt>
          <dd>
            <strong>{percent(reliability.availability)}</strong>
            <span>over the last 12 months</span>
          </dd>
        </div>
        <div className="figure">
          <dt>Failures</dt>
          <dd>
            <strong>{number(reliability.failures)}</strong>
            <span>{reliability.mtbfHours === null ? "none in 12 months" : `one every ${number(Math.round(reliability.mtbfHours / 24))} days`}</span>
          </dd>
        </div>
        <div className="figure">
          <dt>Time to repair</dt>
          <dd>
            <strong>{hours(reliability.mttrHours)}</strong>
            <span>average, {hours(reliability.downtimeHours)} in total</span>
          </dd>
        </div>
        <div className="figure">
          <dt>Parts used</dt>
          <dd>
            <strong>{money(asset.partsCost)}</strong>
            <span>since records began</span>
          </dd>
        </div>
      </dl>

      <div className="split">
        <section aria-labelledby="asset-orders">
          <h2 id="asset-orders">Work on this machine</h2>
          {orders.length === 0 ? <Empty>Nothing has been recorded yet.</Empty> : <WorkOrderList items={orders} showAsset={false} />}
          {!all && asset.workOrders.length > orders.length && (
            <Button kind="plain" className="more" onClick={() => setAll(true)}>
              Show all {asset.workOrders.length}
            </Button>
          )}
        </section>

        <div className="stack">
          <section aria-labelledby="asset-plans">
            <div className="section-head">
              <h2 id="asset-plans">Planned services</h2>
              {manages && asset.status !== "retired" && (
                <Button kind="plain" onClick={() => setDialog("plan")}>
                  Plan a service
                </Button>
              )}
            </div>
            {asset.plans.length === 0 ? (
              <Empty>No services are planned.</Empty>
            ) : (
              <ul className="lines">
                {asset.plans.map((plan) => (
                  <li key={plan.id}>
                    <span>
                      {plan.title}
                      <br />
                      <span className="muted">
                        {plan.trigger === "meter" ? `every ${number(plan.intervalHours!)} h` : `every ${plural(plan.intervalDays!, "day")}`}, last
                        done {day(plan.lastDoneOn)}
                        {plan.skippedOn && ", one skipped since"}
                      </span>
                    </span>
                    <span className={plan.daysLeft !== null && plan.daysLeft < 0 ? "late" : undefined}>
                      {!plan.active ? "Paused" : plan.nextDueOn ? day(plan.nextDueOn) : `at ${number(plan.nextDueHours!)} h`}
                      {plan.daysLeft !== null && (
                        <>
                          <br />
                          <span className={plan.daysLeft < 0 ? undefined : "muted"}>{dueIn(plan.daysLeft)}</span>
                        </>
                      )}
                    </span>
                    {manages && (
                      <Button kind="text" onClick={() => setDialog(plan)} aria-label={`Edit ${plan.title}`}>
                        Edit
                      </Button>
                    )}
                  </li>
                ))}
              </ul>
            )}
          </section>
          {asset.hasMeter && (
            <section aria-labelledby="asset-meter">
              <h2 id="asset-meter">Hour meter</h2>
              {asset.readings.length === 0 ? (
                <Empty>No readings yet.</Empty>
              ) : (
                <>
                  {asset.hoursPerDay !== null && <p className="lead">Runs about {asset.hoursPerDay.toFixed(1)} hours a day.</p>}
                  <ul className="lines">
                    {asset.readings.slice(0, 5).map((reading) => (
                      <li key={reading.readAt}>
                        <span>{number(reading.hours)} h</span>
                        <span className="muted">
                          {moment(reading.readAt)}
                          {reading.by && `, ${reading.by}`}
                        </span>
                      </li>
                    ))}
                  </ul>
                </>
              )}
            </section>
          )}
        </div>
      </div>

      {dialog === "edit" && (
        <AssetForm
          asset={asset}
          onClose={close}
          onSaved={(code) => {
            close();
            void navigate(`/assets/${code}`, { replace: true });
          }}
        />
      )}
      {dialog === "meter" && <MeterDialog asset={asset} onClose={close} />}
      {dialog === "plan" && <PlanForm assetId={asset.id} onClose={close} />}
      {dialog !== null && typeof dialog === "object" && <PlanForm plan={dialog} onClose={close} />}
    </>
  );
}

function MeterDialog({ asset, onClose }: { asset: AssetDetail; onClose: () => void }) {
  const manages = useManages();
  const [correction, setCorrection] = useState(false);
  const save = useChange((value: number | null) => api.post(`/assets/${asset.code}/readings`, { hours: value, correction }), onClose);
  return (
    <Dialog title={`Hour meter of ${asset.code}`} onClose={onClose}>
      <Form
        onSubmit={(values) => save.run(numberOf(values, "hours"))}
        error={save.error}
        fields={save.fields}
        busy={save.busy}
        submit="Save reading"
        onCancel={onClose}
      >
        <TextField
          label={correction ? "What should the last reading have been?" : "What does the meter read now?"}
          name="hours"
          type="number"
          inputMode="numeric"
          min={correction ? 0 : (asset.meterHours ?? 0)}
          hint={asset.meterHours !== null && `Last reading: ${number(asset.meterHours)} h`}
          error={save.fields.hours}
          autoFocus
        />
        {manages && asset.meterHours !== null && (
          <CheckField
            label="The last reading was a mistake"
            checked={correction}
            onChange={(event) => setCorrection(event.target.checked)}
            hint="The new number takes its place. If a service was completed with the wrong number, correct that service too."
          />
        )}
      </Form>
    </Dialog>
  );
}
