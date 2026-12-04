"use client";

import { createTheme } from "@mui/material/styles";

const FONT = "var(--font-atkinson), var(--font-bengali), system-ui, sans-serif";
const LINE = "#d6ddd8";

export const theme = createTheme({
  palette: {
    mode: "light",
    primary: { main: "#1e6f86", contrastText: "#ffffff" },
    secondary: { main: "#4b5c65" },
    success: { main: "#2f6b40" },
    warning: { main: "#8f4f0f" },
    error: { main: "#9b2f2f" },
    text: { primary: "#1f2b31", secondary: "#4b5c65" },
    background: { default: "#eceeea", paper: "#ffffff" },
    divider: LINE,
  },
  shape: { borderRadius: 4 },
  typography: { fontFamily: FONT, fontSize: 14, button: { textTransform: "none", fontWeight: 700 } },
  components: {
    MuiButton: { defaultProps: { disableElevation: true, size: "small" } },
    MuiPaper: { defaultProps: { elevation: 0 } },
    MuiTextField: { defaultProps: { size: "small", fullWidth: true } },
    MuiTableCell: {
      styleOverrides: {
        root: { borderColor: LINE, padding: "8px 10px", verticalAlign: "top", fontSize: 14 },
        head: { fontWeight: 700, fontSize: 13, color: "#4b5c65", background: "#f4f6f3", whiteSpace: "nowrap" },
      },
    },
    MuiTab: { styleOverrides: { root: { minHeight: 40, fontSize: 14 } } },
    MuiTabs: { styleOverrides: { root: { minHeight: 40 } } },
    MuiTooltip: { styleOverrides: { tooltip: { fontSize: 12.5, background: "#1f2b31" } } },
    MuiDialogTitle: { styleOverrides: { root: { fontSize: 18, fontWeight: 700 } } },
  },
});
