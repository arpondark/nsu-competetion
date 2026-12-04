"use client";

import React, { createContext, useContext, useState, useSyncExternalStore } from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { ThemeProvider } from "@mui/material/styles";
import { theme } from "@/lib/theme";
import type { OperatorRole } from "@/lib/types";

const ROLE_STORAGE_KEY = "drac_operator_role";
const ROLE_CHANGED = "drac-role-changed";
let inMemoryRole: OperatorRole | undefined;

function readRole(): OperatorRole {
  if (inMemoryRole) return inMemoryRole;
  try {
    const saved = window.localStorage.getItem(ROLE_STORAGE_KEY);
    if (saved === "coordinator" || saved === "crew_lead" || saved === "nrw_analyst") return saved;
  } catch {
    // Keep the default if browser storage is blocked.
  }
  return "coordinator";
}

function subscribeRole(render: () => void) {
  window.addEventListener("storage", render);
  window.addEventListener(ROLE_CHANGED, render);
  return () => {
    window.removeEventListener("storage", render);
    window.removeEventListener(ROLE_CHANGED, render);
  };
}

function setRole(next: OperatorRole) {
  try {
    window.localStorage.setItem(ROLE_STORAGE_KEY, next);
    inMemoryRole = undefined;
  } catch {
    inMemoryRole = next;
  }
  window.dispatchEvent(new Event(ROLE_CHANGED));
}

interface RoleContextValue {
  role: OperatorRole;
  setRole: (role: OperatorRole) => void;
}

const RoleContext = createContext<RoleContextValue>({
  role: "coordinator",
  setRole: () => {},
});

export function useOperatorRole() {
  return useContext(RoleContext);
}

export function Providers({ children }: { children: React.ReactNode }) {
  const [queryClient] = useState(
    () =>
      new QueryClient({
        defaultOptions: {
          queries: {
            retry: 1,
            refetchOnWindowFocus: false,
          },
        },
      })
  );

  const role = useSyncExternalStore<OperatorRole>(subscribeRole, readRole, () => "coordinator");

  return (
    <QueryClientProvider client={queryClient}>
      <RoleContext.Provider value={{ role, setRole }}>
        <ThemeProvider theme={theme}>{children}</ThemeProvider>
      </RoleContext.Provider>
    </QueryClientProvider>
  );
}
