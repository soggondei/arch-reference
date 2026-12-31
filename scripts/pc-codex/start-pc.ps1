# Windows PowerShell 5.1 and PowerShell 7. Resolve current installed versions on each launch.
[CmdletBinding()]
param([switch]$CheckOnly)

$ErrorActionPreference = 'Stop'

function Test-LvHelperListener {
    $client = [System.Net.Sockets.TcpClient]::new()
    try {
        $task = $client.ConnectAsync([System.Net.IPAddress]::Loopback, 43877)
        return ($task.Wait(150) -and $client.Connected)
    } catch { return $false } finally { $client.Dispose() }
}

function Find-LvExecutable([string[]]$Paths, [switch]$Node) {
    foreach ($path in $Paths) {
        if (-not $path) { continue }
        try {
            $file = Get-Item -LiteralPath $path -ErrorAction Stop
            if ($file.PSIsContainer) { continue }
            # Check file metadata so -CheckOnly never needs to run an executable.
            if ($Node -and $file.VersionInfo.ProductMajorPart -lt 22) { continue }
            return $file.FullName
        } catch { continue }
    }
}

if (-not $CheckOnly) {
    # The read-only CAD desktop app runs independently of Codex authentication.
    $cad = Join-Path $PSScriptRoot 'LvLabDwg.exe'
    if (Test-Path -LiteralPath $cad -PathType Leaf) {
        Start-Process -FilePath $cad -WorkingDirectory $PSScriptRoot -ArgumentList '--tray' -WindowStyle Hidden
    }
    if (Test-LvHelperListener) { return }
}

$codexPaths = @()
$nodePaths = @()
try {
    $packages = Get-AppxPackage -Name 'OpenAI.Codex*' -ErrorAction Stop |
        Sort-Object -Property { [version]$_.Version } -Descending
    foreach ($package in $packages) {
        if (-not $package.InstallLocation) { continue }
        if ($package.Name -eq 'OpenAI.Codex' -and $package.PublisherId -eq '2p2nqsd0c76g0') {
            $codexPaths += Join-Path $package.InstallLocation 'app\resources\codex.exe'
        }
        if ($package.Name -like 'OpenAI.CodexPrimaryRuntime*' -and $package.PublisherId -eq '3k8sg7r9htsxt') {
            $nodePaths += Join-Path $package.InstallLocation 'dependencies\node\bin\node.exe'
        }
    }
} catch {
    # Appx enumeration can be unavailable in restricted sessions.
}

$programs = [Environment]::GetFolderPath('ProgramFiles')
if ($env:ProgramW6432) { $programs = $env:ProgramW6432 }
$store = (Join-Path $programs 'WindowsApps') + '\'
if (Test-Path -LiteralPath (Join-Path $PSScriptRoot 'installed-paths.txt') -PathType Leaf) {
    foreach ($path in (Get-Content -LiteralPath (Join-Path $PSScriptRoot 'installed-paths.txt') -Encoding UTF8)) {
        if (-not $path.StartsWith($store, [StringComparison]::OrdinalIgnoreCase)) { continue }
        $relative = $path.Substring($store.Length)
        if ($relative -match '^OpenAI\.Codex_[\w.-]+__2p2nqsd0c76g0\\app\\resources\\codex\.exe$') {
            $codexPaths += $path
        }
        if ($relative -match '^OpenAI\.CodexPrimaryRuntime[\w.-]+__3k8sg7r9htsxt\\dependencies\\node\\bin\\node\.exe$') {
            $nodePaths += $path
        }
    }
}
# Codex Desktop may expose its package binaries directly. Do not trust arbitrary PATH entries.
foreach ($app in (Get-Command -Name 'codex.exe','node.exe' -CommandType Application -All -ErrorAction SilentlyContinue)) {
    if (-not $app.Path.StartsWith($store, [StringComparison]::OrdinalIgnoreCase)) { continue }
    $relative = $app.Path.Substring($store.Length)
    if ($relative -match '^OpenAI\.Codex_[^\\]+__2p2nqsd0c76g0\\app\\resources\\codex\.exe$') {
        $codexPaths += $app.Path
    }
    if ($relative -match '^OpenAI\.CodexPrimaryRuntime[^\\]*__3k8sg7r9htsxt\\dependencies\\node\\bin\\node\.exe$') {
        $nodePaths += $app.Path
    }
}

foreach ($root in @($programs, (Join-Path ([Environment]::GetFolderPath('LocalApplicationData')) 'Programs'))) {
    $codexPaths += Join-Path $root 'Codex\resources\codex.exe'
    $codexPaths += Join-Path $root 'OpenAI\Codex\resources\codex.exe'
    $nodePaths += Join-Path $root 'nodejs\node.exe'
}
$codexExe = Find-LvExecutable -Paths $codexPaths
$nodeExe = Find-LvExecutable -Paths $nodePaths -Node
if ($CheckOnly) {
    Write-Output "Codex: $codexExe"
    Write-Output "Node: $nodeExe"
    return
}
if (-not $codexExe) { throw 'Codex Desktop CLI was not found.' }
if (-not $nodeExe) { throw 'Node.js 22 or newer was not found.' }
foreach ($requiredFile in @('helper.mjs','visual.mjs','analysis.mjs','analysis.schema.json','amendment.schema.json','cad.mjs','zyxcad.ps1')) {
    if (-not (Test-Path -LiteralPath (Join-Path $PSScriptRoot $requiredFile) -PathType Leaf)) {
        throw "$requiredFile is missing beside this launcher."
    }
}

# Serialize overlapping starts until the detached helper has had time to bind its port.
$mutex = [System.Threading.Mutex]::new($false, 'Local\LVLAB.PcCodex.43877')
$locked = $false
try {
    try { $locked = $mutex.WaitOne(0) } catch [System.Threading.AbandonedMutexException] { $locked = $true }
    if (-not $locked -or (Test-LvHelperListener)) { return }
    $previous = $env:LV_CODEX_EXE
    try {
        $env:LV_CODEX_EXE = $codexExe
        $child = Start-Process -FilePath $nodeExe -ArgumentList 'helper.mjs' -WorkingDirectory $PSScriptRoot -WindowStyle Hidden -PassThru
    } finally {
        $env:LV_CODEX_EXE = $previous
    }
    for ($i = 0; $i -lt 30; $i++) {
        if (Test-LvHelperListener) { break }
        if ($child.HasExited) { throw 'The local Codex helper could not start.' }
        Start-Sleep -Milliseconds 100
    }
    if (-not (Test-LvHelperListener)) { throw 'The local Codex helper did not respond on port 43877.' }
} finally {
    if ($locked) { $mutex.ReleaseMutex() }
    $mutex.Dispose()
}
