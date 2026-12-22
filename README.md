# OCEditor Client

OCEditor 的多端客户端源码仓库，提供 Windows 桌面端、Android 原生端，以及由不同宿主复用的 React 工作台界面。

| 目录 | 技术栈 | 用途 |
| --- | --- | --- |
| `windows/` | C#、WinUI 3、WebView2 | Windows 10/11 x64 桌面客户端，可连接远程服务，也可启动内置服务端 |
| `android/` | Kotlin、Jetpack Compose | Android 8.0 及以上的原生客户端，支持连接服务、离线缓存和本地模组运行 |
| `workspace/` | React 19、TypeScript、Zustand | 浏览器和桌面宿主可复用的工作台页面、组件、状态与数据访问层 |

## 快速开始

### Windows 桌面端

1. 打开 [Releases](https://github.com/oceditor/oceditor-client/releases)，下载 `oceditor-client-<版本>-win-x64.exe` 安装包（已内置服务端），按向导安装即可；也可以下载单文件便携版 `oceditor-client-<版本>-win-x64-portable.exe` 直接运行，无需安装。两者均提供对应的 `.sha256` 校验文件。
2. 系统要求：Windows 10 版本 2004（内部版本 19041）或更高版本、x64 架构。

首次启动内置服务端时，空数据目录会创建管理员，并在控制台打印一次性管理员密码和本机引导码。密码只显示一次，请立即保存，且不要关闭该控制台。

### Android 客户端

1. 在 [Releases](https://github.com/oceditor/oceditor-client/releases) 下载 `oceditor-client-<版本>-android-debug.apk`。
2. 安装后首次打开，填写可访问的 OCEditor Server 地址，并使用账号或邀请码登录。

Android 端不会启动 C# 服务端；仓库不包含签名密钥，因此 Release 中提供的是 debug 版本 APK，适合测试与自用。

### 连接远程服务

服务端需为 `0.3.1` 及以上版本，并使用真实账号登录（共享 `--token` 已移除）。空库首次启动时可以使用仅限回环地址的一次性引导码；其他设备由管理员签发一次性邀请码创建账号，或直接登录已有账号。

## 从源码构建

### 准备源码

```powershell
git clone https://github.com/oceditor/oceditor-client.git
cd .\oceditor-client
```

如果希望 Windows 客户端内置服务端，可把 `oceditor-server` 克隆到相邻目录：

```powershell
cd ..
git clone https://github.com/oceditor/oceditor-server.git
```

### Windows 桌面端

需要 Windows 10 版本 2004（内部版本 19041）或更高版本、x64 架构，以及 .NET 8 SDK 或可构建 `net8.0` 的更高版本 SDK。协议库与模组宿主已内置于 `windows\shared\`，无需额外检出其他仓库：

```powershell
.\windows\build-windows.ps1
```

构建产物输出到 `windows\dist\client-win-x64\`。脚本会自动查找并打包同级目录的 `oceditor-server`；也可以用 `-ServerDir` 指定已发布的 `oceditor-server.exe` 所在目录：

```powershell
.\windows\build-windows.ps1 -ServerDir ..\oceditor-server\dist\server
```

需要 Windows 安装包（Inno Setup 6）时执行 `.\windows\installer\build-installer.ps1`，产物为 `dist\installer\oceditor-client-<版本>-win-x64.exe`；需要单文件便携版时执行 `.\windows\build-portable.ps1`，产物为 `dist\oceditor-client-<版本>-win-x64-portable.exe`；两者都可以通过 `-ServerDir` 指定内置服务端目录，并会生成对应的 `.sha256` 文件。

没有内置服务端时，客户端仍可连接远程服务；运行时可设置 `OCEDITOR_SERVER_PATH` 指向 `oceditor-server.exe`，或把服务端文件放入应用目录的 `server/` 子目录。

### Android 客户端

需要 JDK 17、Android SDK Platform 35；仓库自带 Gradle Wrapper，无需本机安装 Gradle：

```powershell
$env:ANDROID_HOME = "C:\Users\<你的用户名>\AppData\Local\Android\Sdk"
cd .\android
.\gradlew.bat :app:assembleDebug
```

调试 APK 生成在 `android\app\build\outputs\apk\debug\app-debug.apk`；首次执行 Wrapper 会自动下载 Gradle 8.10.2。

### 共享 workspace

`workspace/` 是供宿主集成的私有工作区包，不是独立的网页应用；它声明了对 `@oceditor/core` 的 `workspace:*` 依赖，需要放在包含 `core`、`client` 等包的父级 pnpm workspace 中使用。工作区开发时可执行：

```powershell
pnpm install
pnpm --filter @oceditor/workspace typecheck
pnpm --filter @oceditor/workspace test
```

本仓库不包含独立的网页宿主、`pnpm-workspace.yaml` 或锁文件，在 `workspace/` 目录中直接运行 `pnpm install` 无法得到可运行的网站。

## 你可能关心的问题

### Windows 客户端启动后一直显示“服务端未就绪”？

从 Releases 下载的安装包或便携版已内置 `oceditor-server.exe`（位于应用目录的 `server/` 子目录）。如果自行编译但没有打包内置服务端，请确认 `OCEDITOR_SERVER_PATH` 指向实际生成的 `oceditor-server.exe`，或把服务端文件放入应用目录的 `server/` 子目录。同时确认没有关闭首次启动时打印一次性管理员密码的控制台。

### 为什么填写共享 Token 无法连接？

共享 `--token` 已彻底移除，回环连接也需要真实账号。空数据库首次启动的服务端会显示管理员用户名、随机密码和仅限回环地址的一次性引导码；其他设备应使用邀请码创建账号或登录已有账号。

### Android 可以连接明文 WebSocket 吗？

调试构建与 Android 清单允许明文连接。跨设备或公网部署时，应让服务端启用 TLS，或通过 HTTPS 反向代理提供 `wss://`；不要把 `--allow-insecure` 明文监听暴露到不可信网络。

### 为什么登录后只看到部分页面或管理员入口？

页面和数据操作受账号角色及权限约束。`server_admin` 拥有服务管理权限；普通成员可能看不到用户、角色、备份等管理入口，应由管理员在服务端控制台或管理界面检查角色与权限。

### Windows 构建提示找不到 `OcEditor.Protocol.csproj` 或 `OcEditor.ModHost.csproj`？

这两个项目已内置于 `windows\shared\`，直接执行 `.\windows\build-windows.ps1` 即可，不需要额外检出 `oceditor-core` 或建立目录联接。

### Android 构建需要本机安装 Gradle 吗？

不需要。仓库已包含 Gradle Wrapper（`android\gradlew`、`android\gradlew.bat` 与 `gradle\wrapper\`），固定使用 Gradle 8.10.2；Android Gradle Plugin 为 8.7.3，Kotlin 为 2.0.21，源码与目标字节码均使用 JDK 17。

### 可以单独运行 `workspace` 吗？

不能直接运行。它导出 `WorkspaceApp`、主题、连接宿主适配、页面与 UI 注册表，供浏览器或桌面宿主挂载；仓库中没有浏览器入口、静态资源服务器或独立构建配置。需要独立网页时，请使用 OCEditor WebUI 或自行在宿主工程中挂载 `@oceditor/workspace`。

### 有 AI 功能吗？

产品本身不提供、也不会加入 AI 功能；开发与贡献时可以使用 AI 工具辅助写代码。

## OCEditor 能做什么

客户端承载的编辑器能力（界面与 WebUI 共用同一套工作台实现）：

- **创作**：工程总览、角色卡与世界百科、关系图谱、时间线、地图、章节化正文写作。
- **资料与检索**：素材/资源管理、批量编辑、全文搜索、引用与关联。
- **保存与同步**：本地数据与远程工程仓库、本机草稿、断线重连、冲突处理与安全凭据存储。
- **版本与恢复**：推送历史、快照、版本回滚与回收站。
- **交换数据**：`.oce` 工程包以及 Markdown、HTML 等格式的导入导出。
- **账号与服务管理**：连接服务、账号登录、管理员页面、角色权限与邀请码流程。
- **模组扩展**：客户端侧的模组安装、校验、隔离运行与扩展页签注册。

两个平台的差异：

- **Windows**：WinUI 3 + WebView2 桌面应用，可连接远程服务，也可启动内置 `oceditor-server.exe` 并把数据保存在本机。
- **Android**：原生 Kotlin/Compose 客户端，连接远程服务，支持离线缓存与本地模组运行，不内置服务端。

## 参与贡献

本项目是开源项目，欢迎提交 Issue 和 PR：

- 问题反馈：<https://github.com/oceditor/oceditor-client/issues>
- 代码贡献：<https://github.com/oceditor/oceditor-client/pulls>

提交 Issue 时请附上客户端版本、Windows 或 Android 版本与设备型号、复现步骤和必要的服务端日志；请勿贴出密码、令牌或私人设定内容。提交 PR 前请先阅读仓库内的 `AGENTS.md`，并说明改动涉及的端（`windows/`、`android/` 或 `workspace/`）。

## 开发与发布

- 推送到 `main` 或提交 PR：自动编译 Windows 客户端与 Android debug APK，并上传构建产物（artifact）。
- 推送 `client-<版本>` 标签（如 `client-0.3.1`）：发布稳定版 Release，包含 Windows x64 安装包、单文件便携版、Android debug APK 及对应的 `.sha256` 文件（Windows 产物均已内置服务端）。
- 客户端发布时优先使用同版本的 `server-<版本>` 标签构建内置服务端（兼容历史 `server-v<版本>` 标签），找不到则使用服务端 `main` 分支。
- `alpha` 分支是独立预发布通道：每次推送会触发 `.github/workflows/client-alpha.yml`，构建 `0.3.1-alpha` 形式的 Windows 安装包、单文件便携版与 Android debug APK（内置服务端来自 `oceditor-server` 的 `alpha` 分支），并更新滚动 tag `alpha` 对应的 prerelease。
- 稳定版与 Alpha 的 Release 正文由 `scripts/changelog.mjs` 生成：优先读取 `CHANGELOG.md` 中对应 tag 的版本段，缺少时按提交自动分组生成。发布稳定版前可执行 `node .\scripts\changelog.mjs --tag client-0.3.2 --write`，按需人工润色后提交，再打稳定 tag。

## 相关仓库

- [oceditor-core](https://github.com/oceditor/oceditor-core)：领域模型、存储接口、导入导出与 OCEditor v2 协议
- [oceditor-server](https://github.com/oceditor/oceditor-server)：账号鉴权、项目同步、管理与备份服务
- [oceditor-webui](https://github.com/oceditor/oceditor-webui)：浏览器端静态工作台
