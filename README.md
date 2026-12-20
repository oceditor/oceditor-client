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

本仓库提供的是源码。Windows 与 Android 客户端需要分别构建；`workspace/` 是供宿主集成的私有工作区包，不是独立的网页应用。

### 准备源码

建议把三个仓库放在同一个父目录中：

```powershell
git clone https://github.com/oceditor/oceditor-core.git
git clone https://github.com/oceditor/oceditor-server.git
git clone https://github.com/oceditor/oceditor-client.git
```

### Windows 桌面端

需要 Windows 10 版本 2004（内部版本 19041）或更高版本、x64 架构和 .NET 8 SDK 或可构建 `net8.0` 的更高版本 SDK。

当前 Windows 工程通过 `..\..\oceditor-core` 引用协议库。直接在独立仓库中构建时，需要先在客户端根目录为相邻的 `oceditor-core` 建立本地目录联接：

```powershell
cd .\oceditor-client
New-Item -ItemType Junction -Path .\oceditor-core -Target ..\oceditor-core
dotnet restore .\windows\OcEditor.Windows\OcEditor.Windows.csproj -p:Platform=x64
dotnet build .\windows\OcEditor.Windows\OcEditor.Windows.csproj -c Release -p:Platform=x64
```

`oceditor-core` 联接仅用于本地解析项目引用，不应提交。Windows 客户端可以连接已经运行的远程服务；若要使用内置服务，请先在同一父目录中构建服务端：

```powershell
cd ..
dotnet build .\oceditor-server\OcEditor.Server.csproj -c Release
$env:OCEDITOR_SERVER_PATH = (Resolve-Path .\oceditor-server\bin\Release\net8.0\oceditor-server.exe).Path
dotnet run --project .\oceditor-client\windows\OcEditor.Windows\OcEditor.Windows.csproj -c Release -p:Platform=x64
```

也可以把 `oceditor-server.exe` 及其依赖放到桌面客户端输出目录的 `server/` 子目录，或用 `OCEDITOR_SERVER_PATH` 指定可执行文件位置。

### Android 客户端

需要 Android SDK Platform 35、JDK 17，以及 Gradle 8.9 或与 Android Gradle Plugin 8.7.3 兼容的版本。仓库当前没有提交 Gradle Wrapper，因此需使用本机已安装的 Gradle，或自行生成 Wrapper：

```powershell
$env:ANDROID_HOME = "C:\Users\<你的用户名>\AppData\Local\Android\Sdk"
cd .\oceditor-client\android
gradle :app:assembleDebug
```

调试 APK 会生成在 `android\app\build\outputs\apk\debug\`。也可以先执行 `gradle wrapper --gradle-version 8.9`，后续改用 `.\gradlew.bat :app:assembleDebug`。

Android 端运行在设备上，不会启动 C# 服务；首次使用时请填写可访问的服务地址，并选择账号、邀请码等登录方式。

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

### 为什么 Android 仓库里没有 `gradlew`？

当前源码导入中没有包含 Gradle Wrapper。可以先用兼容版本的 Gradle 构建，或执行 `gradle wrapper --gradle-version 8.9` 生成 Wrapper。Android Gradle Plugin 为 8.7.3，Kotlin 为 2.0.21，源码与目标字节码均使用 JDK 17。

### Windows 构建提示找不到 `OcEditor.Protocol.csproj` 或 `OcEditor.ModHost.csproj`？

这两个项目位于 `oceditor-core/shared/`。独立克隆客户端后，请按上面的 Windows 步骤建立 `oceditor-client/oceditor-core` 目录联接。若使用目录联接，构建前要确认目标已通过 `git clone` 检出，且构建后不要把该链接加入提交。

### Windows 客户端启动后一直显示服务端未就绪？

桌面端需要找到与当前协议版本匹配的 `oceditor-server`。优先确认 `OCEDITOR_SERVER_PATH` 指向实际生成的 `oceditor-server.exe`，并确认该服务端与相同的 `oceditor-core` 源码一起构建。服务端首次启动会在控制台打印一次性管理员密码；不要关闭控制台或错过该信息。

### 可以单独运行 `workspace` 吗？

不可以直接运行。它导出 `WorkspaceApp`、主题、连接宿主适配、页面与 UI 注册表，供浏览器或桌面宿主挂载。仓库中没有浏览器入口、静态资源服务器或独立构建配置。需要独立网页时，应在宿主工程中安装并渲染 `@oceditor/workspace`，同时配置 `@oceditor/core` 的 workspace 链接和样式入口。

### 为什么填写共享 Token 无法连接新服务端？

共享 `--token` 已移除，回环连接也需要真实账号。空数据库首次启动的服务端会显示管理员用户名、随机密码和仅限回环的一次性引导码；其他设备应使用邀请码创建账号或登录已有账号。

### 安卓端可以连接明文 HTTP/WebSocket 吗？

调试构建和 Android 清单允许明文连接。跨设备或公网部署时，应让服务端启用 TLS，或通过 HTTPS 反向代理提供 `wss://`；不要把 `--allow-insecure` 明文监听暴露到不可信网络。

### 为什么登录后只看到部分页面或管理员入口？

页面和数据操作受账号角色及权限约束。`server_admin` 拥有服务管理权限；普通成员可能看不到用户、角色、备份等管理入口。应由管理员在服务端控制台或管理界面检查角色和权限。
