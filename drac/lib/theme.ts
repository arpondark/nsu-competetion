"use client";

import { createTheme } from "@mui/material/styles";

const FONT = "var(--font-inter), var(--font-bengali), system-ui, sans-serif";
const LINE = "#E2E8F0";

export const theme = createTheme({
  palette: {
    mode: "light",
    primary: { main: "#08796F", contrastText: "#ffffff" },
    secondary: { main: "#536579" },
    success: { main: "#15803D" },
    warning: { main: "#B45309" },
    error: { main: "#DC2626" },
    text: { primary: "#172B3D", secondary: "#536579" },
    background: { default: "#F4F6F8", paper: "#ffffff" },
    divider: LINE,
  },
  shape: { borderRadius: 8 },
  typography: { fontFamily: FONT, fontSize: 14, button: { textTransform: "none", fontWeight: 700 } },
  components: {
    MuiButton: { defaultProps: { disableElevation: true, size: "small" } },
    MuiPaper: { defaultProps: { elevation: 0 } },
    MuiTextField: { defaultProps: { size: "small", fullWidth: true } },
    MuiTableCell: {
      styleOverrides: {
        root: { borderColor: LINE, padding: "8px 10px", verticalAlign: "top", fontSize: 14 },
        head: { fontWeight: 700, fontSize: 13, color: "#536579", background: "#F4F6F8", whiteSpace: "nowrap" },
      },
    },
    MuiTab: { styleOverrides: { root: { minHeight: 40, fontSize: 14 } } },
    MuiTabs: { styleOverrides: { root: { minHeight: 40 } } },
    MuiTooltip: { styleOverrides: { tooltip: { fontSize: 12.5, background: "#172B3D" } } },
    MuiDialogTitle: { styleOverrides: { root: { fontSize: 18, fontWeight: 700 } } },
  },
});
