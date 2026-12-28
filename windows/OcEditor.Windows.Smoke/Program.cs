using System.Diagnostics;
using System.IO.Compression;
using System.Security.Cryptography;
using System.Security.Cryptography.X509Certificates;
using System.Text;
using System.Text.Json;
using OcEditor.ModHost;
using OcEditor.Windows.Models;
using OcEditor.Windows.Services;
using OcEditor.Windows.ViewModels;

namespace OcEditor.Windows.Smoke;

/// <summary>
/// M4 WinUI 宿主回归冒烟：内置服务端、v2 协议、提交/历史/快照/导出、原生权威编辑器与 WASM ABI。
/// 用法：dotnet run --project packages/oceditor-windows/OcEditor.Windows.Smoke -c Release
/// </summary>
internal static class Program
{
    private static int _passed;
    private static int _failed;

    private static async Task<int> Main()
    {
        Console.OutputEncoding = Encoding.UTF8;
        var root = FindRepositoryRoot() ?? throw new InvalidOperationException("无法定位仓库根目录");
        var dataDir = Path.Combine(Path.GetTempPath(), $"oceditor-winui-smoke-{Guid.NewGuid():N}");
        var tlsRoot = Path.Combine(Path.GetTempPath(), $"oceditor-tls-smoke-{Guid.NewGuid():N}");
        ServerProcessManager? tlsServer = null;
        ServerProcessManager? expiredServer = null;
        ServerProcessManager? mismatchServer = null;
        CertificateChallenge? tlsChallenge = null;

        using var server = new ServerProcessManager();
        V2RpcClient? client = null;
        try
        {
            ServerReadyInfo? ready = null;
            await CheckAsync("1. 定位内置 oceditor-server.exe", () =>
            {
                var path = ServerProcessManager.ResolveServerExecutable();
                return Task.FromResult(path is not null && File.Exists(path));
            });
            await CheckAsync("2. 启动内置服务端并读取 OCEditor_READY", async () =>
            {
                ready = await server.StartAsync(dataDir);
                return ready.Port > 0 && !string.IsNullOrEmpty(ready.WsPath);
            });
            if (ready is null) return Finish();

            await CheckAsync("2b. 首启管理员凭据可见且不写入统一日志", () =>
            {
                var admin = server.FirstRunAdmin;
                var logDir = Path.Combine(dataDir, "logs");
                var files = Directory.Exists(logDir) ? Directory.GetFiles(logDir, "*.log") : Array.Empty<string>();
                var log = string.Join("\n", files.Select(path => File.ReadAllText(path)));
                return Task.FromResult(
                    admin is not null &&
                    admin.User.Length > 0 &&
                    admin.Password.Length >= 8 &&
                    files.Length > 0 &&
                    !log.Contains(admin.Password, StringComparison.Ordinal));
            });

            var adminCreds = server.FirstRunAdmin;
            client = new V2RpcClient(new Uri(ready.WsUrl));
            await CheckAsync("3. v2 握手并账号登录（HELLO/HELLO_ACK + 身份权限）", async () =>
            {
                if (adminCreds is null) return false;
                var info = await client.ConnectAsync(adminCreds.User, adminCreds.Password);
                return info.ApiVersion == 2 && !string.IsNullOrEmpty(info.Version) &&
                       info.Identity?.Role == "server_admin" &&
                       info.Identity.Permissions.Count == 27;
            });

            await CheckAsync("4a. 回环未登录被拒绝（不再免鉴权）", async () =>
            {
                if (adminCreds is null) return false;
                var second = new V2RpcClient(new Uri(ready.WsUrl));
                using var timeout = new CancellationTokenSource(TimeSpan.FromSeconds(5));
                try
                {
                    await second.ConnectAsync(null, null, timeout.Token);
                    return false;
                }
                catch (RpcException error)
                {
                    return error.Code == "credentials_required" || error.Code == "unauthorized";
                }
                finally
                {
                    await second.DisposeAsync();
                }
            });

            await CheckAsync("4b. 回环用首启管理员账号密码登录成功且 whoami 一致", async () =>
            {
                if (adminCreds is null) return false;
                var second = new V2RpcClient(new Uri(ready.WsUrl));
                try
                {
                    var info = await second.ConnectAsync(adminCreds.User, adminCreds.Password);
                    var who = await second.CallMapAsync("auth.whoami");
                    return info.ApiVersion == 2 &&
                           info.Identity?.Role == "server_admin" &&
                           info.Identity.Permissions.Count == 27 &&
                           Oc.Str(who, "username") == adminCreds.User &&
                           Oc.Str(who, "role") == "server_admin" &&
                           Oc.Strings(who, "permissions").Count == 27;
                }
                finally
                {
                    await second.DisposeAsync();
                }
            });

            await CheckAsync("4c. admin 内置种子：27 个权限标识与 4 个内置角色", async () =>
            {
                var status = await client.CallMapAsync("admin.status");
                var perms = await client.CallMapAsync("admin.permissions.list");
                var roles = await client.CallMapAsync("admin.roles.list");
                return Oc.Str(status, "version").Length > 0 &&
                       Oc.Maps(perms, "catalog").Count == 27 &&
                       Oc.Maps(roles, "roles").Count == 4;
            });

            await CheckAsync("4d. 管理员用户 CRUD 与重置密码", async () =>
            {
                var created = await client.CallMapAsync("admin.users.create", Map(
                    ("name", "smoke_temp"), ("displayName", "临时"), ("password", "temp-pass-123"), ("role", "member")));
                var id = Oc.Str(created, "id");
                if (string.IsNullOrEmpty(id)) return false;
                var updated = await client.CallMapAsync("admin.users.update", Map(
                    ("id", id), ("displayName", "临时2"), ("disabled", true)));
                if (!Oc.Bool(updated, "disabled")) return false;
                await client.CallMapAsync("admin.users.setPassword", Map(
                    ("id", id), ("newPassword", "temp-pass-456")));
                var list = await client.CallMapAsync("admin.users.list");
                var found = Oc.Maps(list, "users").Any(u =>
                    Oc.Str(u, "id") == id && Oc.Str(u, "displayName") == "临时2" && Oc.Bool(u, "disabled"));
                await client.CallMapAsync("admin.users.delete", Map(("id", id)));
                var after = await client.CallMapAsync("admin.users.list");
                return found && !Oc.Maps(after, "users").Any(u => Oc.Str(u, "id") == id);
            });

            await CheckAsync("4e. 权限标识与角色 CRUD（非法权限码报错）", async () =>
            {
                var perm = await client.CallMapAsync("admin.permissions.create", Map(
                    ("code", "custom.smoke.read"), ("name", "冒烟权限"), ("group", "smoke")));
                var code = Oc.Str(perm, "code");
                var badPermission = false;
                try
                {
                    await client.CallMapAsync("admin.roles.create", Map(
                        ("key", "custom_smoke"), ("name", "冒烟角色"),
                        ("permissions", new List<object?> { "server.users.read", "no.such.perm" })));
                }
                catch (RpcException error)
                {
                    badPermission = error.Code == "invalid_request";
                }
                var role = await client.CallMapAsync("admin.roles.create", Map(
                    ("key", "custom_smoke"), ("name", "冒烟角色"),
                    ("permissions", new List<object?> { "custom.smoke.read" })));
                var updated = await client.CallMapAsync("admin.roles.update", Map(
                    ("key", "custom_smoke"),
                    ("permissions", new List<object?> { "server.users.read" })));
                await client.CallMapAsync("admin.roles.delete", Map(("key", "custom_smoke")));
                await client.CallMapAsync("admin.permissions.delete", Map(("code", "custom.smoke.read")));
                return badPermission && code == "custom.smoke.read" &&
                       Oc.Strings(role, "permissions").Contains("custom.smoke.read") &&
                       Oc.Strings(updated, "permissions").Contains("server.users.read");
            });

            await CheckAsync("4f. 邀请码创建 / 列表 / 撤销", async () =>
            {
                var created = await client.CallMapAsync("admin.invites.create", Map(("role", "member"), ("ttlHours", 24L)));
                var invite = Oc.Map(created, "invite");
                var token = Oc.Str(created, "token");
                var id = invite is null ? string.Empty : Oc.Str(invite, "id");
                var list = await client.CallMapAsync("admin.invites.list");
                var listed = Oc.Maps(list, "invites").Any(item => Oc.Str(item, "id") == id && Oc.Bool(item, "active"));
                await client.CallMapAsync("admin.invites.revoke", Map(("id", id)));
                var after = await client.CallMapAsync("admin.invites.list");
                return token.StartsWith("oci_", StringComparison.Ordinal) && listed &&
                       Oc.Maps(after, "invites").Any(item => Oc.Str(item, "id") == id && !Oc.Bool(item, "active"));
            });

            await CheckAsync("4g. 备份创建 / 列表 / 删除（RPC）", async () =>
            {
                var created = await client.CallMapAsync("backups.create", Map(("label", "smoke")));
                var id = Oc.Str(created, "id");
                var list = await client.CallMapAsync("backups.list");
                var listed = Oc.Maps(list, "backups").Any(item => Oc.Str(item, "id") == id);
                await client.CallMapAsync("backups.delete", Map(("id", id)));
                var after = await client.CallMapAsync("backups.list");
                return !string.IsNullOrEmpty(id) && listed &&
                       !Oc.Maps(after, "backups").Any(item => Oc.Str(item, "id") == id);
            });

            await CheckAsync("4h. 普通成员调用管理与运维 op 返回 forbidden(26)", async () =>
            {
                var created = await client.CallMapAsync("admin.users.create", Map(
                    ("name", "smoke_member"), ("displayName", "成员"), ("password", "member-pass-123"), ("role", "member")));
                var memberId = Oc.Str(created, "id");
                var memberClient = new V2RpcClient(new Uri(ready.WsUrl));
                try
                {
                    await memberClient.ConnectAsync("smoke_member", "member-pass-123");
                    var who = await memberClient.CallMapAsync("auth.whoami");
                    var permissionsEmpty = Oc.Strings(who, "permissions").Count == 0;
                    var usersForbidden = false;
                    var backupsForbidden = false;
                    var repairForbidden = false;
                    try { await memberClient.CallMapAsync("admin.users.list"); }
                    catch (RpcException error) { usersForbidden = error.Code == "forbidden" && error.StatusCode == 26; }
                    try { await memberClient.CallMapAsync("backups.list"); }
                    catch (RpcException error) { backupsForbidden = error.Code == "forbidden" && error.StatusCode == 26; }
                    try
                    {
                        await memberClient.CallMapAsync("maintenance.repair", Map(("projectId", "x"), ("safeOnly", true)));
                    }
                    catch (RpcException error) { repairForbidden = error.Code == "forbidden"; }
                    return permissionsEmpty && usersForbidden && backupsForbidden && repairForbidden;
                }
                finally
                {
                    await memberClient.DisposeAsync();
                    if (!string.IsNullOrEmpty(memberId))
                        await client.CallMapAsync("admin.users.delete", Map(("id", memberId)));
                }
            });

            var repository = new WorkspaceRepository(client);
            string projectId = string.Empty;
            await CheckAsync("5. projects.list 可用", async () =>
            {
                var list = await repository.ListProjectsAsync();
                return list is not null;
            });
            await CheckAsync("6. projects.create", async () =>
            {
                var meta = await repository.CreateProjectAsync("冒烟工程", "M4 regression");
                projectId = meta.Id;
                return meta.Revision == 1;
            });
            await CheckAsync("7. projects.get 与实体容器", async () =>
            {
                var project = await repository.LoadProjectAsync(projectId);
                return project.Revision == 1 && project.Documents.Count == 0 && project.Characters.Count == 0;
            });

            var document = BuildDocument("doc_smoke", "第一章", "初始正文");
            var put = new Dictionary<string, object?>(StringComparer.Ordinal)
            {
                ["kind"] = "document",
                ["entity"] = document
            };
            await CheckAsync("8. commit.create 提交文档", async () =>
            {
                var result = await repository.CommitAsync(projectId, 1, new[] { put }, label: "首稿");
                return Oc.Long(result, "revision") == 2;
            });

            await CheckAsync("9. revision 单调递增", async () =>
            {
                document["contentText"] = "第二版正文";
                document["wordCount"] = 5L;
                var result = await repository.CommitAsync(projectId, 2, new[] { put }, label: "二稿");
                return Oc.Long(result, "revision") == 3;
            });

            await CheckAsync("10. history.list 返回提交且按新到旧", async () =>
            {
                var history = await repository.ListHistoryAsync(projectId, 20);
                return history.Count >= 2 && Oc.Long(history[0], "revision") >= Oc.Long(history[^1], "revision");
            });

            await CheckAsync("11. branches.list 含默认分支", async () =>
            {
                var branches = await repository.ListBranchesAsync(projectId);
                return branches.Count >= 1;
            });

            await CheckAsync("12. snapshots.create", async () =>
            {
                var snapshot = await repository.CreateSnapshotAsync(projectId, "冒烟快照");
                return !string.IsNullOrEmpty(Oc.Str(snapshot, "id")) || !string.IsNullOrEmpty(Oc.Str(snapshot, "label"));
            });

            await CheckAsync("13. snapshots.list", async () =>
            {
                var snapshots = await repository.ListSnapshotsAsync(projectId);
                return snapshots.Count >= 1;
            });

            await CheckAsync("14. export json 二进制下载", async () =>
            {
                var binary = await repository.ExportAsync(projectId, "json");
                return binary.Bytes.Length > 0 && binary.Filename.EndsWith(".json", StringComparison.OrdinalIgnoreCase);
            });
            await CheckAsync("15. export markdown", async () =>
            {
                var binary = await repository.ExportAsync(projectId, "md");
                return binary.Bytes.Length > 0;
            });
            await CheckAsync("16. export html", async () =>
            {
                var binary = await repository.ExportAsync(projectId, "html");
                return binary.Bytes.Length > 0;
            });
            await CheckAsync("17. export oce 工程包", async () =>
            {
                var binary = await repository.ExportAsync(projectId, "oce");
                return binary.Bytes.Length > 0 && binary.Bytes[0] == (byte)'P' && binary.Bytes[1] == (byte)'K';
            });

            await CheckAsync("18. 过期 baseRevision → revision_conflict", async () =>
            {
                try
                {
                    await repository.CommitAsync(projectId, 1, new[] { put });
                    return false;
                }
                catch (RpcException error)
                {
                    return error.IsRevisionConflict;
                }
            });

            var project = await repository.LoadProjectAsync(projectId);
            var editor = new EditorViewModel(() => project, _ => Task.CompletedTask,
                loaded =>
                {
                    project = loaded;
                    return Task.CompletedTask;
                });
            editor.AttachRepository(repository);
            editor.Load(project);

            await CheckAsync("19. 原生权威编辑器应用意图并过滤重复 txId", () =>
            {
                var docJson = "{\"type\":\"doc\",\"content\":[{\"type\":\"paragraph\",\"content\":[{\"type\":\"text\",\"text\":\"你好 world\"}]}]}";
                var first = editor.ApplyReplace(9001, project.Revision, docJson, "你好 world");
                var duplicate = editor.ApplyReplace(9001, project.Revision, docJson, "你好 world");
                return Task.FromResult(first && !duplicate && editor.WordCount == 3 && editor.IsDirty);
            });

            await CheckAsync("20. 原生 undo/redo", () =>
            {
                var undo = editor.UndoState();
                var afterUndo = editor.Text;
                var redo = editor.RedoState();
                return Task.FromResult(undo is not null && redo is not null &&
                                       afterUndo != editor.Text && editor.Text.Contains("你好 world"));
            });

            await CheckAsync("21. 编辑器保存提交并推进 revision", async () =>
            {
                var saved = await editor.SaveAsync(true);
                var reloaded = await repository.LoadProjectAsync(projectId);
                return saved && reloaded.Revision == 4 && reloaded.Documents.Count == 1;
            });

            await CheckAsync("22. 连续保存使用新 revision（无假冲突）", async () =>
            {
                var docJson = "{\"type\":\"doc\",\"content\":[{\"type\":\"paragraph\",\"content\":[{\"type\":\"text\",\"text\":\"第三版\"}]}]}";
                editor.ApplyReplace(9002, project.Revision, docJson, "第三版");
                var saved = await editor.SaveAsync(true);
                var reloaded = await repository.LoadProjectAsync(projectId);
                return saved && reloaded.Revision == 5;
            });

            var abiSmoke = Path.Combine(root, "mods", "abi", "abi_smoke.wasm");
            await CheckAsync("23. abi_smoke.wasm 在 WinUI 宿主(Wasmtime)载入", () =>
            {
                if (!File.Exists(abiSmoke)) return Task.FromResult(false);
                using var host = WasmModHost.Load(File.ReadAllBytes(abiSmoke), new ModHostOptions
                {
                    Granted = Array.Empty<CapabilityName>()
                });
                var version = host.AbiVersion;
                var ret = host.Start(Encoding.UTF8.GetBytes("{}"));
                return Task.FromResult(version == 1 && ret >= 0);
            });

            var examplePackage = Path.Combine(root, "mods", "examples", "dist", "example.notes-plus-1.0.0.ocmod");
            await CheckAsync("24. .ocmod 包路径/ABI/入口哈希约束", () =>
            {
                if (!File.Exists(examplePackage)) return Task.FromResult(false);
                using var archive = ZipFile.OpenRead(examplePackage);
                foreach (var entry in archive.Entries)
                {
                    if (entry.FullName.StartsWith('/') || entry.FullName.Contains("..") || entry.FullName.Contains('\\'))
                        return Task.FromResult(false);
                }
                var manifestEntry = archive.GetEntry("manifest.json");
                if (manifestEntry is null) return Task.FromResult(false);
                using var reader = new StreamReader(manifestEntry.Open(), Encoding.UTF8);
                using var manifest = JsonDocument.Parse(reader.ReadToEnd());
                var abi = manifest.RootElement.GetProperty("abiMajor").GetInt32();
                var wasmName = manifest.RootElement.GetProperty("entry").GetProperty("wasm").GetString() ?? string.Empty;
                var expected = manifest.RootElement.GetProperty("entry").GetProperty("sha256").GetString() ?? string.Empty;
                var wasmEntry = archive.GetEntry(wasmName);
                if (wasmEntry is null) return Task.FromResult(false);
                using var wasmStream = wasmEntry.Open();
                using var buffer = new MemoryStream();
                wasmStream.CopyTo(buffer);
                var hash = Convert.ToHexString(SHA256.HashData(buffer.ToArray())).ToLowerInvariant();
                return Task.FromResult(abi == 1 && hash == expected);
            });

            // ---------------------------------------------------------- TLS 证书信任
            var validCert = WriteSelfSignedPem(
                Path.Combine(tlsRoot, "valid"), "localhost",
                DateTimeOffset.Now.AddDays(-1), DateTimeOffset.Now.AddDays(30), includeLoopback: true);
            tlsServer = new ServerProcessManager();
            ServerReadyInfo? tlsReady = null;
            await CheckAsync("25. 指定自签证书启动服务端并输出 tls=true", async () =>
            {
                tlsReady = await tlsServer.StartAsync(Path.Combine(tlsRoot, "valid-data"),
                    new[] { "--tls-cert", validCert.CertPath, "--tls-key", validCert.KeyPath });
                return tlsReady.Tls && tlsReady.WsUrl.StartsWith("wss://", StringComparison.OrdinalIgnoreCase);
            });
            if (tlsReady is null) return Finish();

            await CheckAsync("26. 首次连接自签证书产生可持久信任挑战", async () =>
            {
                var policy = new ServerCertificatePolicy(true, Array.Empty<TrustedCertificateEntry>(), "127.0.0.1");
                var probe = new V2RpcClient(new Uri(tlsReady.WsUrl), policy);
                try
                {
                    await probe.ConnectAsync();
                    return false;
                }
                catch (TlsTrustRequiredException error)
                {
                    tlsChallenge = error.Challenge;
                    return error.Challenge.CanPersistTrust && error.Challenge.SelfSigned;
                }
                finally
                {
                    await probe.DisposeAsync();
                }
            });

            await CheckAsync("27. 仅本次放行可建立连接（仍需账号登录）", async () =>
            {
                if (tlsChallenge is null) return false;
                var tlsAdmin = tlsServer.FirstRunAdmin;
                if (tlsAdmin is null) return false;
                var policy = new ServerCertificatePolicy(true,
                    Array.Empty<TrustedCertificateEntry>(), "127.0.0.1", tlsChallenge.Thumbprint);
                var probe = new V2RpcClient(new Uri(tlsReady.WsUrl), policy);
                try
                {
                    var info = await probe.ConnectAsync(tlsAdmin.User, tlsAdmin.Password);
                    return info.ApiVersion == 2 && info.Identity?.Role == "server_admin";
                }
                finally
                {
                    await probe.DisposeAsync();
                }
            });

            await CheckAsync("28. 证书写入信任列表后可直接连接（仍需账号登录）", async () =>
            {
                if (tlsChallenge is null) return false;
                var tlsAdmin = tlsServer.FirstRunAdmin;
                if (tlsAdmin is null) return false;
                var settings = new SecuritySettings(Path.Combine(tlsRoot, "security.json"));
                if (!settings.Trust(tlsChallenge)) return false;
                if (settings.Snapshot().Count != 1) return false;
                var policy = new ServerCertificatePolicy(true, settings.Snapshot(), "127.0.0.1");
                var probe = new V2RpcClient(new Uri(tlsReady.WsUrl), policy);
                try
                {
                    var info = await probe.ConnectAsync(tlsAdmin.User, tlsAdmin.Password);
                    return info.ApiVersion == 2 && info.Identity?.Role == "server_admin";
                }
                finally
                {
                    await probe.DisposeAsync();
                }
            });

            await CheckAsync("29. 开发者模式关闭时拒绝连接且不生成挑战", async () =>
            {
                var policy = new ServerCertificatePolicy(false, Array.Empty<TrustedCertificateEntry>(), "127.0.0.1");
                var probe = new V2RpcClient(new Uri(tlsReady.WsUrl), policy);
                try
                {
                    await probe.ConnectAsync();
                    return false;
                }
                catch (TlsCertificateRejectedException)
                {
                    return policy.LastChallenge is null;
                }
                finally
                {
                    await probe.DisposeAsync();
                }
            });

            var expiredCert = WriteSelfSignedPem(
                Path.Combine(tlsRoot, "expired"), "localhost",
                DateTimeOffset.Now.AddDays(-30), DateTimeOffset.Now.AddDays(-1), includeLoopback: true);
            expiredServer = new ServerProcessManager();
            ServerReadyInfo? expiredReady = null;
            await CheckAsync("30. 过期证书仍可作为 TLS 服务端启动", async () =>
            {
                expiredReady = await expiredServer.StartAsync(Path.Combine(tlsRoot, "expired-data"),
                    new[] { "--tls-cert", expiredCert.CertPath, "--tls-key", expiredCert.KeyPath });
                return expiredReady.Tls;
            });

            await CheckAsync("31. 过期证书不可持久信任，仅本次可连", async () =>
            {
                if (expiredReady is null) return false;
                var policy = new ServerCertificatePolicy(true, Array.Empty<TrustedCertificateEntry>(), "127.0.0.1");
                var probe = new V2RpcClient(new Uri(expiredReady.WsUrl), policy);
                CertificateChallenge? expired = null;
                try
                {
                    await probe.ConnectAsync();
                    return false;
                }
                catch (TlsTrustRequiredException error)
                {
                    expired = error.Challenge;
                }
                finally
                {
                    await probe.DisposeAsync();
                }
                if (expired is null || !expired.IsExpired || expired.CanPersistTrust) return false;
                var expiredAdmin = expiredServer.FirstRunAdmin;
                if (expiredAdmin is null) return false;
                var settings = new SecuritySettings(Path.Combine(tlsRoot, "expired-security.json"));
                if (settings.Trust(expired) || settings.Snapshot().Count != 0) return false;
                var overridePolicy = new ServerCertificatePolicy(true,
                    Array.Empty<TrustedCertificateEntry>(), "127.0.0.1", expired.Thumbprint);
                var retry = new V2RpcClient(new Uri(expiredReady.WsUrl), overridePolicy);
                try
                {
                    var info = await retry.ConnectAsync(expiredAdmin.User, expiredAdmin.Password);
                    return info.ApiVersion == 2;
                }
                finally
                {
                    await retry.DisposeAsync();
                }
            });

            var mismatchCert = WriteSelfSignedPem(
                Path.Combine(tlsRoot, "mismatch"), "wrong.example",
                DateTimeOffset.Now.AddDays(-1), DateTimeOffset.Now.AddDays(30), includeLoopback: false);
            mismatchServer = new ServerProcessManager();
            ServerReadyInfo? mismatchReady = null;
            await CheckAsync("32. 主机名不匹配的证书只能仅本次放行", async () =>
            {
                mismatchReady = await mismatchServer.StartAsync(Path.Combine(tlsRoot, "mismatch-data"),
                    new[] { "--tls-cert", mismatchCert.CertPath, "--tls-key", mismatchCert.KeyPath });
                var policy = new ServerCertificatePolicy(true, Array.Empty<TrustedCertificateEntry>(), "127.0.0.1");
                var probe = new V2RpcClient(new Uri(mismatchReady.WsUrl), policy);
                try
                {
                    await probe.ConnectAsync();
                    return false;
                }
                catch (TlsTrustRequiredException error)
                {
                    return error.Challenge.HostMismatch && !error.Challenge.CanPersistTrust;
                }
                finally
                {
                    await probe.DisposeAsync();
                }
            });
        }
        catch (Exception error)
        {
            Console.WriteLine($"FATAL: {error}");
            _failed++;
        }
        finally
        {
            if (client is not null) await client.DisposeAsync();
            server.Stop();
            tlsServer?.Dispose();
            expiredServer?.Dispose();
            mismatchServer?.Dispose();
            try
            {
                if (Directory.Exists(dataDir)) Directory.Delete(dataDir, true);
                if (Directory.Exists(tlsRoot)) Directory.Delete(tlsRoot, true);
            }
            catch
            {
                // 忽略清理失败
            }
        }

        return Finish();
    }

