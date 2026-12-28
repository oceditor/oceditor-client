using System.Collections;
using OcEditor.Windows.Services;

namespace OcEditor.Windows.Models;

/// <summary>服务端 OCEditor_READY 行解析结果（账号模式下不再下发 token）。</summary>
public sealed record ServerReadyInfo(int Port, string? DataDir, string? Version, string? WsPath, bool Tls = false)
{
    public string BaseUrl => $"{(Tls ? "https" : "http")}://127.0.0.1:{Port}";
    public string WsUrl => $"{(Tls ? "wss" : "ws")}://127.0.0.1:{Port}{WsPath ?? "/ws/v2"}";
}

/// <summary>空库首启时服务端自动创建的管理员账号（仅本次启动可见）。</summary>
public sealed record FirstRunAdminInfo(string User, string Password)
{
    public string Notice =>
        "首次启动管理员账号（仅显示一次，请立即保存）：" +
        $"用户名 {User} · 密码 {Password}（重启后不再显示，忘记可用 --admin-user/--admin-password 重置）";
}

public enum ServerState
{
    Stopped,
    Starting,
    Ready,
    Failed
}

/// <summary>工程列表项。</summary>
public sealed class ProjectSummary
{
    public string Id { get; init; } = string.Empty;
    public string Name { get; init; } = string.Empty;
    public string Description { get; init; } = string.Empty;
    public long Revision { get; init; }
    public long EntityCount { get; init; }
    public string UpdatedAt { get; init; } = string.Empty;

    public string Subtitle => string.IsNullOrWhiteSpace(Description)
        ? $"修订 {Revision} · {EntityCount} 项"
        : $"{Description} · 修订 {Revision} · {EntityCount} 项";

    public static ProjectSummary FromMap(Dictionary<string, object?> map) => new()
    {
        Id = Oc.Str(map, "id"),
        Name = Oc.Str(map, "name"),
        Description = Oc.Str(map, "description"),
        Revision = Oc.Long(map, "revision"),
        EntityCount = Oc.Long(map, "entityCount"),
        UpdatedAt = Oc.Str(map, "updatedAt")
    };
}

/// <summary>通用实体行（角色/世界观/文档等统一展示）。</summary>
public sealed class EntityRow
{
    public string Id { get; init; } = string.Empty;
    public string Kind { get; init; } = string.Empty;
    public string Title { get; init; } = string.Empty;
    public string Subtitle { get; init; } = string.Empty;
    public string? Tagline { get; init; }
    /// <summary>原始实体（提交时原样回写，未知字段透传）。</summary>
    public Dictionary<string, object?> Raw { get; init; } = new();
}

/// <summary>声明式标签页描述（内置或模组提供）。</summary>
public sealed class TabDescriptor
{
    public string Id { get; init; } = string.Empty;
    public string Title { get; init; } = string.Empty;
    public string Icon { get; init; } = "Document";
    public TabPageKind PageKind { get; init; }
    public string? ModId { get; init; }
    public string Placement { get; init; } = "project";
    /// <summary>模组声明式视图：type + source + fields。</summary>
    public Dictionary<string, object?>? View { get; init; }
    public IReadOnlyList<string> Fields { get; init; } = Array.Empty<string>();

    public bool IsModTab => ModId is not null;
}

public enum TabPageKind
{
    Overview,
    Characters,
    World,
    Write,
    Assets,
    Settings,
    Mods,
    ModTab,
    Logs
}

public sealed class CommandDescriptor
{
    public string Id { get; init; } = string.Empty;
    public string Title { get; init; } = string.Empty;
    public string? ModId { get; init; }
    public string ActionType { get; init; } = "call";
    public string ActionName { get; init; } = string.Empty;
}

/// <summary>已安装模组。</summary>
public sealed class ModInfo
{
    public string Id { get; init; } = string.Empty;
    public string Name { get; init; } = string.Empty;
    public string Version { get; init; } = string.Empty;
    public string Publisher { get; init; } = string.Empty;
    public int AbiMajor { get; init; }
    public IReadOnlyList<string> Capabilities { get; init; } = Array.Empty<string>();
    public string Trust { get; init; } = "developer";
    public bool Enabled { get; set; }
    public string? DisabledReason { get; set; }
    public string Sha256 { get; init; } = string.Empty;
    public string EntryWasm { get; init; } = "main.wasm";
    public string WasmPath { get; set; } = string.Empty;
    public IReadOnlyList<TabDescriptor> Tabs { get; init; } = Array.Empty<TabDescriptor>();
    public IReadOnlyList<CommandDescriptor> Commands { get; init; } = Array.Empty<CommandDescriptor>();
    public Dictionary<string, string> Theme { get; init; } = new(StringComparer.OrdinalIgnoreCase);

