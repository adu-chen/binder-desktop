import React, { Suspense } from "react";
import ReactDOM from "react-dom/client";
import "katex/dist/katex.min.css";
import "./styles.css";

const isOffscreenMode =
  typeof window !== "undefined" &&
  new URLSearchParams(window.location.search).get("mode") === "offscreen";

const MainApp = React.lazy(() =>
  import("./shell/App").then((m) => ({ default: m.App })),
);
const OffscreenRendererApp = React.lazy(() =>
  import("./offscreen/OffscreenRendererApp").then((m) => ({
    default: m.OffscreenRendererApp,
  })),
);

ReactDOM.createRoot(document.getElementById("root") as HTMLElement).render(
  <React.StrictMode>
    <Suspense fallback={null}>
      {isOffscreenMode ? <OffscreenRendererApp /> : <MainApp />}
    </Suspense>
  </React.StrictMode>,
);
