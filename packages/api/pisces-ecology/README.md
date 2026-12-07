---
description: "Pisces Host service that binds one ecology project, publishes its GUI snapshot, and registers the ecoagent MCP server."
kind: "package-reference"
---

# @deepseek-ai/dsh-api-pisces-ecology

This plugin owns the selected ecology project, projects Python facts through `ctx.subprocess`, and registers project-bound MCP tools through `ctx.mcpManager`. Generated Remotes support creation, binding, snapshots, phase imports, previews and assessment configuration.

`createProject` accepts `assessment: {version:1, ecosystems:[], composite:boolean}`. `configureAssessment` updates an existing project without replacing its data. Seagrass, mangrove, tidal flat, bay and estuary may be combined; overall project outcomes are a separate option. The project manifest persists this selection. Python initializes blank inputs and rule catalogs without overwriting existing inputs. Six `eco_assessment_*` tools, snapshots and reports share the same Python rule engine.

## Known Limitations and Deferred Work

One project is bound per Host. Imports support append or confirmed replacement; previews remain confined to the project. MCP replacement has the manager's documented brief tool gap. Draft standards remain explicitly provisional and missing professional confirmations are not supplied automatically.
