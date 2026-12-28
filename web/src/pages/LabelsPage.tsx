import { useQuery } from "@tanstack/react-query";
import type { AssetSummary } from "@torsi/shared";
import { api } from "../lib/api";
import { Button, Empty, Loaded, PageHeader, useTitle } from "../components/ui";

export function LabelsPage() {
  useTitle("QR labels");
  const assets = useQuery({ queryKey: ["assets"], queryFn: () => api.get<AssetSummary[]>("/assets") });
  return (
    <>
      <PageHeader title="QR labels" note="Print these, cut them out and stick them on the machines. Scanning one opens the machine's page.">
        <Button onClick={() => window.print()}>Print</Button>
      </PageHeader>
      <Loaded query={assets}>
        {(list) => {
          const inUse = list.filter((asset) => asset.status !== "retired");
          if (inUse.length === 0) return <Empty>There are no machines to label yet.</Empty>;
          return (
            <ul className="labels">
              {inUse.map((asset) => (
                <li key={asset.id}>
                  <img src={`/api/assets/${asset.code}/qr.svg`} alt="" width="96" height="96" />
                  <p>
                    <strong>{asset.code}</strong>
                    {asset.name}
                    <span>{asset.area}</span>
                  </p>
                </li>
              ))}
            </ul>
          );
        }}
      </Loaded>
    </>
  );
}
