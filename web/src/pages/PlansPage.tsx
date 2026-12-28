import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { Link } from "react-router";
import type { PlanSummary } from "@torsi/shared";
import { api } from "../lib/api";
import { day, dueIn, minutes, number, plural } from "../lib/format";
import { useManages } from "../lib/session";
import { PlanForm } from "../components/PlanForm";
import { Button, Empty, Loaded, PageHeader, Tag, useTitle } from "../components/ui";

const groups: { title: string; has: (plan: PlanSummary) => boolean }[] = [
  { title: "Late", has: (plan) => plan.active && plan.daysLeft !== null && plan.daysLeft < 0 },
  { title: "Next 7 days", has: (plan) => plan.active && plan.daysLeft !== null && plan.daysLeft >= 0 && plan.daysLeft <= 7 },
  { title: "Next 30 days", has: (plan) => plan.active && plan.daysLeft !== null && plan.daysLeft > 7 && plan.daysLeft <= 30 },
  { title: "Later", has: (plan) => plan.active && plan.daysLeft !== null && plan.daysLeft > 30 },
  { title: "Waiting for meter readings", has: (plan) => plan.active && plan.daysLeft === null },
  { title: "Paused", has: (plan) => !plan.active },
];

export function PlansPage() {
  useTitle("Services");
  const manages = useManages();
  const [editing, setEditing] = useState<PlanSummary | "new" | null>(null);
  const plans = useQuery({ queryKey: ["plans"], queryFn: () => api.get<PlanSummary[]>("/plans") });
  return (
    <>
      <PageHeader title="Planned services" note="Torsi raises a work order by itself when a service comes close to its due date.">
        {manages && <Button onClick={() => setEditing("new")}>Plan a service</Button>}
      </PageHeader>
      <Loaded query={plans}>
        {(all) =>
          all.length === 0 ? (
            <Empty>No services are planned yet.</Empty>
          ) : (
            groups
              .map((group) => ({ ...group, plans: all.filter(group.has) }))
              .filter((group) => group.plans.length > 0)
              .map((group) => (
                <section key={group.title} aria-label={group.title} className="area">
                  <h2>
                    {group.title} <span className="muted">{group.plans.length}</span>
                  </h2>
                  <ul className="plans">
                    {group.plans.map((plan) => (
                      <li key={plan.id}>
                        <Tag code={plan.assetCode} />
                        <div>
                          <p className="plan-title">{plan.title}</p>
                          <p className="muted">
                            {plan.assetName},{" "}
                            {plan.trigger === "meter"
                              ? `every ${number(plan.intervalHours!)} running hours`
                              : `every ${plural(plan.intervalDays!, "day")}`}
                            , about {minutes(plan.estMinutes)}
                          </p>
                        </div>
                        <div className="plan-due">
                          {plan.nextDueOn ? (
                            <span className={plan.daysLeft! < 0 ? "late" : undefined}>
                              {plan.trigger === "meter" && "about "}
                              {day(plan.nextDueOn)} <span className="muted">({dueIn(plan.daysLeft!)})</span>
                            </span>
                          ) : (
                            plan.nextDueHours !== null && <span>at {number(plan.nextDueHours)} h</span>
                          )}
                        </div>
                        <div className="plan-links">
                          {plan.openWorkOrderId && <Link to={`/work-orders/${plan.openWorkOrderId}`}>Open job</Link>}
                          {manages && (
                            <Button kind="text" onClick={() => setEditing(plan)} aria-label={`Edit ${plan.title} for ${plan.assetCode}`}>
                              Edit
                            </Button>
                          )}
                        </div>
                      </li>
                    ))}
                  </ul>
                </section>
              ))
          )
        }
      </Loaded>
      {editing === "new" && <PlanForm onClose={() => setEditing(null)} />}
      {editing !== null && editing !== "new" && <PlanForm plan={editing} onClose={() => setEditing(null)} />}
    </>
  );
}
