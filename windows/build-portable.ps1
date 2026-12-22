param(
    [string]$Version = "",
    [string]$Configuration = "Release",
    [string]$ServerDir = "",
    [string]$OutputDir = ""
)

$ErrorActionPreference = "Stop"

$windowsRoot = $PSScriptRoot
$repoRoot = Split-Path -Parent $windowsRoot
$project = Join-Path $windowsRoot "OcEditor.Windows\OcEditor.Windows.csproj"
if (-not (Test-Path $project)) { throw "Windows 项目不存在：$project" }

if ([string]::IsNullOrWhiteSpace($Version)) {
    $match = Select-String -Path $project -Pattern "<Version>([^<]+)</Version>" | Select-Object -First 1
    if ($match) { $Version = $match.Matches[0].Groups[1].Value.Trim() }
    if ([string]::IsNullOrWhiteSpace($Version)) { throw "无法确定客户端版本号" }
}

if ([string]::IsNullOrWhiteSpace($OutputDir)) {
    $OutputDir = Join-Path $repoRoot "dist"
}

if (-not [string]::IsNullOrWhiteSpace($ServerDir)) {
    $resolved = $ServerDir
    if (-not [System.IO.Path]::IsPathRooted($resolved)) {
        $resolved = Join-Path (Get-Location) $resolved
    }
    if (-not (Test-Path (Join-Path $resolved "oceditor-server.exe"))) {
        throw "oceditor-server.exe not found in ServerDir: $resolved"
    }
    $ServerDir = (Resolve-Path $resolved).Path
} else {
    Write-Warning "未提供 -ServerDir；portable 版本将不包含内置 server。"
}

$stage = Join-Path $windowsRoot "dist\portable-stage"
if (Test-Path $stage) { Remove-Item $stage -Recurse -Force }
New-Item -ItemType Directory -Path $stage -Force | Out-Null

$publishArgs = @(
    "publish", $project,
    "-c", $Configuration,
    "-p:Platform=x64",
    "-r", "win-x64",
    "--self-contained", "true",
    "-p:PublishSingleFile=true",
    "-p:IncludeNativeLibrariesForSelfExtract=true",
    "-p:IncludeAllContentForSelfExtract=true",
    "-p:EnableCompressionInSingleFile=true",
    "-p:EnableMsixTooling=true",
    "-p:DebugType=None",
    "-p:DebugSymbols=false",
    "-o", $stage
)
if (-not [string]::IsNullOrWhiteSpace($ServerDir)) { $publishArgs += "-p:OcEditorServerDir=$ServerDir" }

dotnet @publishArgs
if ($LASTEXITCODE -ne 0) { throw "dotnet publish failed with exit code $LASTEXITCODE" }

$published = Join-Path $stage "OcEditor.Windows.exe"
if (-not (Test-Path $published)) { throw "未找到单文件产物：$published" }

New-Item -ItemType Directory -Path $OutputDir -Force | Out-Null
$portable = Join-Path $OutputDir "oceditor-client-$Version-win-x64-portable.exe"
Copy-Item $published $portable -Force
$hash = (Get-FileHash -Path $portable -Algorithm SHA256).Hash.ToLowerInvariant()
"$hash  $(Split-Path -Leaf $portable)" | Set-Content -Path "$portable.sha256" -Encoding Ascii
Remove-Item $stage -Recurse -Force

Write-Host "Portable: $portable"
Write-Host "SHA256:   $hash"
