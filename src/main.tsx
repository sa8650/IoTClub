import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { RouterProvider } from "react-router";
import { AskProvider, Toaster } from "./components/ui";
import { SessionProvider } from "./lib/session";
import { router } from "./routes";
import "./styles.css";

createRoot(document.getElementById("root")!).render(
  <StrictMode><SessionProvider><Toaster><AskProvider><RouterProvider router={router} /></AskProvider></Toaster></SessionProvider></StrictMode>,
);

if (import.meta.env.PROD && "serviceWorker" in navigator) addEventListener("load", () => { navigator.serviceWorker.register("/sw.js").catch(() => undefined); });
