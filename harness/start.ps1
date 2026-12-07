[CmdletBinding()]
param(
    [string]$DshRoot,
    [switch]$Web,
    [ValidateRange(0, 65535)][int]$Port = 3086,
    [switch]$NoOpen,
    [switch]$DumpConfig
)

$ErrorActionPreference = 'Stop'
if (-not $DshRoot) {
    $DshRoot = Split-Path -Parent $PSScriptRoot
}
$cli = Join-Path $DshRoot 'apps\cli\lib\bin.js'
if (-not (Test-Path -LiteralPath $cli -PathType Leaf)) {
    throw "Missing built dsh CLI at $cli. Run pnpm install and pnpm run build in dsh-shell."
}
$cli = (Resolve-Path -LiteralPath $cli).Path
$productPatch = (Resolve-Path -LiteralPath (Join-Path $PSScriptRoot 'pisces.patch.yml')).Path
$webProductPatch = (Resolve-Path -LiteralPath (Join-Path $PSScriptRoot 'pisces.web.patch.yml')).Path
$webMode = $Web -or $DumpConfig -or $NoOpen -or $PSBoundParameters.ContainsKey('Port')

function Resolve-ConfiguredAuthOrigin {
    if ($env:PISCES_AUTH_ORIGIN -and $env:PISCES_AUTH_ORIGIN.Trim() -ne '') {
        return $env:PISCES_AUTH_ORIGIN.Trim().TrimEnd('/')
    }
    $clientCfg = Join-Path $DshRoot 'apps\desktop\resources\pisces-auth-client.json'
    if (Test-Path -LiteralPath $clientCfg -PathType Leaf) {
        try {
            $parsed = Get-Content -LiteralPath $clientCfg -Raw -Encoding UTF8 | ConvertFrom-Json
            if ($parsed.authOrigin -and $parsed.authOrigin.Trim() -ne '') {
                return $parsed.authOrigin.Trim().TrimEnd('/')
            }
        } catch {}
    }
    return 'http://127.0.0.1:8787'
}

function Test-PiscesAuth([string]$Origin) {
    try {
        $health = Invoke-RestMethod -Uri "$Origin/healthz" -TimeoutSec 2
        return ($health.ok -eq $true -and $null -ne $health.users -and $null -ne $health.tokens)
    } catch { return $false }
}

function Start-PiscesAuth {
    $configuredOrigin = Resolve-ConfiguredAuthOrigin
    $env:PISCES_AUTH_ORIGIN = $configuredOrigin
    [Environment]::SetEnvironmentVariable('PISCES_AUTH_AUTO_USER', $null, 'Process')
    $uri = [System.Uri]$configuredOrigin
    if ($uri.Host -notin @('127.0.0.1', 'localhost', '::1')) {
        Write-Host "[pisces] Using online auth server: $configuredOrigin"
        return
    }
    if (Test-PiscesAuth $configuredOrigin) { return }
    $authDir = Join-Path (Split-Path -Parent $DshRoot) 'pisces-auth'
    if (-not (Test-Path -LiteralPath (Join-Path $authDir 'server.mjs') -PathType Leaf)) {
        throw "Pisces account service is unavailable. Start pisces-auth on $configuredOrigin."
    }
    $env:PISCES_AUTH_PORT = "$($uri.Port)"
    $auth = Start-Process -FilePath (Get-Command node.exe).Source -ArgumentList 'server.mjs' -WorkingDirectory $authDir -WindowStyle Hidden -PassThru
    for ($i = 0; $i -lt 30; $i++) {
        if (Test-PiscesAuth $configuredOrigin) { return }
        if ($auth.HasExited) { break }
        Start-Sleep -Milliseconds 200
    }
    throw "Pisces account service did not start. Check pisces-auth and $configuredOrigin."
}

$DshRoot = (Resolve-Path -LiteralPath $DshRoot).Path
$names = 'DSH_HOME', 'DSH_AGENTS_HOME', 'DSH_DESKTOP_USER_DATA_DIR', 'DSH_DESKTOP_OPEN_DEVTOOLS', 'ELECTRON_RUN_AS_NODE', 'PISCES_PROFILE_PATCH',
    'PISCES_AUTH_PORT', 'PISCES_AUTH_ORIGIN', 'PISCES_AUTH_AUTO_USER', 'PISCES_ECOAGENT_ROOT', 'PISCES_ECOLOGY_PROJECT_ROOT', 'PISCES_ECOLOGY_PYTHON'
