# Pisces 海洋生态 Harness

[English](README.md) | 中文

Pisces 是基于 dsh 的海洋生态桌面工作台，包含工作区、会话和插件管理界面。

## 启动

Windows x64 需要 Git、Node.js 24.9 或更高版本，以及 pnpm 11.28.5。克隆本仓库后双击 `harness/Pisces.cmd`，也可以在仓库根目录运行：

```powershell
.\harness\Pisces.cmd
```

首次启动需要联网。启动器会按锁文件安装工作区依赖、构建软件、下载 Electron 和托管 Python，并在仓库专用的虚拟环境中安装[生态评价引擎](../ecoagent/)的依赖。后续启动复用这些文件。在同一提交上编辑源码后，运行 `pnpm run build` 更新构建产物。

启动器在本机回环地址的 8787 端口启动[仓库内的账号服务](../pisces-auth/)，或复用该端口上已运行的 Pisces 服务。首次启动按提示为本地 `admin` 账号设置密码。无人值守初始化可通过 `PISCES_INITIAL_ADMIN_PASSWORD` 提供密码。已有统一认证服务时可设置 `PISCES_AUTH_ORIGIN`。使用在线模型时，请在设置里配置模型 API Key。

桌面端和 Web 端默认启用生态插件，可以在工作台新建或选择业务项目。需要指定其他引擎、配好依赖的解释器或业务项目时，可分别设置 `PISCES_ECOAGENT_ROOT`、`PISCES_ECOLOGY_PYTHON` 或 `PISCES_ECOLOGY_PROJECT_ROOT`。

## 插件与运行数据

桌面使用 desktop profile。需要浏览器开发预览时运行 `.\harness\start.ps1 -Web`，它使用独立的 marine-ecology profile，默认端口为 3086。两个入口都加载 pisces.patch.yml 中的产品配置。

| 文件 | 用途 |
| --- | --- |
| `home/profiles/marine-ecology/package.json` | 声明组合包及其顺序，目前为 `dsh-base`、`dsh-web-app` 和 `dsh-pisces-ecology` |
| `home/profiles/marine-ecology/cordis.patch.yml` | Web profile 的插件与本机设置 |

Web 开发预览的会话和设置保存在本目录的 home/ 中，智能体配置位于 home/agents/。

从项目根目录运行 `.\harness\start.ps1 -DumpConfig` 可查看 dsh 合并后的插件树。当前开发基线为 `dsh-shell` 的 `0.2.2-rc.5`，另含本地 Pisces 定制。
