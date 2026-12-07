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
. (Join-Path $PSScriptRoot 'setup.ps1')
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
    $authDir = Join-Path $DshRoot 'pisces-auth'
    $env:PISCES_AUTH_HOST = $uri.DnsSafeHost
    $env:PISCES_AUTH_PORT = "$($uri.Port)"
    if (-not (Test-Path (Join-Path $authDir 'data/store.json')) -and -not (Test-Path (Join-Path $authDir 'users.json'))) {
        if (-not $initialPassword) {
            $secure = Read-Host 'Choose a password for the new local Pisces admin account' -AsSecureString
            $initialPassword = [System.Net.NetworkCredential]::new('', $secure).Password
            if (-not $initialPassword) { throw 'An initial admin password is required.' }
        }
        $env:PISCES_INITIAL_ADMIN_PASSWORD = $initialPassword
    }
    try {
        $auth = Start-Process -FilePath (Get-Command node.exe).Source -ArgumentList 'server.mjs' -WorkingDirectory $authDir -WindowStyle Hidden -PassThru
    } finally {
        Remove-Item Env:PISCES_INITIAL_ADMIN_PASSWORD -ErrorAction SilentlyContinue
    }
    for ($i = 0; $i -lt 30; $i++) {
        if (Test-PiscesAuth $configuredOrigin) { return }
        if ($auth.HasExited) { break }
        Start-Sleep -Milliseconds 200
    }
    throw "Pisces account service did not start. Check pisces-auth and $configuredOrigin."
}

$DshRoot = (Resolve-Path -LiteralPath $DshRoot).Path
$names = 'DSH_HOME', 'DSH_AGENTS_HOME', 'DSH_DESKTOP_USER_DATA_DIR', 'DSH_DESKTOP_OPEN_DEVTOOLS', 'ELECTRON_RUN_AS_NODE', 'PISCES_PROFILE_PATCH',
    'PISCES_INITIAL_ADMIN_PASSWORD', 'PISCES_AUTH_HOST', 'NODE_USE_ENV_PROXY', 'PISCES_AUTH_PORT', 'PISCES_AUTH_ORIGIN', 'PISCES_AUTH_AUTO_USER', 'PISCES_ECOAGENT_ROOT', 'PISCES_ECOLOGY_PROJECT_ROOT', 'PISCES_ECOLOGY_PYTHON'
$saved = @{}
foreach ($name in $names) { $saved[$name] = [Environment]::GetEnvironmentVariable($name, 'Process') }
Push-Location -LiteralPath $DshRoot
try {
    $initialPassword = $env:PISCES_INITIAL_ADMIN_PASSWORD
    Remove-Item Env:PISCES_INITIAL_ADMIN_PASSWORD -ErrorAction SilentlyContinue
    if (-not $env:NODE_USE_ENV_PROXY -and ($env:HTTPS_PROXY -or $env:HTTP_PROXY)) { $env:NODE_USE_ENV_PROXY = '1' }
    if (-not $env:PISCES_ECOAGENT_ROOT) { $env:PISCES_ECOAGENT_ROOT = Join-Path $DshRoot 'ecoagent' }
    if (-not (Test-Path -LiteralPath (Join-Path $env:PISCES_ECOAGENT_ROOT 'src\ecoagent\mcp_server.py') -PathType Leaf)) {
        throw "Missing ecoagent MCP source under PISCES_ECOAGENT_ROOT: $env:PISCES_ECOAGENT_ROOT"
    }
    Initialize-PiscesRuntime $DshRoot (-not $webMode) $DumpConfig.IsPresent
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
