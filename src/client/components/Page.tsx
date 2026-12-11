import { useEffect, type ReactNode } from "react";
import { AppNav } from "@/client/components/AppNav";
import { AppShell } from "@/client/components/AppShell";

/** Every page: the shell with the app's navigation. */
export function Page({ children }: { children: ReactNode }) {
  // Marks the document once it is interactive.
  useEffect(() => {
    document.documentElement.dataset.ready = "true";
  }, []);
  return <AppShell nav={<AppNav />}>{children}</AppShell>;
}
