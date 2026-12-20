using System.Text.Json;

namespace OcEditor.Windows.Services;

/// <summary>
/// 连接方式设置：只保存模式、服务器地址与用户名，绝不保存密码、API 密钥或会话令牌。
/// 存放于 %LOCALAPPDATA%\OCEditor\connection.json，先写 .tmp 再替换实现原子写。
/// </summary>
public sealed class ConnectionSettings
{
    private static readonly JsonSerializerOptions JsonOptions = new()
    {
        PropertyNamingPolicy = JsonNamingPolicy.CamelCase,
        PropertyNameCaseInsensitive = true,
        WriteIndented = true
    };

    private readonly object _gate = new();

    /// <summary>local | remote。</summary>
    public string Mode { get; set; } = "local";
    public string RemoteUrl { get; set; } = string.Empty;
    public string RemoteUser { get; set; } = string.Empty;
    public string LocalUser { get; set; } = string.Empty;

    public string PathFile { get; }

    public ConnectionSettings(string? path = null)
    {
        PathFile = path ?? DefaultPath;
        Load();
    }

    public static string DefaultPath => Path.Combine(
        Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData),
        "OCEditor", "connection.json");

    public bool IsRemote => string.Equals(Mode, "remote", StringComparison.OrdinalIgnoreCase);

    public void Load()
    {
        try
        {
            if (!File.Exists(PathFile)) return;
            var state = JsonSerializer.Deserialize<State>(File.ReadAllText(PathFile), JsonOptions);
            if (state is null) return;
            Mode = string.Equals(state.Mode, "remote", StringComparison.OrdinalIgnoreCase) ? "remote" : "local";
            RemoteUrl = state.RemoteUrl ?? string.Empty;
            RemoteUser = state.RemoteUser ?? string.Empty;
            LocalUser = state.LocalUser ?? string.Empty;
        }
        catch
        {
            // 配置损坏时回退默认值：本地模式、无预填用户名
            Mode = "local";
            RemoteUrl = string.Empty;
            RemoteUser = string.Empty;
            LocalUser = string.Empty;
        }
    }

    public void Save()
    {
        lock (_gate)
        {
            var directory = Path.GetDirectoryName(PathFile);
            if (!string.IsNullOrEmpty(directory)) Directory.CreateDirectory(directory);
            var state = new State
            {
                Mode = IsRemote ? "remote" : "local",
                RemoteUrl = RemoteUrl ?? string.Empty,
                RemoteUser = RemoteUser ?? string.Empty,
                LocalUser = LocalUser ?? string.Empty
            };
            var temp = PathFile + ".tmp";
            File.WriteAllText(temp, JsonSerializer.Serialize(state, JsonOptions));
            File.Move(temp, PathFile, overwrite: true);
        }
    }

    private sealed class State
    {
        public string? Mode { get; set; }
        public string? RemoteUrl { get; set; }
        public string? RemoteUser { get; set; }
        public string? LocalUser { get; set; }
    }
}
