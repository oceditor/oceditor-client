using System.IO.Compression;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using OcEditor.ModHost;
using OcEditor.Protocol.Generated;
using OcEditor.Windows.Models;

namespace OcEditor.Windows.Services;

/// <summary>
/// .ocmod 模组管理：解压防护、清单校验、安装记录、开发者签名策略与 Wasmtime 生命周期。
/// 与 webui/android 共用同一份 .ocmod 与 mod-abi。
/// </summary>
public sealed class ModService : IDisposable
{
    private const long MaxCompressedBytes = 16L * 1024 * 1024;
    private const long MaxTotalBytes = 32L * 1024 * 1024;
    private const long MaxRatio = 100;
    private const int MaxFiles = 256;

    private static readonly HashSet<string> AllowedCapabilities = new(StringComparer.Ordinal)
    {
        "repoRead", "repoWrite", "entity", "hooks", "search", "assets",
        "export", "ui", "theme", "storage", "notify", "modData"
    };

    private readonly string _root;
    private readonly string _registryPath;
    private readonly Dictionary<string, WasmModHost> _hosts = new(StringComparer.Ordinal);
    private readonly Dictionary<string, ModInfo> _mods = new(StringComparer.Ordinal);

    public IReadOnlyCollection<ModInfo> Mods => _mods.Values;
    public bool DeveloperMode { get; set; } = true;
    public event Action<string>? Log;