    private static Dictionary<string, object?> Map(params (string Key, object? Value)[] pairs)
    {
        var map = new Dictionary<string, object?>(StringComparer.Ordinal);
        foreach (var (key, value) in pairs) map[key] = value;
        return map;
    }

    private static Dictionary<string, object?> BuildDocument(string id, string title, string text) => new(StringComparer.Ordinal)
    {
        ["id"] = id,
        ["title"] = title,
        ["order"] = 0L,
        ["content"] = new Dictionary<string, object?>(StringComparer.Ordinal)
        {
            ["type"] = "doc",
            ["content"] = new List<object?>
            {
                new Dictionary<string, object?>(StringComparer.Ordinal)
                {
                    ["type"] = "paragraph",
                    ["content"] = new List<object?>
                    {
                        new Dictionary<string, object?>(StringComparer.Ordinal)
                        {
                            ["type"] = "text",
                            ["text"] = text
                        }
                    }
                }
            }
        },
        ["contentText"] = text,
        ["wordCount"] = (long)text.Length,
        ["status"] = "draft",
        ["tags"] = new List<object?>(),
        ["entityRefs"] = new List<object?>(),
        ["summary"] = string.Empty,
        ["createdAt"] = "2026-01-01T00:00:00.000Z",
        ["updatedAt"] = "2026-01-01T00:00:00.000Z",
        ["revision"] = 1L
    };

