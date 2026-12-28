import { useQuery } from "@tanstack/react-query";
import type { ReactNode } from "react";
import { Link } from "react-router";
import type { PlantOverview, WorkOrderSummary } from "@torsi/shared";
import { api } from "../lib/api";
import { day, dueIn, fullDay, hours, number, percent, plural } from "../lib/format";
import { useManages } from "../lib/session";
import { PlantStrips } from "../components/PlantStrips";
import { Empty, Loaded, PageHeader, Tag, useTitle, WorkOrderList } from "../components/ui";

export function PlantPage() {
  useTitle("Plant");
  const overview = useQuery({ queryKey: ["overview"], queryFn: () => api.get<PlantOverview>("/overview"), refetchInterval: 60_000 });
  return <Loaded query={overview}>{(data) => <Overview data={data} />}</Loaded>;
}

/** A technician comes here to find the next job, so their own work is on top. */
function MyWork() {
  const list = (assignee: "me" | "none") => ({
    queryKey: ["work-orders", `home-${assignee}`],
    queryFn: () => api.get<{ items: WorkOrderSummary[]; total: number }>(`/work-orders?assignee=${assignee}&limit=5`),
  });
  const mine = useQuery(list("me"));
  const free = useQuery(list("none"));
  return (
    <div className="my-work">
      <section aria-labelledby="mine-title">
        <div className="section-head">
          <h2 id="mine-title">Your jobs</h2>
          {mine.data && mine.data.total > 5 && <Link to="/work-orders?assignee=me">All {mine.data.total}</Link>}
        </div>
        <Loaded query={mine}>{({ items }) => (items.length === 0 ? <Empty>You have no open jobs.</Empty> : <WorkOrderList items={items} />)}</Loaded>
      </section>
      <section aria-labelledby="free-title">
        <div className="section-head">
          <h2 id="free-title">Jobs you can take</h2>
          {free.data && free.data.total > 5 && <Link to="/work-orders?assignee=none">All {free.data.total}</Link>}
        </div>
        <Loaded query={free}>{({ items }) => (items.length === 0 ? <Empty>Every job has someone.</Empty> : <WorkOrderList items={items} />)}</Loaded>
      </section>
    </div>
  );
}

function Headline({ counts }: { counts: PlantOverview["counts"] }) {
  const stopped = counts.down === 0 ? "Every machine is able to run" : `${plural(counts.down, "machine is", "machines are")} stopped`;
  const late = counts.overdue === 0 ? "nothing is late" : `${plural(counts.overdue, "job is", "jobs are")} late`;
  return (
    <>
      {stopped}, {late}
    </>
  );
}

const Figure = ({ value, label, note }: { value: string; label: string; note: ReactNode }) => (
  <div className="figure">
    <dt>{label}</dt>
    <dd>
      <strong>{value}</strong>
      <span>{note}</span>
    </dd>
  </div>
);

function Overview({ data }: { data: PlantOverview }) {
  const { counts, fleet, compliance } = data;
  const manages = useManages();
  if (counts.assets === 0) {
    return (
      <>
        <PageHeader title="Your plant is empty" />
        <p>
          {manages ? (
            <>
              Start by <Link to="/assets">adding your first machine</Link>. Its services, repairs and running time will show up here.
            </>
          ) : (
            "Your planner has not added any machines yet."
          )}
        </p>
      </>
    );
  }
  return (
    <>
      <PageHeader title={<Headline counts={counts} />} note={`${fullDay(data.today)}, ${plural(counts.assets, "machine")} in use`} />
      {!manages && <MyWork />}

      <section aria-labelledby="strips-title" className="panel">
        <h2 id="strips-title">The last {data.windowDays} days</h2>
        <PlantStrips overview={data} />
      </section>

      <dl className="figures">
        <Figure
          label="Services done on time"
          value={compliance.rate === null ? "–" : percent(compliance.rate, 0)}
          note={compliance.due === 0 ? "None were due" : `${compliance.onTime} of ${compliance.due} due`}
        />
        <Figure label="Time to repair" value={hours(fleet.mttrHours)} note="average, from stop to running" />
        <Figure
          label="Time between failures"
          value={hours(fleet.mtbfHours)}
          note={fleet.failures === 0 ? "no failures" : `per machine, ${plural(fleet.failures, "failure")}`}
        />
        <Figure label="Downtime" value={hours(fleet.downtimeHours)} note="all machines together" />
      </dl>

      <div className={manages ? "split" : "halves"}>
        {manages && (
          <section aria-labelledby="attention-title">
            <div className="section-head">
              <h2 id="attention-title">Needs attention first</h2>
              <Link to="/work-orders">{counts.active === 1 ? "The open job" : `All ${number(counts.active)} open jobs`}</Link>
            </div>
            {data.attention.length === 0 ? (
              <Empty>No open work. A good moment to look ahead at the services.</Empty>
            ) : (
              <WorkOrderList items={data.attention} />
            )}
            {(counts.unassigned > 0 || counts.awaitingVerification > 0) && (
              <p className="nudge">
                {counts.unassigned > 0 && (
                  <Link to="/work-orders?assignee=none">{plural(counts.unassigned, "job has", "jobs have")} nobody assigned</Link>
                )}
                {counts.awaitingVerification > 0 && (
                  <Link to="/work-orders?view=completed">{plural(counts.awaitingVerification, "finished job")} to check</Link>
                )}
              </p>
            )}
          </section>
        )}

        <div className={manages ? "stack" : "contents"}>
          <section aria-labelledby="upcoming-title">
            <div className="section-head">
              <h2 id="upcoming-title">Services in the next two weeks</h2>
              <Link to="/plans">All services</Link>
            </div>
            {data.upcoming.length === 0 ? (
              <Empty>None are due.</Empty>
            ) : (
              <ul className="lines">
                {data.upcoming.map((plan) => (
                  <li key={plan.id}>
                    <Tag code={plan.assetCode} />
                    <span>{plan.openWorkOrderId ? <Link to={`/work-orders/${plan.openWorkOrderId}`}>{plan.title}</Link> : plan.title}</span>
                    <span className={plan.daysLeft! < 0 ? "late" : "muted"} title={day(plan.nextDueOn)}>
                      {dueIn(plan.daysLeft!)}
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </section>
          <section aria-labelledby="low-title">
            <div className="section-head">
              <h2 id="low-title">Parts to order</h2>
              <Link to="/parts">Store</Link>
            </div>
            {data.lowParts.length === 0 ? (
              <Empty>Every part is above its minimum.</Empty>
            ) : (
              <ul className="lines">
                {data.lowParts.map((part) => (
                  <li key={part.id}>
                    <span>{part.name}</span>
                    <span className={part.stock === 0 ? "late" : "muted"}>
                      {number(part.stock)} {part.unit} left, minimum {number(part.minStock)}
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </section>
        </div>
      </div>
    </>
  );
}