    public ModService(string? root = null)
    {
        _root = root ?? Path.Combine(
            Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData),
            "OCEditor", "mods");
        _registryPath = Path.Combine(_root, "registry.json");
        Directory.CreateDirectory(_root);
    }

    public void LoadInstalled()
    {
        _mods.Clear();
        if (!File.Exists(_registryPath)) return;
        try
        {
            using var document = JsonDocument.Parse(File.ReadAllText(_registryPath));
            if (!document.RootElement.TryGetProperty("mods", out var list) || list.ValueKind != JsonValueKind.Array) return;
            foreach (var item in list.EnumerateArray())
            {
                var record = ParseRecord(item);
                if (record is null) continue;
                _mods[record.Id] = record;
            }
        }
        catch (Exception error)
        {
            Log?.Invoke($"读取模组注册表失败：{error.Message}");
        }
    }

    /// <summary>安装 .ocmod：返回安装记录；失败抛出 InvalidDataException（含原因）。</summary>
    public async Task<ModInfo> InstallAsync(string packagePath, CancellationToken cancellationToken = default)
    {
        var bytes = await File.ReadAllBytesAsync(packagePath, cancellationToken);
        var info = await InspectAsync(bytes, cancellationToken);
        var target = Path.Combine(_root, SafeSegment(info.Id), SafeSegment(info.Version));
        if (Directory.Exists(target)) Directory.Delete(target, true);

        await Task.Run(() =>
        {
            using var archive = new ZipArchive(new MemoryStream(bytes), ZipArchiveMode.Read);
            Directory.CreateDirectory(target);
            foreach (var entry in archive.Entries)
            {
                if (string.IsNullOrEmpty(entry.Name)) continue;
                var destination = Path.GetFullPath(Path.Combine(target, entry.FullName.Replace('/', Path.DirectorySeparatorChar)));
                if (!destination.StartsWith(Path.GetFullPath(target) + Path.DirectorySeparatorChar, StringComparison.OrdinalIgnoreCase))
                {
                    throw new InvalidDataException("模组包路径越界");
                }
                Directory.CreateDirectory(Path.GetDirectoryName(destination)!);
                entry.ExtractToFile(destination, true);
            }
        }, cancellationToken);

        info.WasmPath = Path.Combine(target, info.EntryWasm.Replace('/', Path.DirectorySeparatorChar));
        // 同 id 升级保留启用状态
        if (_mods.TryGetValue(info.Id, out var previous)) info.Enabled = previous.Enabled;
        _mods[info.Id] = info;
        SaveRegistry();
        Log?.Invoke($"已安装模组：{info.Name} {info.Version}");
        return info;
    }

    /// <summary>纯内存校验（同 webui 的 openModPackage）：体积、路径穿越、清单、ABI、入口哈希、主题白名单。</summary>
    public async Task<ModInfo> InspectAsync(byte[] bytes, CancellationToken cancellationToken = default)
    {
        if (bytes.Length == 0) throw new InvalidDataException("模组包为空");
        if (bytes.Length > MaxCompressedBytes) throw new InvalidDataException("模组包超过压缩体积上限");

        using var archive = new ZipArchive(new MemoryStream(bytes, writable: false), ZipArchiveMode.Read);
        var entries = archive.Entries.Where(entry => !string.IsNullOrEmpty(entry.Name)).ToList();
        if (entries.Count == 0) throw new InvalidDataException("模组包没有文件");
        if (entries.Count > MaxFiles) throw new InvalidDataException("模组包文件数超过上限");

        long total = 0;
        foreach (var entry in entries)
        {
            AssertSafePath(entry.FullName);
            total += entry.Length;
        }
        if (total > MaxTotalBytes) throw new InvalidDataException("模组包解压体积超过上限");
        if (total / (double)bytes.Length > MaxRatio) throw new InvalidDataException("模组包压缩比异常（疑似 zip bomb）");

        var manifestEntry = entries.FirstOrDefault(entry => entry.FullName == "manifest.json")
                            ?? throw new InvalidDataException("缺少 manifest.json");
        using var manifestDocument = JsonDocument.Parse(await ReadEntryAsync(manifestEntry, cancellationToken));
        var manifest = manifestDocument.RootElement;

        var id = RequiredString(manifest, "id");
        if (!IsValidModId(id)) throw new InvalidDataException($"模组 ID 非法：{id}");
        var version = RequiredString(manifest, "version");
        if (!System.Text.RegularExpressions.Regex.IsMatch(version, @"^\d+\.\d+\.\d+$"))
            throw new InvalidDataException("版本必须是 x.y.z");
        var abiMajor = manifest.TryGetProperty("abiMajor", out var abi) ? abi.GetInt32() : 0;
        if (abiMajor != ModAbi.Major) throw new InvalidDataException($"模组 ABI 版本不匹配：需要 {ModAbi.Major}，实际 {abiMajor}");

        var name = RequiredString(manifest, "name");
        var publisher = RequiredString(manifest, "publisher");
        var capabilities = new List<string>();
        if (manifest.TryGetProperty("capabilities", out var caps) && caps.ValueKind == JsonValueKind.Array)
        {
            foreach (var cap in caps.EnumerateArray())
            {
                var value = cap.GetString() ?? string.Empty;
                if (!AllowedCapabilities.Contains(value)) throw new InvalidDataException($"未知能力：{value}");
                capabilities.Add(value);
            }
        }

        var entryElement = manifest.TryGetProperty("entry", out var entryValue) ? entryValue : default;
        if (entryElement.ValueKind != JsonValueKind.Object) throw new InvalidDataException("manifest 缺少 entry");
        var wasmName = RequiredString(entryElement, "wasm");
        var expectedHash = RequiredString(entryElement, "sha256").ToLowerInvariant();
        var wasmEntry = entries.FirstOrDefault(entry => entry.FullName == wasmName)
                        ?? throw new InvalidDataException($"缺少入口文件 {wasmName}");
        var wasmBytes = await ReadEntryAsync(wasmEntry, cancellationToken);
        if (wasmBytes.Length < 4 || wasmBytes[0] != 0x00 || wasmBytes[1] != 0x61 || wasmBytes[2] != 0x73 || wasmBytes[3] != 0x6d)
            throw new InvalidDataException("入口文件不是合法的 WebAssembly 模块");
        var actualHash = Convert.ToHexString(SHA256.HashData(wasmBytes)).ToLowerInvariant();
        if (!string.Equals(actualHash, expectedHash, StringComparison.OrdinalIgnoreCase))
            throw new InvalidDataException("入口文件 sha256 与清单不一致");

        var trust = "developer";
        if (manifest.TryGetProperty("signature", out _))
        {
            // 当前 WinUI 宿主未内置 Ed25519 验签依赖：签名包按开发者模式载入，但记录签名存在。
            if (!DeveloperMode) throw new InvalidDataException("模组已签名但本宿主未配置可信公钥");
            trust = "developer";
        }
        else if (!DeveloperMode)
        {
            throw new InvalidDataException("模组未签名；请开启开发者模式或使用已签名发行包");
        }

        var tabs = new List<TabDescriptor>();
        var commands = new List<CommandDescriptor>();
        var uiEntry = entries.FirstOrDefault(entry => entry.FullName == "ui/tabs.json");
        if (uiEntry is not null)
        {
            using var uiDocument = JsonDocument.Parse(await ReadEntryAsync(uiEntry, cancellationToken));
            ParseUi(id, uiDocument.RootElement, tabs, commands);
        }

        var theme = new Dictionary<string, string>(StringComparer.OrdinalIgnoreCase);
        var themeEntry = entries.FirstOrDefault(entry => entry.FullName == "theme/tokens.json");
        if (themeEntry is not null)
        {
            using var themeDocument = JsonDocument.Parse(await ReadEntryAsync(themeEntry, cancellationToken));
            if (themeDocument.RootElement.ValueKind != JsonValueKind.Object)
                throw new InvalidDataException("theme/tokens.json 必须是对象");
            foreach (var property in themeDocument.RootElement.EnumerateObject())
            {
                if (!ThemeService.AllowedTokens.Contains(property.Name))
                    throw new InvalidDataException($"不允许覆盖主题 token：{property.Name}");
                if (property.Value.ValueKind != JsonValueKind.String) continue;
                theme[property.Name] = property.Value.GetString() ?? string.Empty;
            }
        }

        var sha256 = Convert.ToHexString(SHA256.HashData(bytes)).ToLowerInvariant();
        return new ModInfo
        {
            Id = id,
            Name = name,
            Version = version,
            Publisher = publisher,
            AbiMajor = abiMajor,
            Capabilities = capabilities,
            Trust = trust,
            Enabled = true,
            Sha256 = sha256,
            EntryWasm = wasmName,
            Tabs = tabs,
            Commands = commands,
            Theme = theme
        };
    }

    private static void ParseUi(string modId, JsonElement root, List<TabDescriptor> tabs, List<CommandDescriptor> commands)
    {
        if (root.TryGetProperty("tabs", out var tabArray) && tabArray.ValueKind == JsonValueKind.Array)
        {
            foreach (var tab in tabArray.EnumerateArray())
            {
                var view = tab.TryGetProperty("view", out var viewValue) ? FromElement(viewValue) as Dictionary<string, object?> : null;
                var fields = new List<string>();
                if (view is not null && view.TryGetValue("fields", out var fieldValue) && fieldValue is List<object?> fieldList)
                {
                    fields.AddRange(fieldList.Select(item => item?.ToString() ?? string.Empty).Where(item => item.Length > 0));
                }
                tabs.Add(new TabDescriptor
                {
                    Id = tab.TryGetProperty("id", out var id) ? id.GetString() ?? string.Empty : string.Empty,
                    Title = tab.TryGetProperty("titleKey", out var title) ? title.GetString() ?? "模组标签页" : "模组标签页",
                    Icon = tab.TryGetProperty("icon", out var icon) ? icon.GetString() ?? "Document" : "Document",
                    PageKind = TabPageKind.ModTab,
                    ModId = modId,
                    Placement = tab.TryGetProperty("placement", out var placement) ? placement.GetString() ?? "project" : "project",
                    View = view,
                    Fields = fields
                });
            }
        }
        if (root.TryGetProperty("commands", out var commandArray) && commandArray.ValueKind == JsonValueKind.Array)
        {
            foreach (var command in commandArray.EnumerateArray())
            {
                var action = command.TryGetProperty("action", out var actionValue) ? actionValue : default;
                commands.Add(new CommandDescriptor
                {
                    Id = command.TryGetProperty("id", out var id) ? id.GetString() ?? string.Empty : string.Empty,
                    Title = command.TryGetProperty("titleKey", out var title) ? title.GetString() ?? "模组命令" : "模组命令",
                    ModId = modId,
                    ActionType = action.ValueKind == JsonValueKind.Object && action.TryGetProperty("type", out var type) ? type.GetString() ?? "call" : "call",
                    ActionName = action.ValueKind == JsonValueKind.Object && action.TryGetProperty("name", out var name) ? name.GetString() ?? string.Empty : string.Empty
                });
            }
        }
    }

    /// <summary>载入所有已启用模组（WASM 失败时标记禁用原因，不阻断应用）。</summary>
    public void StartEnabled()
    {
        foreach (var mod in _mods.Values)
        {
            if (!mod.Enabled) continue;
            TryStart(mod);
        }
    }

    public bool TryStart(ModInfo mod)
    {
        if (_hosts.ContainsKey(mod.Id)) return true;
        if (!File.Exists(mod.WasmPath))
        {
            mod.Enabled = false;
            mod.DisabledReason = "入口文件缺失";
            return false;
        }
        try
        {
            var granted = new List<CapabilityName>();
            foreach (var capability in mod.Capabilities)
            {
                if (Enum.TryParse<CapabilityName>(capability, true, out var parsed)) granted.Add(parsed);
            }
            var options = new ModHostOptions
            {
                Granted = granted,
                OnLog = (level, message) =>
                {
                    var text = Encoding.UTF8.GetString(message);
                    Log?.Invoke($"[{mod.Id}] {level}: {text}");
                    AppLog.Write(level switch { <= 0 => AppLogLevel.Debug, 1 => AppLogLevel.Info, 2 => AppLogLevel.Warn, _ => AppLogLevel.Error },
                        "mod", $"[{mod.Id}] {text}");
                },
                OnEmit = (topic, payload) =>
                {
                    var text = Encoding.UTF8.GetString(topic);
                    Log?.Invoke($"[{mod.Id}] emit {text} ({payload.Length}B)");
                    AppLog.Debug("mod", $"[{mod.Id}] emit {text} ({payload.Length}B)");
                },
                WallClockMs = 2000
            };
            var host = WasmModHost.Load(File.ReadAllBytes(mod.WasmPath), options);
            host.Start(Encoding.UTF8.GetBytes("{\"platform\":\"windows\"}"));
            _hosts[mod.Id] = host;
            mod.DisabledReason = null;
            Log?.Invoke($"模组已启动：{mod.Name}");
            return true;
        }
        catch (Exception error)
        {
            mod.Enabled = false;
            mod.DisabledReason = $"WASM 载入失败：{error.Message}";
            Log?.Invoke($"模组启动失败 {mod.Id}：{error.Message}");
            AppLog.Warn("mod", $"[{mod.Id}] 启动失败：{error.Message}");
            return false;
        }
    }

    public void SetEnabled(string id, bool enabled)
    {
        if (!_mods.TryGetValue(id, out var mod)) return;
        if (!enabled)
        {
            if (_hosts.TryGetValue(id, out var host))
            {
                try { host.Stop(); } catch { }
                host.Dispose();
                _hosts.Remove(id);
            }
            mod.Enabled = false;
            mod.DisabledReason = null;
            SaveRegistry();
            return;
        }
        if (!DeveloperMode && mod.Trust == "developer" && !string.IsNullOrEmpty(mod.DisabledReason))
        {
            // 之前失败的模组允许重试
        }
        mod.Enabled = true;
        if (!TryStart(mod))
        {
            SaveRegistry();
            return;
        }
        SaveRegistry();
    }

    public void Uninstall(string id)
    {
        SetEnabled(id, false);
        if (!_mods.TryGetValue(id, out var mod)) return;
        var directory = Path.Combine(_root, SafeSegment(mod.Id));
        try
        {
            if (Directory.Exists(directory)) Directory.Delete(directory, true);
        }
        catch (Exception error)
        {
            Log?.Invoke($"删除模组目录失败：{error.Message}");
        }
        _mods.Remove(id);
        SaveRegistry();
    }

    /// <summary>向所有模组广播事件（如 projectOpened / commitBefore）。返回文本结果。</summary>
    public IReadOnlyList<(string ModId, int Ret, string Result)> Broadcast(int kind, string json)
    {
        var results = new List<(string, int, string)>();
        foreach (var (id, host) in _hosts)
        {
            try
            {
                var (ret, result) = host.Event(kind, Encoding.UTF8.GetBytes(json));
                results.Add((id, ret, Encoding.UTF8.GetString(result)));
            }
            catch (Exception error)
            {
                results.Add((id, -99, error.Message));
            }
        }
        return results;
    }

    /// <summary>执行模组命令。</summary>
    public (int Ret, string Result) RunCommand(CommandDescriptor command)
    {
        if (command.ModId is null || !_hosts.TryGetValue(command.ModId, out var host))
        {
            return (-1, "模组未运行");
        }
        try
        {
            var (ret, result) = host.Event(ModAbiConstants.Events.Command,
                Encoding.UTF8.GetBytes($"{{\"name\":\"{command.ActionName}\"}}"));
            return (ret, Encoding.UTF8.GetString(result));
        }
        catch (Exception error)
        {
            return (-99, error.Message);
        }
    }

    /// <summary>所有启用模组的主题 token（后安装的覆盖前面的）。</summary>
    public Dictionary<string, string> CollectTheme()
    {
        var tokens = new Dictionary<string, string>(StringComparer.OrdinalIgnoreCase);
        foreach (var mod in _mods.Values.Where(item => item.Enabled && item.Theme.Count > 0))
        {
            foreach (var (key, value) in mod.Theme) tokens[key] = value;
        }
        return tokens;
    }

    public string ThemeSource()
    {
        var names = _mods.Values.Where(item => item.Enabled && item.Theme.Count > 0)
            .Select(item => item.Name).ToList();
        return names.Count == 0 ? "内置" : string.Join(" + ", names);
    }

    private void SaveRegistry()
    {
        var payload = new
        {
            schemaVersion = 1,
            mods = _mods.Values.Select(mod => new
            {
                mod.Id,
                mod.Name,
                mod.Version,
                mod.Publisher,
                mod.AbiMajor,
                capabilities = mod.Capabilities,
                mod.Trust,
                mod.Sha256,
                mod.EntryWasm,
                mod.Enabled,
                mod.DisabledReason,
                wasmPath = mod.WasmPath,
                theme = mod.Theme,
                tabs = mod.Tabs.Select(ToRecordTab).ToList(),
                commands = mod.Commands.Select(command => new
                {
                    command.Id,
                    command.Title,
                    command.ModId,
                    command.ActionType,
                    command.ActionName
                }).ToList()
            }).ToList()
        };
        File.WriteAllText(_registryPath, JsonSerializer.Serialize(payload, new JsonSerializerOptions { WriteIndented = true }));
    }

    private static object ToRecordTab(TabDescriptor tab) => new
    {
        tab.Id,
        tab.Title,
        tab.Icon,
        tab.ModId,
        tab.Placement,
        tab.Fields,
        view = tab.View
    };

    private static ModInfo? ParseRecord(JsonElement element)
    {
        try
        {
            var tabs = new List<TabDescriptor>();
            if (element.TryGetProperty("tabs", out var tabArray) && tabArray.ValueKind == JsonValueKind.Array)
            {
                foreach (var tab in tabArray.EnumerateArray())
                {
                    var fields = tab.TryGetProperty("fields", out var fieldArray) && fieldArray.ValueKind == JsonValueKind.Array
                        ? fieldArray.EnumerateArray().Select(item => item.GetString() ?? string.Empty).ToList()
                        : new List<string>();
                    tabs.Add(new TabDescriptor
                    {
                        Id = tab.GetProperty("id").GetString() ?? string.Empty,
                        Title = tab.TryGetProperty("Title", out var title) ? title.GetString() ?? string.Empty
                            : tab.TryGetProperty("title", out var title2) ? title2.GetString() ?? string.Empty : string.Empty,
                        Icon = tab.TryGetProperty("Icon", out var icon) ? icon.GetString() ?? "Document" : "Document",
                        ModId = tab.TryGetProperty("ModId", out var modId) ? modId.GetString() : null,
                        Placement = tab.TryGetProperty("Placement", out var placement) ? placement.GetString() ?? "project" : "project",
                        PageKind = TabPageKind.ModTab,
                        Fields = fields,
                        View = tab.TryGetProperty("view", out var view) ? FromElement(view) as Dictionary<string, object?> : null
                    });
                }
            }
            var commands = new List<CommandDescriptor>();
            if (element.TryGetProperty("commands", out var commandArray) && commandArray.ValueKind == JsonValueKind.Array)
            {
                foreach (var command in commandArray.EnumerateArray())
                {
                    commands.Add(new CommandDescriptor
                    {
                        Id = command.GetProperty("Id").GetString() ?? string.Empty,
                        Title = command.TryGetProperty("Title", out var title) ? title.GetString() ?? string.Empty : string.Empty,
                        ModId = command.TryGetProperty("ModId", out var modId) ? modId.GetString() : null,
                        ActionType = command.TryGetProperty("ActionType", out var type) ? type.GetString() ?? "call" : "call",
                        ActionName = command.TryGetProperty("ActionName", out var name) ? name.GetString() ?? string.Empty : string.Empty
                    });
                }
            }
            var theme = new Dictionary<string, string>(StringComparer.OrdinalIgnoreCase);
            if (element.TryGetProperty("theme", out var themeElement) && themeElement.ValueKind == JsonValueKind.Object)
            {
                foreach (var property in themeElement.EnumerateObject())
                {
                    theme[property.Name] = property.Value.GetString() ?? string.Empty;
                }
            }
            return new ModInfo
            {
                Id = element.GetProperty("Id").GetString() ?? string.Empty,
                Name = element.GetProperty("Name").GetString() ?? string.Empty,
                Version = element.GetProperty("Version").GetString() ?? string.Empty,
                Publisher = element.GetProperty("Publisher").GetString() ?? string.Empty,
                AbiMajor = element.TryGetProperty("AbiMajor", out var abi) ? abi.GetInt32() : 1,
                Capabilities = element.TryGetProperty("capabilities", out var caps) && caps.ValueKind == JsonValueKind.Array
                    ? caps.EnumerateArray().Select(item => item.GetString() ?? string.Empty).ToList()
                    : new List<string>(),
                Trust = element.GetProperty("Trust").GetString() ?? "developer",
                Sha256 = element.GetProperty("Sha256").GetString() ?? string.Empty,
                EntryWasm = element.GetProperty("EntryWasm").GetString() ?? "main.wasm",
                Enabled = element.TryGetProperty("Enabled", out var enabled) && enabled.GetBoolean(),
                DisabledReason = element.TryGetProperty("DisabledReason", out var reason) ? reason.GetString() : null,
                WasmPath = element.TryGetProperty("wasmPath", out var wasm) ? wasm.GetString() ?? string.Empty : string.Empty,
                Tabs = tabs,
                Commands = commands,
                Theme = theme
            };
        }
        catch
        {
            return null;
        }
    }

    private static void AssertSafePath(string path)
    {
        if (path.Length == 0 || path.Length > 200) throw new InvalidDataException("模组包包含非法路径");
        if (path.StartsWith('/') || path.StartsWith('\\')) throw new InvalidDataException("模组包包含绝对路径");
        if (path.Contains('\\') || path.Contains(':')) throw new InvalidDataException("模组包路径包含非法字符");
        foreach (var segment in path.Split('/'))
        {
            if (segment is "" or "." or "..") throw new InvalidDataException("模组包路径包含越界片段");
        }
    }

    private static async Task<byte[]> ReadEntryAsync(ZipArchiveEntry entry, CancellationToken cancellationToken)
    {
        await using var stream = entry.Open();
        using var memory = new MemoryStream();
        await stream.CopyToAsync(memory, cancellationToken);
        return memory.ToArray();
    }

    private static string RequiredString(JsonElement element, string name)
    {
        if (!element.TryGetProperty(name, out var value) || value.ValueKind != JsonValueKind.String)
            throw new InvalidDataException($"manifest 缺少字符串字段 {name}");
        return value.GetString() ?? string.Empty;
    }

    private static bool IsValidModId(string id)
        => System.Text.RegularExpressions.Regex.IsMatch(id, @"^[a-z][a-z0-9]*(?:[._-][a-z0-9]+)*$");

    private static string SafeSegment(string value)
    {
        var builder = new StringBuilder(value.Length);
        foreach (var ch in value)
        {
            builder.Append(char.IsLetterOrDigit(ch) || ch is '.' or '_' or '-' ? ch : '_');
        }
        return builder.ToString();
    }

    private static object? FromElement(JsonElement element)
    {
        switch (element.ValueKind)
        {
            case JsonValueKind.Object:
            {
                var map = new Dictionary<string, object?>(StringComparer.Ordinal);
                foreach (var property in element.EnumerateObject()) map[property.Name] = FromElement(property.Value);
                return map;
            }
            case JsonValueKind.Array:
            {
                var list = new List<object?>();
                foreach (var item in element.EnumerateArray()) list.Add(FromElement(item));
                return list;
            }
            case JsonValueKind.String:
                return element.GetString();
            case JsonValueKind.Number:
                return element.TryGetInt64(out var number) ? number : element.GetDouble();
            case JsonValueKind.True:
                return true;
            case JsonValueKind.False:
                return false;
            default:
                return null;
        }
    }

    public void Dispose()
    {
        foreach (var host in _hosts.Values)
        {
            try { host.Stop(); } catch { }
            host.Dispose();
        }
        _hosts.Clear();
    }
}
