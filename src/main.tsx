import React, { Suspense } from "react";
import ReactDOM from "react-dom/client";
import "katex/dist/katex.min.css";
import "./styles.css";

if (import.meta.env.VITE_E2E_HARNESS === "1") {
  void import("./services/e2eProbe").then((m) => m.installE2eHarnessProbe());
}

const windowMode =
  typeof window !== "undefined"
    ? new URLSearchParams(window.location.search).get("mode")
    : null;

const MainApp = React.lazy(() =>
  import("./shell/App").then((m) => ({ default: m.App })),
);
const OffscreenRendererApp = React.lazy(() =>
  import("./offscreen/OffscreenRendererApp").then((m) => ({
    default: m.OffscreenRendererApp,
  })),
);
const FloatingAgentApp = React.lazy(() =>
  import("./shell/FloatingAgentApp").then((m) => ({
    default: m.FloatingAgentApp,
  })),
);

function renderRoot() {
  if (windowMode === "offscreen") return <OffscreenRendererApp />;
  if (windowMode === "agent-float") return <FloatingAgentApp />;
  return <MainApp />;
}

ReactDOM.createRoot(document.getElementById("root") as HTMLElement).render(
  <React.StrictMode>
    <Suspense fallback={null}>{renderRoot()}</Suspense>
  </React.StrictMode>,
);
