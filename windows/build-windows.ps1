param(
    [string]$Configuration = "Release",
    [string]$ServerDir = "",
    [string]$OutputDir = ""
)

$ErrorActionPreference = "Stop"

$windowsRoot = $PSScriptRoot
$project = Join-Path $windowsRoot "OcEditor.Windows\OcEditor.Windows.csproj"
if (-not (Test-Path $project)) { throw "Windows project not found: $project" }

if ([string]::IsNullOrWhiteSpace($OutputDir)) {
    $OutputDir = Join-Path $windowsRoot "dist\client-win-x64"
}

if ([string]::IsNullOrWhiteSpace($ServerDir)) {
    $serverCandidates = @(
        (Join-Path $windowsRoot "..\..\packages\oceditor-server"),
        (Join-Path $windowsRoot "..\..\oceditor-server")
    )
    foreach ($candidate in $serverCandidates) {
        $serverProject = Join-Path $candidate "OcEditor.Server.csproj"
        if (-not (Test-Path $serverProject)) { continue }
        $serverOut = Join-Path $windowsRoot "dist\server"
        if (Test-Path $serverOut) { Remove-Item $serverOut -Recurse -Force }
        Write-Host "Publishing bundled server from $serverProject"
        dotnet publish $serverProject -c $Configuration -r win-x64 --self-contained true `
            -p:PublishSingleFile=true `
            -p:IncludeNativeLibrariesForSelfExtract=true `
            -p:EnableCompressionInSingleFile=true `
            -p:DebugType=None `
            -p:DebugSymbols=false `
            -o $serverOut
        if ($LASTEXITCODE -ne 0) { throw "dotnet publish server failed with exit code $LASTEXITCODE" }
        $ServerDir = $serverOut
        break
    }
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
    Write-Warning "No oceditor-server found; build output will not include a bundled server. Pass -ServerDir with a published server directory or set OCEDITOR_SERVER_PATH."
}

if (Test-Path $OutputDir) { Remove-Item $OutputDir -Recurse -Force }
New-Item -ItemType Directory -Path $OutputDir -Force | Out-Null

$publishArgs = @(
    "publish", $project,
    "-c", $Configuration,
    "-p:Platform=x64",
    "-r", "win-x64",
    "--self-contained", "true",
    "-o", $OutputDir
)
if (-not [string]::IsNullOrWhiteSpace($ServerDir)) { $publishArgs += "-p:OcEditorServerDir=$ServerDir" }

dotnet @publishArgs
if ($LASTEXITCODE -ne 0) { throw "dotnet publish failed with exit code $LASTEXITCODE" }

Write-Host "Windows client: $OutputDir"
