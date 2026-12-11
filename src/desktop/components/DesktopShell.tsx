import { Monitor, Moon, Sun } from "lucide-react";
import { useEffect, useState, type ReactNode } from "react";
import { SegmentedToggle } from "@/client/components/SegmentedToggle";

export type DesktopRoute =
  | "/"
  | "/fetch"
  | "/preset"
  | "/sync"
  | "/convert"
  | "/clean"
  | "/merge"
  | "/encoding"
  | "/jobs"
  | "/settings"
  | `/jobs/${string}`;

type ThemeMode = "system" | "light" | "dark";

const THEME_STORAGE_KEY = "theme-preference";

function applyTheme(mode: ThemeMode) {
  const dark =
    mode === "dark" ||
    (mode === "system" && window.matchMedia("(prefers-color-scheme: dark)").matches);
  document.documentElement.setAttribute("data-theme", dark ? "openseo-dark" : "openseo");
}

function DesktopThemeToggle() {
  const [mode, setMode] = useState<ThemeMode>(() => {
    try {
      const saved = localStorage.getItem(THEME_STORAGE_KEY);
      return saved === "light" || saved === "dark" ? saved : "system";
    } catch {
      return "system";
    }
  });

  useEffect(() => {
    applyTheme(mode);
    const mq = window.matchMedia("(prefers-color-scheme: dark)");
    const onChange = () => {
      if (mode === "system") applyTheme("system");
    };
    mq.addEventListener("change", onChange);
    return () => mq.removeEventListener("change", onChange);
  }, [mode]);

  function change(next: ThemeMode) {
    setMode(next);
    try {
      if (next === "system") localStorage.removeItem(THEME_STORAGE_KEY);
      else localStorage.setItem(THEME_STORAGE_KEY, next);
    } catch {
      // Ignore storage restrictions.
    }
    applyTheme(next);
  }

  return (
    <SegmentedToggle
      items={[
        { value: "system", label: "System", icon: <Monitor /> },
        { value: "light", label: "Light", icon: <Sun /> },
        { value: "dark", label: "Dark", icon: <Moon /> },
      ]}
      value={mode}
      onChange={change}
    />
  );
}

const NAV_ITEMS: { to: DesktopRoute; label: string }[] = [
  { to: "/", label: "Tools" },
  { to: "/fetch", label: "Fetch" },
  { to: "/preset", label: "Preset" },
  { to: "/sync", label: "Sync & 4K" },
  { to: "/jobs", label: "Jobs" },
  { to: "/settings", label: "Settings" },
];

export function DesktopShell({
  route,
  onNavigate,
  children,
}: {
  route: DesktopRoute;
  onNavigate: (to: DesktopRoute) => void;
  children: ReactNode;
}) {
  return (
    <div className="flex h-dvh flex-col bg-background text-foreground">
      <header className="shrink-0 border-b border-border bg-card/80 backdrop-blur">
        <div className="mx-auto flex h-13 w-full max-w-5xl items-center justify-between gap-4 px-4 md:px-10">
          <div className="flex min-w-0 items-center gap-5">
            <button
              type="button"
              onClick={() => onNavigate("/")}
              className="hidden shrink-0 items-center gap-2 text-sm font-semibold tracking-tight text-foreground sm:inline-flex"
            >
              <img src="/icon.svg" alt="" className="size-5 rounded" />
              <span>Caption Workbench</span>
            </button>
            <nav className="flex min-w-0 items-center gap-1 overflow-x-auto">
              {NAV_ITEMS.map((item) => {
                const active =
                  item.to === "/"
                    ? route === "/"
                    : route === item.to || (item.to === "/jobs" && route.startsWith("/jobs/"));
                return (
                  <button
                    key={item.to}
                    type="button"
                    onClick={() => onNavigate(item.to)}
                    className={
                      active
                        ? "shrink-0 rounded-md bg-muted px-2.5 py-1.5 text-sm font-medium text-foreground"
                        : "shrink-0 rounded-md px-2.5 py-1.5 text-sm text-muted-foreground transition-colors hover:bg-muted/50 hover:text-foreground"
                    }
                  >
                    {item.label}
                  </button>
                );
              })}
            </nav>
          </div>
          <DesktopThemeToggle />
        </div>
      </header>
      <div className="min-h-0 flex-1 overflow-y-auto">
        <main className="mx-auto w-full max-w-5xl space-y-8 px-4 pt-8 pb-24 md:px-10 md:pt-10">
          {children}
        </main>
      </div>
    </div>
  );
}

export function DesktopPage({ children }: { children: ReactNode }) {
  return <div className="space-y-8">{children}</div>;
}

export function DesktopBackLink({
  to,
  label,
  onNavigate,
}: {
  to: DesktopRoute;
  label: string;
  onNavigate: (to: DesktopRoute) => void;
}) {
  return (
    <button
      type="button"
      onClick={() => onNavigate(to)}
      className="inline-flex items-center gap-1 text-sm text-muted-foreground transition-colors hover:text-foreground"
    >
      ← {label}
    </button>
  );
}
