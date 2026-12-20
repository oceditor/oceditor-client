namespace OcEditor.Windows.Models;

/// <summary>管理页用户行。</summary>
public sealed class AdminUserRow
{
    public string Id { get; init; } = string.Empty;
    public string Name { get; init; } = string.Empty;
    public string DisplayName { get; init; } = string.Empty;
    public string Role { get; init; } = string.Empty;
    public bool Disabled { get; init; }
    public bool PasswordSet { get; init; }
    public string CreatedAt { get; init; } = string.Empty;
    public string UpdatedAt { get; init; } = string.Empty;
    public bool CanEdit { get; set; }
    public bool CanResetPassword { get; set; }
    public bool CanDelete { get; set; }

    public string Flags => string.Join(" · ", new[]
    {
        Disabled ? "已禁用" : "启用",
        PasswordSet ? "已设密码" : "未设密码",
        string.IsNullOrEmpty(CreatedAt) ? string.Empty : $"创建 {CreatedAt}"
    }.Where(item => !string.IsNullOrEmpty(item)));

    public string Detail => $"{Name} · {DisplayName} · 角色 {Role} · {Flags}";

    public static AdminUserRow FromMap(Dictionary<string, object?> map) => new()
    {
        Id = Oc.Str(map, "id"),
        Name = Oc.Str(map, "name"),
        DisplayName = Oc.Str(map, "displayName"),
        Role = Oc.Str(map, "role"),
        Disabled = Oc.Bool(map, "disabled"),
        PasswordSet = Oc.Bool(map, "passwordSet"),
        CreatedAt = Oc.Str(map, "createdAt"),
        UpdatedAt = Oc.Str(map, "updatedAt")
    };
}

/// <summary>管理页角色行（key 即权限字符）。</summary>
public sealed class AdminRoleRow
{
    public string Key { get; init; } = string.Empty;
    public string Name { get; init; } = string.Empty;
    public string Description { get; init; } = string.Empty;
    public IReadOnlyList<string> Permissions { get; init; } = Array.Empty<string>();
    public bool Builtin { get; init; }
    public long UserCount { get; init; }
    public string CreatedAt { get; init; } = string.Empty;
    public string UpdatedAt { get; init; } = string.Empty;
    public bool CanEdit { get; set; }
    public bool CanDelete { get; set; }

    public string Summary => $"{Name}（{Key}） · {Permissions.Count} 项权限 · {UserCount} 个用户" +
                             (Builtin ? " · 内置" : string.Empty);

    public override string ToString() => Key;

    public static AdminRoleRow FromMap(Dictionary<string, object?> map) => new()
    {
        Key = Oc.Str(map, "key"),
        Name = Oc.Str(map, "name"),
        Description = Oc.Str(map, "description"),
        Permissions = Oc.Strings(map, "permissions"),
        Builtin = Oc.Bool(map, "builtin"),
        UserCount = Oc.Long(map, "userCount"),
        CreatedAt = Oc.Str(map, "createdAt"),
        UpdatedAt = Oc.Str(map, "updatedAt")
    };
}

/// <summary>权限目录项。</summary>
public sealed class PermissionRow
{
    public string Code { get; init; } = string.Empty;
    public string Name { get; init; } = string.Empty;
    public string Description { get; init; } = string.Empty;
    public string Group { get; init; } = string.Empty;
    public bool Builtin { get; init; }
    public string CreatedAt { get; init; } = string.Empty;
    public string UpdatedAt { get; init; } = string.Empty;
    public bool CanEdit { get; set; }
    public bool CanDelete { get; set; }

    public string Detail => $"{Group} · {Name}（{Code}）" +
                            (Builtin ? " · 内置" : string.Empty) +
                            (string.IsNullOrEmpty(Description) ? string.Empty : $" · {Description}");

    public override string ToString() => Code;

    public static PermissionRow FromMap(Dictionary<string, object?> map) => new()
    {
        Code = Oc.Str(map, "code"),
        Name = Oc.Str(map, "name"),
        Description = Oc.Str(map, "description"),
        Group = Oc.Str(map, "group"),
        Builtin = Oc.Bool(map, "builtin"),
        CreatedAt = Oc.Str(map, "createdAt"),
        UpdatedAt = Oc.Str(map, "updatedAt")
    };
}

