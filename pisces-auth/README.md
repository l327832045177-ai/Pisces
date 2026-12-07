# PISCES 账号服务

用 Node.js 22 或 24 运行。首次创建账号库时，在 PowerShell 7 中执行：

```powershell
$env:PISCES_INITIAL_ADMIN_PASSWORD = Read-Host '设置初始管理员密码' -MaskInput
$env:PISCES_AUTH_HOST = '127.0.0.1'
node server.mjs
```

管理入口为 `http://127.0.0.1:8787/admin/`，初始用户名为 `admin`。账号、密码摘要、会话和审计记录保存在 `data/`。已有账号库优先加载，后续启动可移除初始密码环境变量。跨机器部署时使用 HTTPS，并将管理入口限制在内网。

`PISCES_AUTH_PORT` 设置监听端口，`PISCES_PUBLIC_ORIGIN` 设置客户端使用的公开地址。容器运行时挂载 `/app/data` 以保留账号库。协议自检会在目标服务创建测试用户，请在独立测试实例上设置 `PISCES_TEST_ADMIN_PWD` 后运行 `node test-protocol.mjs http://127.0.0.1:端口`。
