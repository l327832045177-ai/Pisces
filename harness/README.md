# Pisces Marine Ecology Harness

English | [中文](README.zh.md)

Pisces is a desktop workspace for marine ecology built on dsh, with conversations, workspaces and plugin management.

## Start the shell

On Windows x64 install Git, Node.js 24.9 or later and pnpm 11.28.5. Clone this repository, then double-click `harness/Pisces.cmd` or run this command in the checkout:

```powershell
.\harness\Pisces.cmd
```

The first launch needs internet access to install locked workspace dependencies, build the application, fetch Electron and the managed Python runtime, and install [the ecology engine](../ecoagent/) dependencies into a checkout-local virtual environment. Later launches reuse these files. After editing source in the same revision, run `pnpm run build` to rebuild.

The launcher starts the [included account service](../pisces-auth/) on loopback port 8787 or reuses a running Pisces service there. Choose a password for the local `admin` account at first startup. Unattended initialization accepts `PISCES_INITIAL_ADMIN_PASSWORD`. Set `PISCES_AUTH_ORIGIN` to use an existing service. Configure a model API key in Settings to use online inference.

Desktop and Web enable the ecology plugin by default. Open its workbench to create or select a project. Use `PISCES_ECOAGENT_ROOT`, `PISCES_ECOLOGY_PYTHON`, or `PISCES_ECOLOGY_PROJECT_ROOT` to explicitly select a different engine, a prepared interpreter, or a business project.

## Plugins and runtime data

Desktop uses the desktop profile. For browser development, run `.\harness\start.ps1 -Web` to use the separate marine-ecology profile on port 3086. Both entries load the product configuration in pisces.patch.yml.

| File | Purpose |
| --- | --- |
| `home/profiles/marine-ecology/package.json` | Declares the ordered bundles, currently `dsh-base`  , `dsh-web-app`, and `dsh-pisces-ecology` |
| `home/profiles/marine-ecology/cordis.patch.yml` | Web profile plugin and device settings |

Web preview sessions and settings live under home/, with agent configuration under home/agents/.

Run `.\harness\start.ps1 -DumpConfig` from the repository root to inspect the composed plugin tree. The initial Pisces baseline is dsh `0.2.2-rc.5`, with the local Pisces customizations.
