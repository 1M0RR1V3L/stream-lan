import { RouterProvider, createRouter } from "@tanstack/react-router";
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";

import { followSystemTheme } from "./lib/theme";
import { routeTree } from "./routeTree.gen";

import "./styles.css";

followSystemTheme();

const router = createRouter({
  routeTree,
  defaultPreload: "intent",
  scrollRestoration: true,
});

declare module "@tanstack/react-router" {
  interface Register {
    router: typeof router;
  }
}

const container = document.querySelector("#root");

if (container === null) {
  throw new Error("index.html is missing #root");
}

// A hot reload re-runs this module; rendering into a filled #root would mount twice.
if (container.innerHTML === "") {
  createRoot(container).render(
    <StrictMode>
      <RouterProvider router={router} />
    </StrictMode>
  );
}