/// <summary>会话 / API 令牌行。</summary>
public sealed class AdminSessionRow
{
    public string Id { get; init; } = string.Empty;
    public string UserId { get; init; } = string.Empty;
    public string UserName { get; init; } = string.Empty;
    public string Kind { get; init; } = string.Empty;
    public string Label { get; init; } = string.Empty;
    public string DeviceId { get; init; } = string.Empty;
    public string CreatedAt { get; init; } = string.Empty;
    public string? LastUsedAt { get; init; }
    public string? ExpiresAt { get; init; }
    public string? RevokedAt { get; init; }
    public bool Active { get; init; }
    public bool CanRevoke { get; set; }

    public string KindText => Kind == "pat" ? "API 密钥" : "会话";
    public string StatusText => Active ? "有效" : "已失效";
    public string Detail => $"{UserName} · {KindText} · {StatusText}" +
                            (string.IsNullOrEmpty(Label) ? string.Empty : $" · {Label}") +
                            $" · {Id}" +
                            (string.IsNullOrEmpty(DeviceId) ? string.Empty : $" · 设备 {DeviceId}") +
                            (string.IsNullOrEmpty(CreatedAt) ? string.Empty : $" · 创建 {CreatedAt}");

    public static AdminSessionRow FromMap(Dictionary<string, object?> map) => new()
    {
        Id = Oc.Str(map, "id"),
        UserId = Oc.Str(map, "userId"),
        UserName = Oc.Str(map, "userName"),
        Kind = Oc.Str(map, "kind"),
        Label = Oc.Str(map, "label"),
        DeviceId = Oc.Str(map, "deviceId"),
        CreatedAt = Oc.Str(map, "createdAt"),
        LastUsedAt = Oc.StrOrNull(map, "lastUsedAt"),
        ExpiresAt = Oc.StrOrNull(map, "expiresAt"),
        RevokedAt = Oc.StrOrNull(map, "revokedAt"),
        Active = Oc.Bool(map, "active")
    };
}

/// <summary>设备行。</summary>
public sealed class AdminDeviceRow
{
    public string Id { get; init; } = string.Empty;
    public string UserId { get; init; } = string.Empty;
    public string UserName { get; init; } = string.Empty;
    public string Name { get; init; } = string.Empty;
    public string Platform { get; init; } = string.Empty;
    public string ClientName { get; init; } = string.Empty;
    public string ClientVersion { get; init; } = string.Empty;
    public string CreatedAt { get; init; } = string.Empty;
    public string LastUsedAt { get; init; } = string.Empty;
    public string? RevokedAt { get; init; }

    public bool Revoked => !string.IsNullOrEmpty(RevokedAt);
    public bool CanRevoke { get; set; }
    public string StatusText => Revoked ? "已吊销" : "有效";

    public string Detail =>
        $"{(string.IsNullOrEmpty(Name) ? Id : Name)} · {UserName} · {StatusText}" +
        (string.IsNullOrEmpty(Platform) ? string.Empty : $" · {Platform}") +
        (string.IsNullOrEmpty(ClientName) ? string.Empty : $" · {ClientName} {ClientVersion}") +
        (string.IsNullOrEmpty(LastUsedAt) ? string.Empty : $" · 最近使用 {LastUsedAt}");

    public static AdminDeviceRow FromMap(Dictionary<string, object?> map) => new()
    {
        Id = Oc.Str(map, "id"),
        UserId = Oc.Str(map, "userId"),
        UserName = Oc.Str(map, "userName"),
        Name = Oc.Str(map, "name"),
        Platform = Oc.Str(map, "platform"),
        ClientName = Oc.Str(map, "clientName"),
        ClientVersion = Oc.Str(map, "clientVersion"),
        CreatedAt = Oc.Str(map, "createdAt"),
        LastUsedAt = Oc.Str(map, "lastUsedAt"),
        RevokedAt = Oc.StrOrNull(map, "revokedAt")
    };
}

