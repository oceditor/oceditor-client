# OCEditor Client

OCEditor Client 是 OCEditor 的多端客户端源码仓库，提供 Windows 桌面端、Android 原生端，以及由不同宿主复用的 React 工作台界面。

相关仓库：

- [oceditor-core](https://github.com/oceditor/oceditor-core)：领域模型、存储接口、导入导出与 OCEditor v2 协议
- [oceditor-server](https://github.com/oceditor/oceditor-server)：账号鉴权、项目同步、管理与备份服务

## 简介

OCEditor 是面向世界设定、角色、地图、时间线和长篇文档创作的工程编辑器。客户端负责展示工程数据、编辑内容、处理本地草稿与连接状态，并通过 WebSocket 与服务端同步。

当前仓库包含三个部分：

| 目录 | 技术栈 | 用途 |
| --- | --- | --- |
| `windows/` | C#、WinUI 3、WebView2 | Windows 10/11 x64 桌面客户端，可连接远程服务，也可启动内置服务端 |
| `android/` | Kotlin、Jetpack Compose | Android 8.0 及以上的原生客户端，支持连接、离线缓存和本地模组运行 |
| `workspace/` | React 19、TypeScript、Zustand | 浏览器和桌面宿主可复用的工作台页面、组件、状态与数据访问层 |

主要功能包括：

- 工程总览、文档写作、世界观、角色、地图、时间线、关系图、版本与回收站；
- 资源管理、批量编辑、全文搜索、引用与关联、导入和导出；
- 本地数据与远程工程仓库、断线重连、冲突处理和安全凭据存储；
- 服务连接、账号登录、管理员页面、角色权限和邀请码流程；
- 客户端侧的模组安装、校验、隔离运行与扩展页签注册。

## 安装

本仓库提供的是源码，前端编译所需的共享 C# 项目已内置于仓库，无需额外检出其他仓库。Windows 与 Android 客户端需要分别构建；`workspace/` 是供宿主集成的私有工作区包，不是独立的网页应用。

### 准备源码

```powershell
git clone https://github.com/oceditor/oceditor-client.git
cd .\oceditor-client
```

Windows 客户端可以直接连接远程服务；如果需要内置服务端，另行克隆 `oceditor-server` 到相邻目录即可（也可以直接下载 Release 中已内置 server 的 Windows 压缩包）：

```powershell
cd ..
git clone https://github.com/oceditor/oceditor-server.git
```

### Windows 桌面端

需要 Windows 10 版本 2004（内部版本 19041）或更高版本、x64 架构和 .NET 8 SDK 或可构建 `net8.0` 的更高版本 SDK。

协议库与模组宿主已内置于 `windows\shared\`，直接执行一键构建脚本即可（输出到 `windows\dist\client-win-x64\`）：

```powershell
.\windows\build-windows.ps1
```

如果同级目录存在 `oceditor-server` 仓库，脚本会自动构建并打包内置 server；也可以用 `-ServerDir` 指定已发布的 `oceditor-server.exe` 所在目录：

```powershell
.\windows\build-windows.ps1 -ServerDir ..\oceditor-server\dist\server
```

没有内置 server 时，客户端仍可连接远程服务；运行时可设置 `OCEDITOR_SERVER_PATH` 指定 `oceditor-server.exe`，或把 server 文件放入应用目录的 `server/` 子目录。

### Android 客户端

需要 Android SDK Platform 35 与 JDK 17。仓库已包含 Gradle Wrapper，无需本机安装 Gradle：

```powershell
$env:ANDROID_HOME = "C:\Users\<你的用户名>\AppData\Local\Android\Sdk"
cd .\android
.\gradlew.bat :app:assembleDebug
```

调试 APK 会生成在 `android\app\build\outputs\apk\debug\app-debug.apk`。首次执行 Wrapper 会自动下载 Gradle 8.10.2。

Android 端运行在设备上，不会启动 C# 服务；首次使用时请填写可访问的服务地址，并选择账号、邀请码等登录方式。

### GitHub Actions 与发布

- 推送到 `main` 或提交 PR：自动编译 Windows 客户端与 Android debug APK，并上传构建产物（artifact）供下载；
- 推送 `client-v*` 标签（例如 `client-v0.3.1`）：自动编译并发布稳定版 Release，包含：
  - Windows x64 自包含压缩包（已内置 `oceditor-server.exe`，解压即可运行）；
  - Android debug APK（仓库不含签名密钥，因此只发布 debug 版本）；
  - 对应的 `.sha256` 校验文件。
- 客户端发布时优先使用同版本的 `server-v<版本>` 标签构建内置 server，找不到则使用服务端 `main` 分支。
- `alpha` 分支是独立预发布通道：每次推送到 `alpha` 会触发 `.github/workflows/client-alpha.yml`，构建 `0.3.1-alpha` 形式的 Windows 压缩包与 Android debug APK（内置 server 来自 `oceditor-server` 的 `alpha` 分支），强制覆盖滚动 tag `alpha` 并更新对应的 prerelease 资产。
- 稳定版与 Alpha 的 Release 正文由 `scripts/changelog.mjs` 生成：脚本优先读取 `CHANGELOG.md` 中对应 tag 的版本段，缺少时按提交自动分组生成。发布稳定版前可执行 `node scripts/changelog.mjs --tag client-v0.3.2 --write`，按需人工润色后提交，再打稳定 tag。

### 共享 workspace

`workspace/package.json` 声明了对 `@oceditor/core` 的 `workspace:*` 依赖。该目录需要作为包含 `core`、`client` 等工作区包的父级 pnpm workspace 的一部分使用，或者由宿主项目提供等价的包解析与构建配置。

工作区开发时可执行：

```powershell
pnpm install
pnpm --filter @oceditor/workspace typecheck
pnpm --filter @oceditor/workspace test
```

当前仓库没有包含独立的网页宿主、`pnpm-workspace.yaml` 或锁文件，因此在 `workspace/` 目录中直接运行 `pnpm install` 不能得到完整的可运行网站。

## 常见问题

### 为什么 Android 构建不需要本机安装 Gradle？

仓库已包含 Gradle Wrapper（`android\gradlew`、`android\gradlew.bat` 与 `gradle\wrapper\`），会固定使用 Gradle 8.10.2。Android Gradle Plugin 为 8.7.3，Kotlin 为 2.0.21，源码与目标字节码均使用 JDK 17。首次执行会自动下载 Gradle 发行包。

### Windows 构建提示找不到 `OcEditor.Protocol.csproj` 或 `OcEditor.ModHost.csproj`？

这两个项目已内置于 `windows\shared\`，直接执行 `.\windows\build-windows.ps1` 即可，不需要额外检出 `oceditor-core` 或建立目录联接。

### Windows 客户端启动后一直显示服务端未就绪？

从 Release 下载的 Windows 压缩包已内置 `oceditor-server.exe`（位于应用目录的 `server\` 子目录）。如果自行编译且未打包内置 server，请确认 `OCEDITOR_SERVER_PATH` 指向实际生成的 `oceditor-server.exe`，或把 server 文件放入应用目录的 `server\` 子目录。服务端首次启动会在控制台打印一次性管理员密码；不要关闭控制台或错过该信息。

### 可以单独运行 `workspace` 吗？

不可以直接运行。它导出 `WorkspaceApp`、主题、连接宿主适配、页面与 UI 注册表，供浏览器或桌面宿主挂载。仓库中没有浏览器入口、静态资源服务器或独立构建配置。需要独立网页时，应在宿主工程中安装并渲染 `@oceditor/workspace`，同时配置 `@oceditor/core` 的 workspace 链接和样式入口。

### 为什么填写共享 Token 无法连接新服务端？

共享 `--token` 已移除，回环连接也需要真实账号。空数据库首次启动的服务端会显示管理员用户名、随机密码和仅限回环的一次性引导码；其他设备应使用邀请码创建账号或登录已有账号。

### 安卓端可以连接明文 HTTP/WebSocket 吗？

调试构建和 Android 清单允许明文连接。跨设备或公网部署时，应让服务端启用 TLS，或通过 HTTPS 反向代理提供 `wss://`；不要把 `--allow-insecure` 明文监听暴露到不可信网络。

### 为什么登录后只看到部分页面或管理员入口？

页面和数据操作受账号角色及权限约束。`server_admin` 拥有服务管理权限；普通成员可能看不到用户、角色、备份等管理入口。应由管理员在服务端控制台或管理界面检查角色和权限。
