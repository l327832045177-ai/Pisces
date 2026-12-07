# Called with the repository as the working directory. State is private to this checkout.
function Get-PiscesFileFingerprint([string]$Path) {
    $fingerprint = & git hash-object --no-filters -- $Path
    if ($LASTEXITCODE -ne 0) { throw "Cannot fingerprint $Path" }
    return $fingerprint
}

function Initialize-PiscesRuntime([string]$Root, [bool]$Desktop, [bool]$ConfigOnly) {
    $state = Join-Path $Root 'apps\desktop\.desktop-dev\setup'
    [IO.Directory]::CreateDirectory($state) | Out-Null
    $lockPath = Join-Path $state 'setup.lock'
    $deadline = [DateTime]::UtcNow.AddMinutes(30)
    while ($true) {
        try {
            $lock = [IO.File]::Open($lockPath, 'OpenOrCreate', 'ReadWrite', 'None')
            break
        } catch [IO.IOException] {
            if ([DateTime]::UtcNow -ge $deadline) { throw }
            Start-Sleep -Seconds 1
        }
    }

    try {
        $stamp = Join-Path $state 'build.txt'
        $revision = (& git -C $Root rev-parse HEAD)
        if ($LASTEXITCODE -ne 0) { throw 'Cannot identify the Pisces checkout.' }
        $lockHash = Get-PiscesFileFingerprint (Join-Path $Root 'pnpm-lock.yaml')
        $version = "$revision $lockHash"
        if (-not (Test-Path $stamp) -or [IO.File]::ReadAllText($stamp) -ne $version -or
            -not (Test-Path 'apps\cli\lib\bin.js') -or -not (Test-Path 'apps\desktop\lib\main.js') -or
            -not (Test-Path 'apps\cli\node_modules\@deepseek-ai\dsh-pisces-ecology\package.json')) {
            Write-Host '[pisces] Installing workspace dependencies and building the application...'
            & pnpm.cmd install --frozen-lockfile
            if ($LASTEXITCODE -ne 0) { throw 'Workspace dependency installation failed.' }
            & pnpm.cmd run build
            if ($LASTEXITCODE -ne 0) { throw 'Pisces build failed.' }
            [IO.File]::WriteAllText($stamp, $version)
        }
        if ($ConfigOnly) { return }
        if ($Desktop) {
            & pnpm.cmd --filter @deepseek-ai/dsh-desktop exec install-electron
            if ($LASTEXITCODE -ne 0) { throw 'Electron installation failed.' }
        }
        if ($env:PISCES_ECOLOGY_PYTHON) {
            & $env:PISCES_ECOLOGY_PYTHON -c 'import mcp.server.stdio, numpy, openpyxl, PIL, docx'
            if ($LASTEXITCODE -ne 0) { throw 'Install ecoagent/requirements.txt in PISCES_ECOLOGY_PYTHON.' }
            return
        }
        $runtime = Join-Path $Root 'apps\desktop\.desktop-build\targets\win-x64\runtime\primary-runtime'
        $base = Join-Path $runtime 'dependencies\python\python.exe'
        $runtimeStamp = Join-Path $state 'runtime.txt'
        $runtimeHash = Get-PiscesFileFingerprint 'scripts\primary-runtime\lock.json'
        if (-not (Test-Path $base) -or -not (Test-Path (Join-Path $runtime 'runtime.json')) -or
            -not (Test-Path $runtimeStamp) -or [IO.File]::ReadAllText($runtimeStamp) -ne $runtimeHash) {
            & pnpm.cmd --filter @deepseek-ai/dsh-desktop run prepare:primary-runtime
            if ($LASTEXITCODE -ne 0) { throw 'Desktop runtime preparation failed.' }
            [IO.File]::WriteAllText($runtimeStamp, $runtimeHash)
        }
        $venv = Join-Path $state 'ecoagent-venv'
        $python = Join-Path $venv 'Scripts\python.exe'
        $requirements = Join-Path $Root 'ecoagent\requirements.txt'
        $depsStamp = Join-Path $venv 'pisces-requirements.txt'
        $depsHash = "$runtimeHash $(Get-PiscesFileFingerprint $requirements) $base"
        if (-not (Test-Path $python) -or -not (Test-Path $depsStamp) -or [IO.File]::ReadAllText($depsStamp) -ne $depsHash) {
            & $base -I -m venv $venv
            if ($LASTEXITCODE -ne 0) { throw 'Could not initialize the ecology Python environment.' }
            & $python -I -m pip install --disable-pip-version-check -r $requirements
            if ($LASTEXITCODE -ne 0) { throw 'Could not install the ecology Python dependencies.' }
            & $python -I -c 'import mcp.server.stdio, numpy, openpyxl, PIL, docx'
            if ($LASTEXITCODE -ne 0) { throw 'Could not load the ecology Python dependencies.' }
            [IO.File]::WriteAllText($depsStamp, $depsHash)
        }
        $env:PISCES_ECOLOGY_PYTHON = $python
    } finally {
        $lock.Dispose()
    }
}
