param(
    [Parameter(Mandatory = $true)][string]$OutputDir
)

# WinUI 3 self-contained/unpackaged：必须存在 app 目录下的 resources.pri，
# 且其中要包含框架资源图（Microsoft.UI.Xaml/Themes/themeresources.xbf），
# 否则启动即 XamlParseException: Cannot locate resource 'ms-appx:///Microsoft.UI.Xaml/Themes/themeresources.xaml'。
# 纯 .NET SDK 环境没有 VS 的 PRI MSBuild 任务；框架 PRI 本身已包含所需资源图，
# 应用本身没有本地化资源，因此直接以框架 PRI 作为 resources.pri 即可。

$ErrorActionPreference = 'Stop'
$frameworkPri = Join-Path $OutputDir 'Microsoft.UI.Xaml.Controls.pri'
$targetPri = Join-Path $OutputDir 'resources.pri'

if (-not (Test-Path $frameworkPri)) {
    Write-Warning "未找到 Microsoft.UI.Xaml.Controls.pri，跳过 resources.pri 生成"
    exit 0
}

Copy-Item $frameworkPri $targetPri -Force
Write-Host "resources.pri 已从框架资源图生成：$targetPri"