    private static async Task CheckAsync(string name, Func<Task<bool>> action)
    {
        try
        {
            var ok = await action();
            if (ok)
            {
                _passed++;
                Console.WriteLine($"PASS  {name}");
            }
            else
            {
                _failed++;
                Console.WriteLine($"FAIL  {name}");
            }
        }
        catch (Exception error)
        {
            _failed++;
            Console.WriteLine($"FAIL  {name} → {error.GetType().Name}: {error.Message}");
        }
    }

    private static int Finish()
    {
        Console.WriteLine();
        Console.WriteLine($"结果：{_passed} 通过 / {_failed} 失败");
        return _failed == 0 ? 0 : 1;
    }

    private static (string CertPath, string KeyPath, string Thumbprint) WriteSelfSignedPem(
        string directory, string host, DateTimeOffset notBefore, DateTimeOffset notAfter, bool includeLoopback)
    {
        Directory.CreateDirectory(directory);
        using var rsa = RSA.Create(2048);
        var request = new CertificateRequest($"CN={host}", rsa, HashAlgorithmName.SHA256, RSASignaturePadding.Pkcs1);
        request.CertificateExtensions.Add(new X509BasicConstraintsExtension(true, false, 0, true));
        request.CertificateExtensions.Add(new X509KeyUsageExtension(
            X509KeyUsageFlags.DigitalSignature | X509KeyUsageFlags.KeyEncipherment, true));
        request.CertificateExtensions.Add(new X509EnhancedKeyUsageExtension(
            new OidCollection { new("1.3.6.1.5.5.7.3.1") }, false));
        var names = new SubjectAlternativeNameBuilder();
        names.AddDnsName(host);
        if (includeLoopback) names.AddIpAddress(System.Net.IPAddress.Loopback);
        request.CertificateExtensions.Add(names.Build());
        using var certificate = request.CreateSelfSigned(notBefore, notAfter);
        var certPath = Path.Combine(directory, "cert.pem");
        var keyPath = Path.Combine(directory, "key.pem");
        File.WriteAllText(certPath, certificate.ExportCertificatePem());
        File.WriteAllText(keyPath, rsa.ExportPkcs8PrivateKeyPem());
        return (certPath, keyPath, Convert.ToHexString(SHA256.HashData(certificate.RawData)));
    }

    private static string? FindRepositoryRoot()
    {
        var directory = new DirectoryInfo(AppContext.BaseDirectory);
        for (var depth = 0; depth < 10 && directory is not null; depth++)
        {
            if (File.Exists(Path.Combine(directory.FullName, "pnpm-workspace.yaml")) &&
                (Directory.Exists(Path.Combine(directory.FullName, "protocol")) ||
                 Directory.Exists(Path.Combine(directory.FullName, "packages", "oceditor-core", "protocol"))))
            {
                return directory.FullName;
            }
            directory = directory.Parent;
        }
        return null;
    }
}
