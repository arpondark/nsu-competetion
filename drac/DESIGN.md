---
name: Water Loss Command
description: A dispatch ledger and district map for Dhaka water utility operations.
colors:
  navigation: "#102536"
  canvas: "#F4F6F8"
  surface: "#FFFFFF"
  ink: "#172B3D"
  muted: "#536579"
  reference: "#64748B"
  border: "#E2E8F0"
  teal: "#0D9488"
  action: "#08796F"
  warning: "#B45309"
  critical: "#DC2626"
  success: "#15803D"
  information: "#2563EB"
typography:
  page:
    fontFamily: "Inter, Noto Sans Bengali, sans-serif"
    fontSize: "28px"
    fontWeight: 660
    lineHeight: 1.16
  section:
    fontFamily: "Inter, Noto Sans Bengali, sans-serif"
    fontSize: "16px"
    fontWeight: 650
  body:
    fontFamily: "Inter, Noto Sans Bengali, sans-serif"
    fontSize: "13px"
  metadata:
    fontFamily: "Inter, Noto Sans Bengali, sans-serif"
    fontSize: "12px"
rounded:
  tag: "4px"
  control: "6px"
  panel: "8px"
spacing:
  inner: "8px"
  section: "16px"
  workspace: "24px"
components:
  button-primary:
    backgroundColor: "{colors.action}"
    textColor: "{colors.surface}"
    rounded: "{rounded.control}"
    height: "34px"
  button-outline:
    backgroundColor: "{colors.surface}"
    textColor: "{colors.ink}"
    rounded: "{rounded.control}"
    height: "34px"
  navigation:
    backgroundColor: "{colors.navigation}"
    width: "216px"
  surface-panel:
    backgroundColor: "{colors.surface}"
    rounded: "{rounded.panel}"
---

## Overview

The control room starts with the ranked investigation ledger and network map. The record, reason and suggested action sit together so an operator can inspect the evidence before authorizing work.

## Colors

Navy separates navigation from the light workspace. Use teal for controls and selection. Warning, critical, success and information colors describe system or data states. Priority bands communicate score ranges, with text and rank visible alongside color. The dark teal action shade supports white button text at compact sizes.

## Typography

Inter is the primary face. Noto Sans Bengali covers Bangla source reports and explanations. Use compact body sizes, tabular numerals, short headings and explicit units.

## Layout

The 216px navigation rail and 64px toolbar frame the workspace. The ranked ledger and map use a 65:35 split at desktop widths. They stack below 1000px. Navigation becomes a drawer below 900px. Overflowing data tables scroll inside their own labelled region. Page content should fit the viewport horizontally.

## Shapes

Use thin rules for ledger rows, 8px panel corners, 6px controls and compact status tags.

## Components

The overview combines four compact KPIs, a ranked investigation table and an organizer map. A selected district links the row, pin and lower evidence panels. Replay comparisons show the before and after snapshots under their own clocks. Case action dialogs require explicit confirmation.

## Do's and Don'ts

- Label replay time and prediction time independently.
- Keep observed, synthetic and unavailable values distinguishable.
- Show the original snapshot when cached data is stale.
- Use textual labels alongside status color and preserve keyboard focus.
