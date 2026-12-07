# Pisces Marine Ecology Harness

English | [中文](README.zh.md)

Pisces is a desktop workspace for marine ecology built on dsh, with conversations, workspaces and plugin management.

## Start the shell

After cloning, use Node.js 24.9 or later and pnpm 11.28.5 to run `pnpm install` and `pnpm run build` from the repository root. Install Electron once with `pnpm --filter @deepseek-ai/dsh-desktop exec install-electron` if needed. On Windows, double-click `Pisces.cmd` in this directory or run the following command from the repository root.

```powershell
.\harness\start.ps1
```

The launcher opens the Pisces Electron window with its existing state under apps/desktop/.desktop-dev. Sign-in opens the Pisces authorization page in a desktop dialog that closes automatically after sign-in. The launcher reuses the local Pisces account service on port 8787 or starts the sibling pisces-auth service, falling back to the [in-repository account service](../pisces-auth/). On a new installation, initialize its administrator password before launch.

The ecology MCP source and business projects may stay outside the Harness directory. The launcher searches beside `dsh-shell`, then beside its containing directory, for a project with `src/ecoagent/mcp_server.py`. If neither location contains the engine, it uses the [included Python engine](../ecoagent/). Set `PISCES_ECOAGENT_ROOT` to select another location or disambiguate multiple projects. Moving `dsh-shell` and `pisces-auth` together preserves their relative layout; desktop and Web runtime data remain inside `dsh-shell`.

## Plugins and runtime data

The Windows launcher uses the managed desktop Python for ecology snapshots and MCP when available, avoiding incompatible system Python installations. Set `PISCES_ECOLOGY_PYTHON` to an explicit interpreter path to override it. Without a managed runtime or override, the plugin uses `python` from PATH.

Desktop uses the desktop profile. For browser development, run `.\harness\start.ps1 -Web` to use the separate marine-ecology profile on port 3086. Both entries load the product configuration in pisces.patch.yml.

| File | Purpose |
| --- | --- |
| `home/profiles/marine-ecology/package.json` | Declares the ordered bundles, currently `dsh-base` and `dsh-web-app` |
| `home/profiles/marine-ecology/cordis.patch.yml` | Web profile plugin and device settings |

Web preview sessions and settings live under home/, with agent configuration under home/agents/.

Run `.\harness\start.ps1 -DumpConfig` from the repository root to inspect the composed plugin tree. The initial Pisces baseline is dsh `0.2.2-rc.5`, with the local Pisces customizations.
