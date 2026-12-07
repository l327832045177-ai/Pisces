# @deepseek-ai/dsh-pisces-ecology

Profile bundle for the Pisces marine-ecology vertical. It mounts the project-bound ecoagent MCP lifecycle service and the standalone ecology workbench Conversation view.

The deployment must provide `PISCES_ECOAGENT_ROOT`. `PISCES_ECOLOGY_PROJECT_ROOT` may select a project at startup; users can switch projects from the workbench.

`PISCES_ECOLOGY_PYTHON` selects the same interpreter for project snapshots and MCP. The Windows launcher prefers the installed desktop Python runtime, then the prepared runtime; if neither exists and no override is set, the bundle uses `python` from PATH.
