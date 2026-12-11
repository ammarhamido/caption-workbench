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

  function renderPage() {
    if (!ready) {
      return <div className="py-12 text-center text-sm text-muted-foreground">Loading…</div>;
    }
    if (route === "/") return <HomePage onNavigate={navigate} />;
    if (route === "/fetch") return <FetchPage onNavigate={navigate} onOpenInSync={openInSync} />;
    if (route === "/preset") return <PresetPage onNavigate={navigate} />;
    if (route === "/sync") {
      return (
        <SyncPage
          onNavigate={navigate}
          handoff={syncHandoff}
          onConsumeHandoff={() => setSyncHandoff(null)}
        />
      );
    }
    if (route === "/convert") return <ConvertPage onNavigate={navigate} />;
    if (route === "/clean") return <CleanPage onNavigate={navigate} />;
    if (route === "/merge") return <MergePage onNavigate={navigate} />;
    if (route === "/encoding") return <EncodingPage onNavigate={navigate} />;
    if (route === "/jobs") return <JobsPage onNavigate={navigate} />;
    if (route === "/settings") return <SettingsPage onNavigate={navigate} />;
    if (route.startsWith("/jobs/")) {
      return <JobDetailPage jobId={route.slice("/jobs/".length)} onNavigate={navigate} />;
    }
    return <HomePage onNavigate={navigate} />;
  }

  return (
    <>
      <DesktopShell route={route} onNavigate={navigate}>
        {renderPage()}
      </DesktopShell>
      <Toaster position="bottom-right" />
    </>
  );
}
