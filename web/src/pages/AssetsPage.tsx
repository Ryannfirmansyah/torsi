import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { Link, useNavigate } from "react-router";
import type { AssetSummary } from "@torsi/shared";
import { api } from "../lib/api";
import { day, daysFromToday, number, plural } from "../lib/format";
import { useManages } from "../lib/session";
import { AssetForm } from "../components/AssetForm";
import { AssetState, Button, Empty, Loaded, PageHeader, Tag, useTitle } from "../components/ui";

export function AssetsPage() {
  useTitle("Machines");
  const navigate = useNavigate();
  const manages = useManages();
  const [adding, setAdding] = useState(false);
  const [search, setSearch] = useState("");
  const [showRetired, setShowRetired] = useState(false);
  const assets = useQuery({ queryKey: ["assets"], queryFn: () => api.get<AssetSummary[]>("/assets") });

  return (
    <>
      <PageHeader title="Machines">
        <Link className="button button-plain" to="/assets/labels">
          Print QR labels
        </Link>
        {manages && <Button onClick={() => setAdding(true)}>Add a machine</Button>}
      </PageHeader>
      <Loaded query={assets}>
        {(all) => {
          const words = search.toLowerCase().split(/\s+/).filter(Boolean);
          const shown = all.filter(
            (asset) =>
              (showRetired || asset.status !== "retired") &&
              words.every((word) => `${asset.code} ${asset.name} ${asset.area} ${asset.category}`.toLowerCase().includes(word)),
          );
          const retired = all.filter((asset) => asset.status === "retired").length;
          return (
            <>
              <div className="filters">
                <input
                  type="search"
                  aria-label="Search machines"
                  placeholder="Search by code, name or area"
                  value={search}
                  onChange={(event) => setSearch(event.target.value)}
                />
                {retired > 0 && (
                  <label className="toggle">
                    <input type="checkbox" checked={showRetired} onChange={(event) => setShowRetired(event.target.checked)} />
                    <span>Show {plural(retired, "retired machine")}</span>
                  </label>
                )}
              </div>
              {shown.length === 0 ? (
                <Empty>{all.length === 0 ? "No machines yet." : `Nothing matches "${search}".`}</Empty>
              ) : (
                [...Map.groupBy(shown, (asset) => asset.area)]
                  .sort(([a], [b]) => a.localeCompare(b))
                  .map(([area, machines]) => (
                    <section key={area} aria-label={area} className="area">
                      <h2>{area}</h2>
                      <div className="table-wrap">
                        <table className="machines cards">
                          <thead>
                            <tr>
                              <th scope="col">Machine</th>
                              <th scope="col">Status</th>
                              <th scope="col">Critical</th>
                              <th scope="col" className="end">
                                Meter
                              </th>
                              <th scope="col" className="end">
                                Open jobs
                              </th>
                              <th scope="col">Next service</th>
                            </tr>
                          </thead>
                          <tbody>
                            {machines.map((asset) => (
                              <tr key={asset.id}>
                                <th scope="row">
                                  <Tag code={asset.code} /> <span className="row-name">{asset.name}</span>
                                </th>
                                <td>
                                  <AssetState status={asset.status} />
                                </td>
                                <td data-label="Critical">{asset.criticality}</td>
                                <td className="end" data-label="Meter">
                                  {asset.meterHours === null ? "–" : `${number(asset.meterHours)} h`}
                                </td>
                                <td className="end" data-label="Open jobs">
                                  {asset.openWorkOrders || "–"}
                                </td>
                                <td data-label="Next service" className={asset.nextDueOn && daysFromToday(asset.nextDueOn) < 0 ? "late" : undefined}>
                                  {day(asset.nextDueOn)}
                                </td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    </section>
                  ))
              )}
            </>
          );
        }}
      </Loaded>
      {adding && <AssetForm onClose={() => setAdding(false)} onSaved={(code) => void navigate(`/assets/${code}`)} />}
    </>
  );
}
