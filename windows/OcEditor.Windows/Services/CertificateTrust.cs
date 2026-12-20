using System.Net.Security;
using System.Security.Cryptography;
using System.Security.Cryptography.X509Certificates;

namespace OcEditor.Windows.Services;

/// <summary>一次 TLS 校验失败时捕获到的服务器证书信息。</summary>
public sealed record CertificateChallenge(
    string Host,
    string Subject,
    string Issuer,
    string Thumbprint,
    DateTimeOffset NotBefore,
    DateTimeOffset NotAfter,
    bool IsExpired,
    bool IsNotYetValid,
    bool HostMismatch,
    bool SelfSigned,
    SslPolicyErrors PolicyErrors)
{
    /// <summary>过期、尚未生效或主机名不匹配的证书只能「仅本次」放行，不能写入信任列表。</summary>
    public bool CanPersistTrust => !IsExpired && !IsNotYetValid && !HostMismatch;

    public string ValidityText =>
        $"{NotBefore.ToLocalTime():yyyy-MM-dd HH:mm} → {NotAfter.ToLocalTime():yyyy-MM-dd HH:mm}";

    public string Problems
    {
        get
        {
            var problems = new List<string>();
            if (SelfSigned) problems.Add("自签名证书（颁发者不受系统信任）");
            if (IsExpired) problems.Add("证书已过期");
            if (IsNotYetValid) problems.Add("证书尚未生效");
            if (HostMismatch) problems.Add("证书与主机名不匹配");
            if (problems.Count == 0) problems.Add("证书链不受系统信任");
            return string.Join("；", problems);
        }
    }

    public static CertificateChallenge FromCertificate(
        X509Certificate2 certificate,
        string host,
        SslPolicyErrors errors)
    {
        var now = DateTimeOffset.Now;
        var notBefore = new DateTimeOffset(certificate.NotBefore);
        var notAfter = new DateTimeOffset(certificate.NotAfter);
        return new CertificateChallenge(
            host,
            certificate.Subject,
            certificate.Issuer,
            ComputeThumbprint(certificate),
            notBefore,
            notAfter,
            now > notAfter,
            now < notBefore,
            (errors & SslPolicyErrors.RemoteCertificateNameMismatch) != 0,
            string.Equals(certificate.Subject, certificate.Issuer, StringComparison.OrdinalIgnoreCase),
            errors);
    }

    public static string ComputeThumbprint(X509Certificate2 certificate)
        => Convert.ToHexString(SHA256.HashData(certificate.RawData));
}

public enum CertificateDecision
{
    TrustAndContinue,
    ContinueOnce,
    Cancel
}

/// <summary>第一次握手失败且需要用户确认时抛出；调用方弹窗后重建连接重试。</summary>
public sealed class TlsTrustRequiredException : Exception
{
    public CertificateChallenge Challenge { get; }

    public TlsTrustRequiredException(CertificateChallenge challenge, Exception inner)
        : base("服务器证书不受信任，需要确认", inner)
    {
        Challenge = challenge;
    }
}

/// <summary>开发者模式关闭等情况下不允许弹窗，直接拒绝连接。</summary>
public sealed class TlsCertificateRejectedException : Exception
{
    public TlsCertificateRejectedException(string message, Exception inner)
        : base(message, inner)
    {
    }
}

/// <summary>
/// 单次连接的证书校验策略。
/// 系统信任链通过时直接放行；否则按开发者模式、信任列表与会话级放行决定是否生成确认挑战。
/// </summary>
public sealed class ServerCertificatePolicy
{
    private readonly bool _developerMode;
    private readonly IReadOnlyCollection<TrustedCertificateEntry> _trusted;
    private readonly string _host;
    private readonly string? _sessionOverrideThumbprint;

    public ServerCertificatePolicy(
        bool developerMode,
        IReadOnlyCollection<TrustedCertificateEntry> trusted,
        string host,
        string? sessionOverrideThumbprint = null)
    {
        _developerMode = developerMode;
        _trusted = trusted;
        _host = host;
        _sessionOverrideThumbprint = sessionOverrideThumbprint;
    }

    /// <summary>本次校验需要用户确认的证书；为 null 表示没有生成挑战。</summary>
    public CertificateChallenge? LastChallenge { get; private set; }

    /// <summary>不允许弹窗的拒绝原因（开发者模式关闭、没有证书等）。</summary>
    public string? LastRejection { get; private set; }

    public bool Validate(X509Certificate? certificate, SslPolicyErrors errors)
    {
        if (errors == SslPolicyErrors.None) return true;
        if (certificate is null)
        {
            LastRejection = "服务器没有提供 TLS 证书";
            return false;
        }
        var x509 = certificate as X509Certificate2;
        X509Certificate2? owned = null;
        try
        {
            if (x509 is null)
            {
                owned = new X509Certificate2(certificate);
                x509 = owned;
            }
            var challenge = CertificateChallenge.FromCertificate(x509, _host, errors);
            if (!_developerMode)
            {
                LastRejection = "服务器证书不受信任，且开发者模式未开启。请启用开发者模式或在服务器上配置受信任的证书。";
                return false;
            }
            if (!challenge.IsExpired && !challenge.IsNotYetValid && !challenge.HostMismatch &&
                IsTrusted(challenge.Thumbprint))
            {
                return true;
            }
            if (!string.IsNullOrEmpty(_sessionOverrideThumbprint) &&
                string.Equals(_sessionOverrideThumbprint, challenge.Thumbprint, StringComparison.OrdinalIgnoreCase))
            {
                return true;
            }
            LastChallenge = challenge;
            return false;
        }
        finally
        {
            owned?.Dispose();
        }
    }

    private bool IsTrusted(string thumbprint)
    {
        var now = DateTimeOffset.Now;
        foreach (var entry in _trusted)
        {
            if (!string.Equals(entry.Thumbprint, thumbprint, StringComparison.OrdinalIgnoreCase)) continue;
            if (DateTimeOffset.TryParse(entry.NotAfter, out var notAfter) && notAfter <= now) return false;
            return true;
        }
        return false;
    }
}
