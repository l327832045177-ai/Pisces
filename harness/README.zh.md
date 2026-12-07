# Pisces 海洋生态 Harness

[English](README.md) | 中文

Pisces 是基于 dsh 的海洋生态桌面工作台，包含工作区、会话和插件管理界面。

## 启动

首次克隆后，在仓库根目录使用 Node.js 24.9 或以上版本和 pnpm 11.28.5 运行 `pnpm install` 和 `pnpm run build`。如尚未安装此版本的 Electron，请运行 `pnpm --filter @deepseek-ai/dsh-desktop exec install-electron`。构建完成后，在 Windows 上双击本目录的 `Pisces.cmd`，或从仓库根目录运行以下命令。

```powershell
.\harness\start.ps1
```

默认打开 Pisces 的 Electron 桌面窗口，沿用本仓库 apps/desktop/.desktop-dev 中的桌面数据。登录时会弹出 Pisces 桌面登录框，验证成功后自动回到工作台。启动器复用本机 8787 端口上的 Pisces 账号服务，或启动仓库同级的认证服务；若同级服务不存在，则使用[仓库内的认证服务](../pisces-auth/)。首次部署请按说明设置初始管理员密码。

生态评估 MCP 源码和业务项目可以保留在 Harness 目录之外。启动器先在 `dsh-shell` 的同级目录查找含有 `src/ecoagent/mcp_server.py` 的项目，再查找其上层目录的同级项目。查找不到外部引擎时，使用[仓库内的 Python 引擎](../ecoagent/)。若项目位于其他位置或存在多个候选项目，设置 `PISCES_ECOAGENT_ROOT` 指定位置。一起移动 `dsh-shell` 和 `pisces-auth` 时需保持两者同级；桌面和 Web 运行数据仍保存在 `dsh-shell` 内。

## 插件与运行数据

Windows 启动器优先使用托管的桌面 Python 执行生态项目快照和 MCP，避免系统 Python 安装不兼容。可设置 `PISCES_ECOLOGY_PYTHON` 为解释器的完整路径来覆盖此选择。若既没有托管运行环境，也没有显式指定，插件使用 PATH 中的 `python`。

桌面使用 desktop profile。需要浏览器开发预览时运行 `.\harness\start.ps1 -Web`，它使用独立的 marine-ecology profile，默认端口为 3086。两个入口都加载 pisces.patch.yml 中的产品配置。

| 文件 | 用途 |
| --- | --- |
| `home/profiles/marine-ecology/package.json` | 声明组合包及其顺序，目前为 `dsh-base` 和 `dsh-web-app` |
| `home/profiles/marine-ecology/cordis.patch.yml` | Web profile 的插件与本机设置 |

Web 开发预览的会话和设置保存在本目录的 home/ 中，智能体配置位于 home/agents/。

从项目根目录运行 `.\harness\start.ps1 -DumpConfig` 可查看 dsh 合并后的插件树。当前开发基线为 `dsh-shell` 的 `0.2.2-rc.5`，另含本地 Pisces 定制。
