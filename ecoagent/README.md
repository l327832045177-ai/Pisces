# PISCES 海洋生态评价引擎

在本目录下使用 Python 3.12 创建虚拟环境，安装依赖，并将 src 加入 Python 模块搜索路径：

```powershell
python -m pip install -r requirements.txt
$env:PYTHONPATH = (Resolve-Path src).Path
python -m ecoagent.cli --help
python -m ecoagent.mcp_server --help
```

桌面插件通过 MCP 调用评价引擎。设置 `PISCES_ECOAGENT_ROOT` 指向本目录，`PISCES_ECOLOGY_PYTHON` 指向安装过上述依赖的解释器，`PISCES_ECOLOGY_PROJECT_ROOT` 可指定本机业务项目。测试使用 pytest，其中部分集成测试依赖独立业务项目提供的「交付成果/海洋生态修复功能测试样例」。