    public string Subtitle =>
        $"{Version} · {Publisher} · {Trust} · {string.Join(", ", Capabilities)}" +
        (string.IsNullOrEmpty(DisabledReason) ? string.Empty : $" · 已禁用：{DisabledReason}");
}

/// <summary>CBOR 解码结果（Dictionary/List/原始值）的访问助手。</summary>
public static class Oc
{
    public static Dictionary<string, object?>? AsMap(object? value) =>
        value as Dictionary<string, object?>;

    public static List<object?> AsList(object? value) =>
        value as List<object?> ?? new List<object?>();

    public static string Str(Dictionary<string, object?> map, string key) =>
        map.TryGetValue(key, out var value) ? value as string ?? string.Empty : string.Empty;

    public static string? StrOrNull(Dictionary<string, object?> map, string key) =>
        map.TryGetValue(key, out var value) ? value as string : null;

    public static long Long(Dictionary<string, object?> map, string key, long fallback = 0)
    {
        if (!map.TryGetValue(key, out var value) || value is null) return fallback;
        return value switch
        {
            long number => number,
            int number => number,
            ulong number => (long)number,
            double number => (long)number,
            _ => fallback
        };
    }

    public static bool Bool(Dictionary<string, object?> map, string key, bool fallback = false) =>
        map.TryGetValue(key, out var value) && value is bool flag ? flag : fallback;

    public static Dictionary<string, object?>? Map(Dictionary<string, object?> map, string key) =>
        map.TryGetValue(key, out var value) ? AsMap(value) : null;

    /// <summary>读取字符串数组字段（缺失或类型不符返回空列表）。</summary>
    public static IReadOnlyList<string> Strings(Dictionary<string, object?> map, string key)
    {
        var result = new List<string>();
        foreach (var item in AsList(map.TryGetValue(key, out var value) ? value : null))
        {
            if (item is string text) result.Add(text);
        }
        return result;
    }

    public static IReadOnlyList<Dictionary<string, object?>> Maps(Dictionary<string, object?> map, string key)
    {
        var result = new List<Dictionary<string, object?>>();
        foreach (var item in AsList(map.TryGetValue(key, out var value) ? value : null))
        {
            if (AsMap(item) is { } entry) result.Add(entry);
        }
        return result;
    }

    public static string Join(object? value)
    {
        if (value is IEnumerable sequence and not string)
        {
            var parts = new List<string>();
            foreach (var item in sequence)
            {
                if (item is not null) parts.Add(item.ToString() ?? string.Empty);
            }
            return string.Join(", ", parts);
        }
        return value?.ToString() ?? string.Empty;
    }

    public static string Truncate(string text, int max)
    {
        var flat = text.Replace('\n', ' ').Replace('\r', ' ').Trim();
        return flat.Length <= max ? flat : flat[..max] + "…";
    }
}

/// <summary>设置页「受信任的证书」列表项。</summary>
public sealed class TrustedCertificateRow
{
    public TrustedCertificateEntry Entry { get; init; } = new();

    public string Subject => Entry.Subject;
    public string Issuer => Entry.Issuer;
    public string Host => string.IsNullOrWhiteSpace(Entry.Host) ? "未绑定主机" : Entry.Host;

    public bool Expired =>
        DateTimeOffset.TryParse(Entry.NotAfter, out var notAfter) && notAfter <= DateTimeOffset.Now;

    public string ThumbprintShort =>
        Entry.Thumbprint.Length <= 16 ? Entry.Thumbprint : Entry.Thumbprint[..16] + "…";

    public string Validity =>
        DateTimeOffset.TryParse(Entry.NotBefore, out var notBefore) &&
        DateTimeOffset.TryParse(Entry.NotAfter, out var notAfter)
            ? $"{notBefore.ToLocalTime():yyyy-MM-dd} → {notAfter.ToLocalTime():yyyy-MM-dd}"
            : Entry.NotAfter;

    public string Detail =>
        $"{(Expired ? "已过期 · " : string.Empty)}{(Entry.SelfSigned ? "自签名 · " : string.Empty)}" +
        $"有效期 {Validity} · 指纹 {ThumbprintShort} · 来源 {Host}";
}
