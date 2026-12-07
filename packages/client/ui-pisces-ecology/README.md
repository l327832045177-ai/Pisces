---
description: "Session-scoped Pisces ecology workbench for project intake, agent control, station mapping, evidence, and results."
kind: "package-reference"
---

# @deepseek-ai/dsh-client-ui-pisces-ecology

This plugin registers the Ecology workbench as both a main panel and a conversation view. It consumes project snapshots from `remote.piscesEcology`, displays staged files, a Leaflet/Tianditu map and file preview, and keeps the agent conversation in the workbench.

Creation requires one or more assessment types. Five ecosystems can be combined, with overall project outcomes as a separate option. Existing projects expose an Assessment types editor; saving refreshes results and persists selection in the project. Create project is also available from the active workbench, with cancellation returning to that project. Assessment prompts discover the selected rule tools and their requirements before calculation and reporting.

## Known Limitations and Deferred Work

Importing a document does not confirm its targets or weights. Measurements must be extracted with evidence, professional decisions remain explicit, and calculations from draft sources remain provisional.
