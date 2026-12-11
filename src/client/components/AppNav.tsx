import { Link, useRouterState } from "@tanstack/react-router";

const LINK =
  "text-sm text-muted-foreground transition-colors hover:text-foreground data-[status=active]:font-medium data-[status=active]:text-foreground";

/** The app's own pages, beside the way back to the Gateway. */
export function AppNav() {
  const isAdmin = useRouterState({
    select: (state) => {
      const root = state.matches[0]?.loaderData;
      return Boolean(root && "isAdmin" in root && root.isAdmin);
    },
  });
  return (
    <nav className="flex min-w-0 items-center gap-4">
      <Link to="/" className={LINK} activeOptions={{ exact: true }}>
        Tools
      </Link>
      <Link to="/preset" className={LINK}>
        Preset
      </Link>
      <Link to="/jobs" className={LINK}>
        Jobs
      </Link>
      {isAdmin ? (
        <Link to="/admin" className={LINK}>
          Admin
        </Link>
      ) : null}
    </nav>
  );
}
