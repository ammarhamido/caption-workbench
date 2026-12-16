import { useEffect, useState } from "react";
import { Toaster } from "sonner";
import { DesktopShell, type DesktopRoute } from "./components/DesktopShell";
import { FetchPage, type SyncHandoff } from "./pages/FetchPage";
import { HomePage } from "./pages/HomePage";
import { JobDetailPage, JobsPage } from "./pages/JobsPages";
import { PresetPage } from "./pages/PresetPage";
import { SettingsPage } from "./pages/SettingsPage";
import { SyncPage } from "./pages/SyncPage";
import { CleanPage, ConvertPage, EncodingPage, MergePage } from "./pages/ToolPages";
import { initDesktopStore } from "./storage";

function readHashRoute(): DesktopRoute {
  const raw = window.location.hash.replace(/^#/, "");
  if (!raw || raw === "/") return "/";
  if (
    raw === "/fetch" ||
    raw === "/preset" ||
    raw === "/sync" ||
    raw === "/convert" ||
    raw === "/clean" ||
    raw === "/merge" ||
    raw === "/encoding" ||
    raw === "/jobs" ||
    raw === "/settings" ||
    raw.startsWith("/jobs/")
  ) {
    return raw as DesktopRoute;
  }
  return "/";
}

export function App() {
  const [ready, setReady] = useState(false);
  const [route, setRoute] = useState<DesktopRoute>(() => readHashRoute());
  const [syncHandoff, setSyncHandoff] = useState<SyncHandoff | null>(null);

  useEffect(() => {
    void initDesktopStore().then(() => setReady(true));
    const onHash = () => setRoute(readHashRoute());
    window.addEventListener("hashchange", onHash);
    return () => window.removeEventListener("hashchange", onHash);
  }, []);

  function navigate(to: DesktopRoute) {
    window.location.hash = to === "/" ? "" : to;
    setRoute(to);
  }

  function openInSync(handoff: SyncHandoff) {
    setSyncHandoff(handoff);
    navigate("/sync");
  }

  function renderBody() {
    if (!ready) {
      return <div className="py-12 text-center text-sm text-muted-foreground">Loading…</div>;
    }

    return (
      <div className="w-full">
        {/* Keep primary working views mounted so switching tabs never drops open files, search results, or active jobs. */}
        <div hidden={route !== "/fetch"} className={route === "/fetch" ? undefined : "hidden"}>
          <FetchPage onNavigate={navigate} onOpenInSync={openInSync} />
        </div>
        <div hidden={route !== "/preset"} className={route === "/preset" ? undefined : "hidden"}>
          <PresetPage onNavigate={navigate} />
        </div>
        <div hidden={route !== "/sync"} className={route === "/sync" ? undefined : "hidden"}>
          <SyncPage
            onNavigate={navigate}
            isActive={route === "/sync"}
            handoff={syncHandoff}
            onConsumeHandoff={() => setSyncHandoff(null)}
          />
        </div>
        <div hidden={route !== "/convert"} className={route === "/convert" ? undefined : "hidden"}>
          <ConvertPage onNavigate={navigate} />
        </div>
        <div hidden={route !== "/clean"} className={route === "/clean" ? undefined : "hidden"}>
          <CleanPage onNavigate={navigate} />
        </div>
        <div hidden={route !== "/merge"} className={route === "/merge" ? undefined : "hidden"}>
          <MergePage onNavigate={navigate} />
        </div>
        <div hidden={route !== "/encoding"} className={route === "/encoding" ? undefined : "hidden"}>
          <EncodingPage onNavigate={navigate} />
        </div>

        {route === "/" ? <HomePage onNavigate={navigate} /> : null}
        {route === "/jobs" ? <JobsPage onNavigate={navigate} /> : null}
        {route === "/settings" ? <SettingsPage onNavigate={navigate} /> : null}
        {route.startsWith("/jobs/") ? (
          <JobDetailPage jobId={route.slice("/jobs/".length)} onNavigate={navigate} />
        ) : null}
      </div>
    );
  }

  return (
    <>
      <DesktopShell route={route} onNavigate={navigate}>
        {renderBody()}
      </DesktopShell>
      <Toaster position="bottom-right" />
    </>
  );
}
