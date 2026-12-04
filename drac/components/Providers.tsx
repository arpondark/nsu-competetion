"use client";

import React, { createContext, useContext, useState, useSyncExternalStore } from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { ThemeProvider } from "@mui/material/styles";
import { theme } from "@/lib/theme";
import type { OperatorRole } from "@/lib/types";

const ROLE_STORAGE_KEY = "drac_operator_role";
const ROLE_EVENT = "drac:operator-role";
const defaultRole: OperatorRole = "coordinator";
let inMemoryRole: OperatorRole = defaultRole;

function readRole(): OperatorRole {
  try {
    const value = window.localStorage.getItem(ROLE_STORAGE_KEY);
    if (value === "coordinator" || value === "crew_lead" || value === "nrw_analyst") return value;
  } catch {
    // Use the current in-memory role when storage is restricted.
  }
  return inMemoryRole;
}

function subscribeRole(onChange: () => void) {
  window.addEventListener(ROLE_EVENT, onChange);
  window.addEventListener("storage", onChange);
  return () => {
    window.removeEventListener(ROLE_EVENT, onChange);
    window.removeEventListener("storage", onChange);
  };
}

function setRole(next: OperatorRole) {
  inMemoryRole = next;
  try {
    window.localStorage.setItem(ROLE_STORAGE_KEY, next);
  } catch {
    // The same-tab selection still works in memory.
  }
  window.dispatchEvent(new Event(ROLE_EVENT));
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

  const role = useSyncExternalStore(subscribeRole, readRole, () => defaultRole);

  return (
    <QueryClientProvider client={queryClient}>
      <RoleContext.Provider value={{ role, setRole }}>
        <ThemeProvider theme={theme}>{children}</ThemeProvider>
      </RoleContext.Provider>
    </QueryClientProvider>
  );
}
