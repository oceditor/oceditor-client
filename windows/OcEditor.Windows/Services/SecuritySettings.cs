using System.Security.Cryptography.X509Certificates;
using System.Text.Json;

namespace OcEditor.Windows.Services;

/// <summary>信任列表中的一条证书记录（只保存公钥证书的元数据，不保存私钥）。</summary>
public sealed class TrustedCertificateEntry
{
    public string Thumbprint { get; init; } = string.Empty;
    public string Subject { get; init; } = string.Empty;
    public string Issuer { get; init; } = string.Empty;
    public string NotBefore { get; init; } = string.Empty;
    public string NotAfter { get; init; } = string.Empty;
    public string Host { get; init; } = string.Empty;
    public bool SelfSigned { get; init; }
    public string AddedAt { get; init; } = string.Empty;
}

/// <summary>
/// 客户端安全设置：开发者模式与自签证书信任列表。
/// 只在本应用内生效，不写入 Windows 根证书存储；证书只在开发者模式下被用于 TLS 连接。
/// </summary>
public sealed class SecuritySettings
{
    private static readonly JsonSerializerOptions JsonOptions = new()
    {
        PropertyNamingPolicy = JsonNamingPolicy.CamelCase,
        PropertyNameCaseInsensitive = true,
        WriteIndented = true
    };

    private readonly object _gate = new();
    private readonly string _path;
    private bool _developerMode = true;
    private List<TrustedCertificateEntry> _trusted = new();

    public SecuritySettings(string? path = null)
    {
        _path = path ?? DefaultPath;
        Load();
    }

    public static string DefaultPath => Path.Combine(
        Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData),
        "OCEditor", "security.json");

    /// <summary>开发者模式：允许安装未签名模组，并允许信任自签服务器证书。</summary>
    public bool DeveloperMode
    {
        get => _developerMode;
        set
        {
            if (_developerMode == value) return;
            _developerMode = value;
            Save();
        }
    }

    public IReadOnlyList<TrustedCertificateEntry> Snapshot()
    {
        lock (_gate)
        {
            return _trusted.ToArray();
        }
    }

    /// <summary>把通过连接确认的证书写入信任列表；过期或主机名不匹配的证书返回 false。</summary>
    public bool Trust(CertificateChallenge challenge)
    {
        if (!challenge.CanPersistTrust) return false;
        lock (_gate)
        {
            var entry = new TrustedCertificateEntry
            {
                Thumbprint = challenge.Thumbprint,
                Subject = challenge.Subject,
                Issuer = challenge.Issuer,
                NotBefore = challenge.NotBefore.ToUniversalTime().ToString("O"),
                NotAfter = challenge.NotAfter.ToUniversalTime().ToString("O"),
                Host = challenge.Host,
                SelfSigned = challenge.SelfSigned,
                AddedAt = DateTimeOffset.UtcNow.ToString("O")
            };
            var index = _trusted.FindIndex(item =>
                string.Equals(item.Thumbprint, entry.Thumbprint, StringComparison.OrdinalIgnoreCase));
            if (index >= 0) _trusted[index] = entry;
            else _trusted.Add(entry);
            SaveLocked();
            return true;
        }
    }

    public bool Remove(string thumbprint)
    {
        lock (_gate)
        {
            var removed = _trusted.RemoveAll(item =>
                string.Equals(item.Thumbprint, thumbprint, StringComparison.OrdinalIgnoreCase));
            if (removed == 0) return false;
            SaveLocked();
            return true;
        }
    }

    private void Load()
    {
        try
        {
            if (!File.Exists(_path)) return;
            var state = JsonSerializer.Deserialize<State>(File.ReadAllText(_path), JsonOptions);
            if (state is null) return;
            _developerMode = state.DeveloperMode;
            _trusted = state.TrustedCertificates?
                .Where(item => !string.IsNullOrWhiteSpace(item.Thumbprint))
                .ToList() ?? new List<TrustedCertificateEntry>();
        }
        catch
        {
            // 配置损坏时回退默认值，不影响应用启动。
            _developerMode = true;
            _trusted = new List<TrustedCertificateEntry>();
        }
    }

    private void Save()
    {
        lock (_gate)
        {
            SaveLocked();
        }
    }

    private void SaveLocked()
    {
        var directory = Path.GetDirectoryName(_path);
        if (!string.IsNullOrEmpty(directory)) Directory.CreateDirectory(directory);
        var state = new State
        {
            DeveloperMode = _developerMode,
            TrustedCertificates = _trusted.ToList()
        };
        var temp = _path + ".tmp";
        File.WriteAllText(temp, JsonSerializer.Serialize(state, JsonOptions));
        File.Move(temp, _path, overwrite: true);
    }

    private sealed class State
    {
        public bool DeveloperMode { get; set; } = true;
        public List<TrustedCertificateEntry>? TrustedCertificates { get; set; }
    }
}
