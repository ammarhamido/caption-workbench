import { createRouter, Link } from "@tanstack/react-router";
import { PageHeader } from "@/client/components/PageHeader";
import { Page } from "@/client/components/Page";
import { routeTree } from "./routeTree.gen";

function NotFound() {
  return (
    <Page>
      <PageHeader
        title="Page not found"
        description={
          <Link to="/" className="underline underline-offset-4">
            Back to the tools
          </Link>
        }
      />
    </Page>
  );
}

export function getRouter() {
  return createRouter({
    routeTree,
    scrollRestoration: true,
    defaultNotFoundComponent: NotFound,
  });
}
