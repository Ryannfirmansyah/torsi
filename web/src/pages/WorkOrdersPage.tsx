import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import { useSearchParams } from "react-router";
import type { WorkOrderSummary } from "@torsi/shared";
import { api } from "../lib/api";
import { plural } from "../lib/format";
import { Button, Empty, Loaded, PageHeader, useTitle, WorkOrderList } from "../components/ui";

const PAGE = 25;
const views = [
  ["active", "Open"],
  ["completed", "To be checked"],
  ["verified", "Closed"],
  ["cancelled", "Cancelled"],
] as const;

export function WorkOrdersPage() {
  useTitle("Work orders");
  // Filters live in the address, so a list can be bookmarked or sent to a colleague.
  const [params, setParams] = useSearchParams();
  const view = params.get("view") ?? "active";
  const search = params.get("search") ?? "";
  const page = Math.max(1, Number(params.get("page")) || 1);
  const [text, setText] = useState(search);

  const update = (changes: Record<string, string | null>) =>
    setParams(
      (current) => {
        const next = new URLSearchParams(current);
        next.delete("page");
        for (const [key, value] of Object.entries(changes)) value ? next.set(key, value) : next.delete(key);
        return next;
      },
      { replace: true },
    );

  useEffect(() => {
    if (text.trim() === search) return;
    const timer = setTimeout(() => update({ search: text.trim() || null }), 250);
    return () => clearTimeout(timer);
  });

  const query = new URLSearchParams(params);
  query.delete("page");
  query.set("limit", String(PAGE));
  query.set("offset", String((page - 1) * PAGE));
  const orders = useQuery({
    queryKey: ["work-orders", query.toString()],
    queryFn: () => api.get<{ items: WorkOrderSummary[]; total: number }>(`/work-orders?${query}`),
    placeholderData: keepPreviousData,
  });

  const toggle = (key: string, value: string, label: string) => (
    <label className="toggle">
      <input type="checkbox" checked={params.get(key) === value} onChange={(event) => update({ [key]: event.target.checked ? value : null })} />
      <span>{label}</span>
    </label>
  );

  return (
    <>
      <PageHeader title="Work orders" />
      <div className="filters">
        <div className="tabs" role="group" aria-label="Status">
          {views.map(([value, label]) => (
            <button
              key={value}
              type="button"
              aria-pressed={view === value}
              onClick={() => update({ view: value === "active" ? null : value, overdue: null })}
            >
              {label}
            </button>
          ))}
        </div>
        <input
          type="search"
          aria-label="Search work orders"
          placeholder="Search by machine, words or number"
          value={text}
          onChange={(event) => setText(event.target.value)}
        />
        <div className="toggles">
          {toggle("assignee", "me", "Mine")}
          {view === "active" && toggle("assignee", "none", "Nobody assigned")}
          {view === "active" && toggle("overdue", "true", "Late")}
        </div>
      </div>
      <Loaded query={orders}>
        {({ items, total }) =>
          total === 0 ? (
            <Empty>{search ? `Nothing matches "${search}".` : "There are no work orders here."}</Empty>
          ) : (
            <>
              <p className="muted count" role="status">
                {plural(total, "work order")}
              </p>
              <WorkOrderList items={items} />
              {total > PAGE && (
                <nav className="pager" aria-label="Pages">
                  <Button
                    kind="plain"
                    disabled={page === 1}
                    onClick={() => setParams((current) => ({ ...Object.fromEntries(current), page: String(page - 1) }))}
                  >
                    Previous
                  </Button>
                  <span>
                    Page {page} of {Math.ceil(total / PAGE)}
                  </span>
                  <Button
                    kind="plain"
                    disabled={page * PAGE >= total}
                    onClick={() => setParams((current) => ({ ...Object.fromEntries(current), page: String(page + 1) }))}
                  >
                    Next
                  </Button>
                </nav>
              )}
            </>
          )
        }
      </Loaded>
    </>
  );
}