/// <summary>邀请码行。</summary>
public sealed class AdminInviteRow
{
    public string Id { get; init; } = string.Empty;
    public string Role { get; init; } = string.Empty;
    public string CreatedAt { get; init; } = string.Empty;
    public string? ExpiresAt { get; init; }
    public string? RevokedAt { get; init; }
    public bool Active { get; init; }
    public bool CanRevoke { get; set; }

    public string StatusText => Active ? "有效" : "已失效";
    public string Detail => $"角色 {Role} · {StatusText} · {Id}" +
                            (string.IsNullOrEmpty(CreatedAt) ? string.Empty : $" · 创建 {CreatedAt}") +
                            (string.IsNullOrEmpty(ExpiresAt) ? string.Empty : $" · 过期 {ExpiresAt}");

    public static AdminInviteRow FromMap(Dictionary<string, object?> map) => new()
    {
        Id = Oc.Str(map, "id"),
        Role = Oc.Str(map, "role"),
        CreatedAt = Oc.Str(map, "createdAt"),
        ExpiresAt = Oc.StrOrNull(map, "expiresAt"),
        RevokedAt = Oc.StrOrNull(map, "revokedAt"),
        Active = Oc.Bool(map, "active")
    };
}

/// <summary>服务器状态卡。</summary>
public sealed class AdminStatusView
{
    public string Version { get; init; } = string.Empty;
    public long ApiVersion { get; init; }
    public long Uptime { get; init; }
    public string DataDir { get; init; } = string.Empty;
    public long SchemaVersion { get; init; }
    public long DatabaseSize { get; init; }
    public long UserCount { get; init; }

    public string Summary =>
        $"版本 v{Version} · apiVersion {ApiVersion} · 运行 {FormatUptime(Uptime)}\n" +
        $"数据目录 {DataDir}\n" +
        $"schemaVersion {SchemaVersion} · 数据库 {FormatSize(DatabaseSize)} · 用户 {UserCount}";

    private static string FormatUptime(long seconds)
    {
        if (seconds <= 0) return "—";
        var span = TimeSpan.FromSeconds(seconds);
        return $"{(int)span.TotalHours} 小时 {span.Minutes} 分 {span.Seconds} 秒";
    }

    private static string FormatSize(long bytes) => bytes switch
    {
        < 1024 => $"{bytes} B",
        < 1024 * 1024 => $"{bytes / 1024.0:0.#} KiB",
        _ => $"{bytes / (1024.0 * 1024.0):0.##} MiB"
    };

    public static AdminStatusView FromMap(Dictionary<string, object?> map) => new()
    {
        Version = Oc.Str(map, "version"),
        ApiVersion = Oc.Long(map, "apiVersion"),
        Uptime = Oc.Long(map, "uptime"),
        DataDir = Oc.Str(map, "dataDir"),
        SchemaVersion = Oc.Long(map, "schemaVersion"),
        DatabaseSize = Oc.Long(map, "databaseSize"),
        UserCount = Oc.Long(map, "userCount")
    };
}

/// <summary>备份列表项（backups.list）。</summary>
public sealed class AdminBackupRow
{
    public string Id { get; init; } = string.Empty;
    public string Label { get; init; } = string.Empty;
    public string CreatedAt { get; init; } = string.Empty;
    public long DatabaseSize { get; init; }
    public long AssetCount { get; init; }
    public bool CanRestore { get; set; }
    public bool CanDelete { get; set; }

    public string Detail => $"{CreatedAt} · {Label} · 数据库 {DatabaseSize} 字节 · 资产 {AssetCount} 个 · {Id}";
    public override string ToString() => Id;

    public static AdminBackupRow FromMap(Dictionary<string, object?> map) => new()
    {
        Id = Oc.Str(map, "id"),
        Label = Oc.Str(map, "label"),
        CreatedAt = Oc.Str(map, "createdAt"),
        DatabaseSize = Oc.Long(map, "databaseSize"),
        AssetCount = Oc.Long(map, "assetCount")
    };
}
