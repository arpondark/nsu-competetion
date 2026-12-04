"use client";

import React, { createContext, useContext, useEffect, useState } from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { ThemeProvider } from "@mui/material/styles";
import { theme } from "@/lib/theme";
import type { OperatorRole } from "@/lib/types";

const ROLE_STORAGE_KEY = "drac_operator_role";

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

  const [role, setRoleState] = useState<OperatorRole>("coordinator");

  useEffect(() => {
    try {
      const saved = window.localStorage.getItem(ROLE_STORAGE_KEY);
      if (
        saved === "coordinator" ||
        saved === "crew_lead" ||
        saved === "nrw_analyst"
      ) {
        setRoleState(saved);
      }
    } catch {
      // localStorage unavailable; keep default
    }
  }, []);

  const setRole = (next: OperatorRole) => {
    setRoleState(next);
    try {
      window.localStorage.setItem(ROLE_STORAGE_KEY, next);
    } catch {
      // ignore storage errors
    }
  };

  return (
    <QueryClientProvider client={queryClient}>
      <RoleContext.Provider value={{ role, setRole }}>
        <ThemeProvider theme={theme}>{children}</ThemeProvider>
      </RoleContext.Provider>
    </QueryClientProvider>
  );
}
