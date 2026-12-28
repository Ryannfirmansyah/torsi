import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import { useSearchParams } from "react-router";
import type { ReliabilityReport, ReliabilityRow } from "@torsi/shared";
import { api } from "../lib/api";
import { fullDay, hours, labels, minutes, money, number, percent, plantToday, plural } from "../lib/format";
import { Empty, Loaded, PageHeader, Tag, useTitle } from "../components/ui";

type Key = "failures" | "downtimeHours" | "availability" | "mtbfHours" | "mttrHours" | "laborMinutes" | "partsCost";
const columns: { key: Key; label: string; title: string; show: (row: ReliabilityRow) => string }[] = [
  { key: "failures", label: "Failures", title: "How often the machine stopped", show: (row) => number(row.failures) },
  { key: "downtimeHours", label: "Downtime", title: "Hours stopped inside this period", show: (row) => hours(row.downtimeHours) },
  {
    key: "availability",
    label: "Able to run",
    title: "Availability: share of the period the machine was not stopped",
    show: (row) => percent(row.availability, 2),
  },
  { key: "mtbfHours", label: "MTBF", title: "Mean time between failures", show: (row) => hours(row.mtbfHours) },
  { key: "mttrHours", label: "MTTR", title: "Mean time to repair", show: (row) => hours(row.mttrHours) },
  { key: "laborMinutes", label: "Labor", title: "Working time on completed jobs", show: (row) => minutes(row.laborMinutes) },
  { key: "partsCost", label: "Parts", title: "Cost of parts used", show: (row) => money(row.partsCost) },
];

const shift = (day: string, days: number) => new Date(Date.parse(`${day}T00:00:00Z`) + days * 86_400_000).toISOString().slice(0, 10);

const isDay = (value: string | null): value is string =>
  value !== null && /^(19[5-9]\d|20\d\d)-\d{2}-\d{2}$/.test(value) && !Number.isNaN(Date.parse(`${value}T00:00:00Z`));

/**
 * A date box that waits until a date is complete. While someone types "2026", the browser reports the
 * years 2, 20 and 202 on the way, and using those would pull the date away under their fingers.
 */
function DateBox({
  label,
  value,
  min,
  max,
  onChange,
}: {
  label: string;
  value: string;
  min?: string;
  max?: string;
  onChange: (value: string) => void;
}) {
  const [draft, setDraft] = useState(value);
  useEffect(() => setDraft(value), [value]);
  const commit = () => {
    if (draft === value) return;
    if (isDay(draft) && (!min || draft >= min) && (!max || draft <= max)) onChange(draft);
    else setDraft(value);
  };
  return (
    <label className="inline">
      {label}{" "}
      <input
        type="date"
        value={draft}
        min={min}
        max={max}
        onChange={(event) => setDraft(event.target.value)}
        onBlur={commit}
        onKeyDown={(event) => event.key === "Enter" && commit()}
      />
    </label>
  );
}

