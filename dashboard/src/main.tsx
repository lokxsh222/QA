import { createRoot } from "react-dom/client";
import { ThemeProvider } from "next-themes";
import { QueryClientProvider } from "@tanstack/react-query";
import { installAppBasePatches } from "./core-ui/utils/appBase";
import { queryClient } from "./core-api/api/queryClient";
import { Toaster } from "./core-ui/components/atoms/ui/toaster";
import App from "./App";
import "./index.css";

installAppBasePatches();

createRoot(document.getElementById("root")!).render(
  <ThemeProvider attribute="class" defaultTheme="dark" enableSystem={false} storageKey="ba-qa-agent-ui-theme">
    <QueryClientProvider client={queryClient}>
      <App />
      <Toaster />
    </QueryClientProvider>
  </ThemeProvider>
);