$saved = @{}
foreach ($name in $names) { $saved[$name] = [Environment]::GetEnvironmentVariable($name, 'Process') }
Push-Location -LiteralPath $DshRoot
try {
    if (-not $env:PISCES_ECOAGENT_ROOT) {
        $workspaceRoot = Split-Path -Parent $DshRoot
        $searchRoots = @($workspaceRoot, (Split-Path -Parent $workspaceRoot)) | Where-Object { $_ } | Select-Object -Unique
        $ecoagentRoot = $null
        foreach ($searchRoot in $searchRoots) {
            $ecoagentRoot = Get-ChildItem -LiteralPath $searchRoot -Directory | Where-Object {
                Test-Path -LiteralPath (Join-Path $_.FullName 'src\ecoagent\mcp_server.py') -PathType Leaf
            } | Select-Object -First 1
            if ($null -ne $ecoagentRoot) { break }
        }
        if ($null -eq $ecoagentRoot) {
            throw "Cannot discover ecoagent beside dsh-shell or its containing directory. Set PISCES_ECOAGENT_ROOT explicitly."
        }
        $env:PISCES_ECOAGENT_ROOT = $ecoagentRoot.FullName
    }
    if (-not (Test-Path -LiteralPath (Join-Path $env:PISCES_ECOAGENT_ROOT 'src\ecoagent\mcp_server.py') -PathType Leaf)) {
        throw "Missing ecoagent MCP source under PISCES_ECOAGENT_ROOT: $env:PISCES_ECOAGENT_ROOT"
    }
    if (-not $env:PISCES_ECOLOGY_PYTHON) {
        # Use the managed interpreter for GUI snapshots and MCP alike; a system
        # Python earlier on PATH may have incompatible NumPy or MCP extensions.
        $pythonCandidates = @(
            (Join-Path $DshRoot 'apps\desktop\.desktop-dev\home\dsh-runtimes\dsh-primary-runtime\dependencies\python\python.exe'),
            (Join-Path $DshRoot 'apps\desktop\.desktop-build\targets\win-x64\runtime\primary-runtime\dependencies\python\python.exe')
        )
        $managedPython = $pythonCandidates | Where-Object { Test-Path -LiteralPath $_ -PathType Leaf } | Select-Object -First 1
        if ($managedPython) { $env:PISCES_ECOLOGY_PYTHON = $managedPython }
    }
    if (-not $env:PISCES_ECOLOGY_PROJECT_ROOT) {
        $projectRoot = Get-ChildItem -LiteralPath $env:PISCES_ECOAGENT_ROOT -Recurse -File -Filter '*.geojson' | ForEach-Object {
            if ($null -ne $_.Directory.Parent -and $null -ne $_.Directory.Parent.Parent) {
                $_.Directory.Parent.Parent.FullName
            }
        } | Sort-Object -Unique | Sort-Object Length | Select-Object -First 1
        if (-not $projectRoot) {
            throw "Cannot discover the sample project. Set PISCES_ECOLOGY_PROJECT_ROOT explicitly."
        }
        $env:PISCES_ECOLOGY_PROJECT_ROOT = $projectRoot
    }
    if (-not $DumpConfig) { Start-PiscesAuth }
    if (-not $webMode) {
        $desktopState = Join-Path $DshRoot 'apps\desktop\.desktop-dev'
        $env:DSH_HOME = Join-Path $desktopState 'home'
        $env:DSH_AGENTS_HOME = Join-Path $env:DSH_HOME 'agents'
        $env:DSH_DESKTOP_USER_DATA_DIR = Join-Path $desktopState 'electron-user-data'
        $env:DSH_DESKTOP_OPEN_DEVTOOLS = '0'
        $env:PISCES_PROFILE_PATCH = $productPatch
        # Electron switches into Node mode when this variable merely exists, even
        # when its value is an empty string. Remove the process entry entirely.
        Remove-Item -LiteralPath 'Env:ELECTRON_RUN_AS_NODE' -ErrorAction SilentlyContinue
        & pnpm.cmd --filter @deepseek-ai/dsh-desktop run start --reuse-runtime
    } else {
        $env:DSH_HOME = Join-Path $PSScriptRoot 'home'
        $env:DSH_AGENTS_HOME = Join-Path $env:DSH_HOME 'agents'
        $options = @('--profile', 'marine-ecology', '--patch', $webProductPatch)
        if ($DumpConfig) { $options += '--dump-config' }
        else {
            $options += @('--host', '127.0.0.1', '--port', "$Port")
            if ($NoOpen) { $options += '--no-open' }
        }
        & node $cli @options
    }
    $result = $LASTEXITCODE
} finally {
    foreach ($name in $names) {
        if ($null -eq $saved[$name]) {
            Remove-Item -LiteralPath "Env:$name" -ErrorAction SilentlyContinue
        } else {
            [Environment]::SetEnvironmentVariable($name, $saved[$name], 'Process')
        }
    }
    Pop-Location
}
exit $result
