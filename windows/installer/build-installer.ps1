param(
    [string]$Version = "",
    [string]$Configuration = "Release",
    [string]$ServerDir = "",
    [switch]$SkipBuild
)

$ErrorActionPreference = "Stop"

$installerDir = $PSScriptRoot
$windowsRoot = Split-Path -Parent $installerDir
$repoRoot = Split-Path -Parent $windowsRoot
$project = Join-Path $windowsRoot "OcEditor.Windows\OcEditor.Windows.csproj"
$sourceDir = Join-Path $repoRoot "dist\client-win-x64"
$outputDir = Join-Path $repoRoot "dist\installer"
$iss = Join-Path $installerDir "oceditor-client.iss"

if ([string]::IsNullOrWhiteSpace($Version)) {
    $match = Select-String -Path $project -Pattern "<Version>([^<]+)</Version>" | Select-Object -First 1
    if ($match) { $Version = $match.Matches[0].Groups[1].Value.Trim() }
    if ([string]::IsNullOrWhiteSpace($Version)) { throw "无法确定客户端版本号" }
}

if (-not $SkipBuild) {
    $params = @{ Configuration = $Configuration; OutputDir = $sourceDir }
    if (-not [string]::IsNullOrWhiteSpace($ServerDir)) { $params.ServerDir = $ServerDir }
    & (Join-Path $windowsRoot "build-windows.ps1") @params
    if ($LASTEXITCODE -ne 0) { throw "Windows 客户端构建失败，退出码 $LASTEXITCODE" }
}

if (-not (Test-Path (Join-Path $sourceDir "OcEditor.Windows.exe"))) {
    throw "Windows 客户端构建输出不存在：$sourceDir"
}

$iscc = $env:INNO_SETUP_ISCC
if ([string]::IsNullOrWhiteSpace($iscc) -or -not (Test-Path $iscc)) {
    $command = Get-Command iscc.exe -ErrorAction SilentlyContinue
    if ($command) { $iscc = $command.Source }
}
if ([string]::IsNullOrWhiteSpace($iscc) -or -not (Test-Path $iscc)) {
    $candidates = @(
        "${env:ProgramFiles(x86)}\Inno Setup 6\ISCC.exe",
        "$env:ProgramFiles\Inno Setup 6\ISCC.exe",
        "${env:ProgramFiles(x86)}\Inno Setup 7\ISCC.exe",
        "$env:ProgramFiles\Inno Setup 7\ISCC.exe",
        (Join-Path $env:TEMP "InnoSetup6\ISCC.exe")
    )
    foreach ($candidate in $candidates) {
        if ($candidate -and (Test-Path $candidate)) { $iscc = $candidate; break }
    }
}
if ([string]::IsNullOrWhiteSpace($iscc) -or -not (Test-Path $iscc)) {
    throw "ISCC.exe not found. Install Inno Setup 6 (choco install innosetup) or set INNO_SETUP_ISCC."
}

New-Item -ItemType Directory -Path $outputDir -Force | Out-Null
& $iscc "/O$outputDir" "/DMyVersion=$Version" "/DSourceDir=$sourceDir" $iss
if ($LASTEXITCODE -ne 0) { throw "Inno Setup 编译失败，退出码 $LASTEXITCODE" }

$installer = Join-Path $outputDir "oceditor-client-$Version-win-x64.exe"
if (-not (Test-Path $installer)) { throw "未生成安装包：$installer" }
$hash = (Get-FileHash -Path $installer -Algorithm SHA256).Hash.ToLowerInvariant()
"$hash  $(Split-Path -Leaf $installer)" | Set-Content -Path "$installer.sha256" -Encoding Ascii

Write-Host "Installer: $installer"
Write-Host "SHA256:    $hash"
