import { createBrowserRouter } from "react-router";
import { Shell } from "./components/Shell";
import { CrashPage } from "./pages/CrashPage";
import { AssetPage } from "./pages/AssetPage";
import { AssetsPage } from "./pages/AssetsPage";
import { LabelsPage } from "./pages/LabelsPage";
import { NotFoundPage } from "./pages/NotFoundPage";
import { PartsPage } from "./pages/PartsPage";
import { PlansPage } from "./pages/PlansPage";
import { PlantPage } from "./pages/PlantPage";
import { ReportPage } from "./pages/ReportPage";
import { TeamPage } from "./pages/TeamPage";
import { WorkOrderPage } from "./pages/WorkOrderPage";
import { WorkOrdersPage } from "./pages/WorkOrdersPage";

export const router = createBrowserRouter([
  {
    element: <Shell />,
    errorElement: <CrashPage />,
    children: [
      { path: "/", element: <PlantPage /> },
      { path: "/work-orders", element: <WorkOrdersPage /> },
      { path: "/work-orders/:id", element: <WorkOrderPage /> },
      { path: "/assets", element: <AssetsPage /> },
      { path: "/assets/labels", element: <LabelsPage /> },
      { path: "/assets/:code", element: <AssetPage /> },
      { path: "/plans", element: <PlansPage /> },
      { path: "/parts", element: <PartsPage /> },
      { path: "/reliability", element: <ReportPage /> },
      { path: "/team", element: <TeamPage /> },
      { path: "*", element: <NotFoundPage /> },
    ],
  },
]);