export function ReportPage() {
  useTitle("Reliability");
  const [params, setParams] = useSearchParams();
  const today = plantToday();
  // The address can be typed or shared, so what it says is checked first.
  const asked = { from: params.get("from"), to: params.get("to") };
  const to = isDay(asked.to) && asked.to <= today ? asked.to : today;
  const from = isDay(asked.from) && asked.from <= to ? asked.from : shift(to, -89);
  const [sort, setSort] = useState<{ key: Key; down: boolean }>({ key: "downtimeHours", down: true });
  const report = useQuery({
    queryKey: ["reliability", from, to],
    queryFn: () => api.get<ReliabilityReport>(`/reports/reliability?from=${from}&to=${to}`),
    placeholderData: keepPreviousData,
  });
  const setPeriod = (changes: { from?: string; to?: string }) => setParams({ from, to, ...changes }, { replace: true });
  const ranges = [30, 90, 365] as const;

  return (
    <>
      <PageHeader title="Reliability" note={`${fullDay(from)} to ${fullDay(to)}`}>
        <a className="button button-plain" href={`/api/reports/reliability.csv?from=${from}&to=${to}`}>
          Download CSV
        </a>
      </PageHeader>
      <div className="filters">
        <div className="tabs" role="group" aria-label="Period">
          {ranges.map((days) => (
            <button
              key={days}
              type="button"
              aria-pressed={to === today && from === shift(today, 1 - days)}
              onClick={() => setPeriod({ from: shift(today, 1 - days), to: today })}
            >
              {days === 365 ? "12 months" : `${days} days`}
            </button>
          ))}
        </div>
        <DateBox label="From" value={from} max={to} onChange={(value) => setPeriod({ from: value })} />
        <DateBox label="To" value={to} min={from} max={today} onChange={(value) => setPeriod({ to: value })} />
      </div>
      {report.error && report.data ? <p className="error">{report.error.message}.</p> : null}
      <Loaded query={report}>
        {(data) => {
          const rows = [...data.rows].sort((a, b) => {
            const x = a[sort.key];
            const y = b[sort.key];
            // Machines without a value stay at the end, whichever way the list is sorted.
            if (x === null || y === null) return x === y ? a.code.localeCompare(b.code) : x === null ? 1 : -1;
            return (sort.down ? y - x : x - y) || a.code.localeCompare(b.code);
          });
          const longest = Math.max(...data.causes.map((cause) => cause.downtimeHours), 0);
          return (
            <>
              <dl className="figures">
                <div className="figure">
                  <dt>Able to run</dt>
                  <dd>
                    <strong>{data.rows.length === 0 ? "–" : percent(data.fleet.availability, 2)}</strong>
                    <span>all machines together</span>
                  </dd>
                </div>
                <div className="figure">
                  <dt>Failures</dt>
                  <dd>
                    <strong>{number(data.fleet.failures)}</strong>
                    <span>{hours(data.fleet.downtimeHours)} of downtime</span>
                  </dd>
                </div>
                <div className="figure">
                  <dt>Time to repair</dt>
                  <dd>
                    <strong>{hours(data.fleet.mttrHours)}</strong>
                    <span>average</span>
                  </dd>
                </div>
                <div className="figure">
                  <dt>Services on time</dt>
                  <dd>
                    <strong>{data.compliance.rate === null ? "–" : percent(data.compliance.rate, 0)}</strong>
                    <span>
                      {data.compliance.onTime} of {data.compliance.due} due
                    </span>
                  </dd>
                </div>
              </dl>

              <section aria-labelledby="causes-title">
                <h2 id="causes-title">What stopped the machines</h2>
                {data.causes.length === 0 ? (
                  <Empty>Nothing stopped in this period.</Empty>
                ) : (
                  <ul className="causes">
                    {data.causes.map((cause) => (
                      <li key={cause.cause}>
                        <span>{labels.cause[cause.cause]}</span>
                        <span className="bar" aria-hidden="true">
                          <i style={{ width: `${(cause.downtimeHours / longest) * 100}%` }} />
                        </span>
                        <span>
                          {hours(cause.downtimeHours)} <span className="muted">in {plural(cause.failures, "failure")}</span>
                        </span>
                      </li>
                    ))}
                  </ul>
                )}
              </section>

              <section aria-labelledby="machines-title">
                <h2 id="machines-title">Machine by machine</h2>
                <div className="table-wrap">
                  <table className="reliability cards">
                    <thead>
                      <tr>
                        <th scope="col">Machine</th>
                        {columns.map((column) => (
                          <th
                            key={column.key}
                            scope="col"
                            className="end"
                            aria-sort={sort.key === column.key ? (sort.down ? "descending" : "ascending") : undefined}
                          >
                            <button
                              type="button"
                              title={column.title}
                              onClick={() => setSort({ key: column.key, down: sort.key === column.key ? !sort.down : true })}
                            >
                              {column.label}
                            </button>
                          </th>
                        ))}
                      </tr>
                    </thead>
                    <tbody>
                      {rows.map((row) => (
                        <tr key={row.assetId}>
                          <th scope="row">
                            <Tag code={row.code} /> <span className="row-name">{row.name}</span>
                          </th>
                          {columns.map((column) => (
                            <td key={column.key} className="end" data-label={column.label}>
                              {column.show(row)}
                            </td>
                          ))}
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
                <p className="muted">
                  MTBF is the mean time between failures and MTTR the mean time to repair. Both count clock hours, not running hours.
                </p>
              </section>
            </>
          );
        }}
      </Loaded>
    </>
  );
}
