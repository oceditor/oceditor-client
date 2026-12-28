using System.Collections.ObjectModel;
using System.IO;
using System.Text;
using System.Text.RegularExpressions;
using System.Threading;

namespace OcEditor.Windows.Services;

public enum AppLogLevel
{
    Debug = 0,
    Info = 1,
    Warn = 2,
    Error = 3
}

public sealed record AppLogEntry(DateTimeOffset At, AppLogLevel Level, string Source, string Message, string? Detail = null);

/// <summary>
/// Windows 宿主统一日志（Minecraft 风格）：内存环形缓冲（2000 条）供「日志」页展示，
/// 本机按天写入 &lt;data-dir&gt;/logs/desktop-YYYY-MM-DD.log（默认保留 14 天）。
/// 转发来的服务端日志只进内存（persist=false），服务端自己负责落盘。
/// </summary>
public static class AppLog
{
    private const int Capacity = 2000;
    private const int RetainDays = 14;

    private static readonly object Sync = new();
    private static readonly List<AppLogEntry> Buffer = new();
    private static string? _logDir;
    private static AppLogLevel _minLevel = AppLogLevel.Info;
    private static string? _currentDate;
    private static StreamWriter? _writer;

    /// <summary>UI 线程派发入口（由 WinUI 宿主注入 DispatcherQueue；无界面宿主为 null 时直接写入）。</summary>
    public static Action<Action>? UiDispatch { get; set; }

    private static readonly Regex TokenPattern = new(@"(ocb|ocp|oci)_[A-Za-z0-9_]+", RegexOptions.Compiled);
    private static readonly Regex PasswordPattern = new(@"密码\s*[:：=]\s*\S+", RegexOptions.Compiled);
    private static readonly Regex PasswordAssign = new(@"(password|passwd|pwd)\s*[:=]\s*\S+", RegexOptions.Compiled | RegexOptions.IgnoreCase);
    private static readonly Regex SecretAssign = new(@"(sessionToken|authKey|secret|token)\s*[:=]\s*\S+", RegexOptions.Compiled | RegexOptions.IgnoreCase);
    private static readonly Regex InvitePattern = new(@"\b[a-z2-9]{4}(?:-[a-z2-9]{4}){3}\b", RegexOptions.Compiled);

    public static ObservableCollection<AppLogEntry> Entries { get; } = new();
    public static event Action<AppLogEntry>? EntryAdded;

    public static AppLogLevel MinLevel
    {
        get
        {
            lock (Sync) return _minLevel;
        }
    }

    public static string? LogDirectory
    {
        get
        {
            lock (Sync) return _logDir;
        }
    }

    /// <summary>启动最早时调用：准备日志目录、清理过期文件并读取上次保存的级别。</summary>
    public static void Configure(string dataDir)
    {
        if (string.IsNullOrWhiteSpace(dataDir)) return;
        string dir;
        try
        {
            dir = Path.Combine(dataDir, "logs");
            Directory.CreateDirectory(dir);
        }
        catch
        {
            return;
        }
        lock (Sync)
        {
            _logDir = dir;
            var levelFile = Path.Combine(dir, "level.txt");
            try
            {
                if (File.Exists(levelFile))
                {
                    var text = File.ReadAllText(levelFile).Trim();
                    if (TryParseLevel(text, out var saved)) _minLevel = saved;
                }
            }
            catch
            {
                // 读取失败回落 info
            }
        }
        CleanupExpired();
    }

    public static void SetMinLevel(AppLogLevel level)
    {
        string? levelFile;
        lock (Sync)
        {
            _minLevel = level;
            levelFile = _logDir is null ? null : Path.Combine(_logDir, "level.txt");
        }
        if (levelFile is null) return;
        try
        {
            File.WriteAllText(levelFile, LevelName(level), new UTF8Encoding(false));
        }
        catch
        {
            // 持久化失败不影响本次运行
        }
    }

    public static bool TryParseLevel(string? text, out AppLogLevel level)
    {
        switch ((text ?? string.Empty).Trim().ToLowerInvariant())
        {
            case "debug":
                level = AppLogLevel.Debug;
                return true;
            case "info":
                level = AppLogLevel.Info;
                return true;
            case "warn":
            case "warning":
                level = AppLogLevel.Warn;
                return true;
            case "error":
                level = AppLogLevel.Error;
                return true;
            default:
                level = AppLogLevel.Info;
                return false;
        }
    }

    public static string LevelName(AppLogLevel level) => level switch
    {
        AppLogLevel.Debug => "debug",
        AppLogLevel.Info => "info",
        AppLogLevel.Warn => "warn",
        _ => "error"
    };

    private static string LevelLabel(AppLogLevel level) => level switch
    {
        AppLogLevel.Debug => "DEBUG",
        AppLogLevel.Info => "INFO",
        AppLogLevel.Warn => "WARN",
        _ => "ERROR"
    };

    public static void Debug(string source, string message, string? detail = null) => Write(AppLogLevel.Debug, source, message, detail);
    public static void Info(string source, string message, string? detail = null) => Write(AppLogLevel.Info, source, message, detail);
    public static void Warn(string source, string message, string? detail = null) => Write(AppLogLevel.Warn, source, message, detail);
    public static void Error(string source, string message, string? detail = null) => Write(AppLogLevel.Error, source, message, detail);

    public static void Write(AppLogLevel level, string source, string message, string? detail = null, bool persist = true)
    {
        var safeSource = string.IsNullOrWhiteSpace(source) ? "host" : source.Trim();
        var text = Redact(message ?? string.Empty);
        var entry = new AppLogEntry(DateTimeOffset.Now, level, safeSource, text, detail is null ? null : Redact(detail));
        lock (Sync)
        {
            if (level < _minLevel) return;
            Buffer.Add(entry);
            while (Buffer.Count > Capacity) Buffer.RemoveAt(0);
            if (persist) WriteFileLocked(entry);
        }
        var dispatch = UiDispatch;
        if (dispatch is not null) dispatch(() => AppendEntry(entry));
        else AppendEntry(entry);
    }

    private static void AppendEntry(AppLogEntry entry)
    {
        try
        {
            Entries.Add(entry);
            while (Entries.Count > Capacity) Entries.RemoveAt(0);
            EntryAdded?.Invoke(entry);
        }
        catch
        {
            // 界面未就绪时忽略
        }
    }

    public static string Redact(string text)
    {
        if (string.IsNullOrEmpty(text)) return text;
        var result = TokenPattern.Replace(text, "$1_***");
        result = PasswordPattern.Replace(result, "密码=***");
        result = PasswordAssign.Replace(result, "$1=***");
        result = SecretAssign.Replace(result, "$1=***");
        result = InvitePattern.Replace(result, "***-****-****-****");
        return result;
    }

    public static string FormatLine(AppLogEntry entry)
    {
        var head = $"[{entry.At:HH:mm:ss}] [{entry.Source}/{LevelLabel(entry.Level)}] {entry.Message}";
        return entry.Detail is null ? head : $"{head} detail={entry.Detail}";
    }

    public static string ExportText(IEnumerable<AppLogEntry> entries) =>
        string.Join(Environment.NewLine, entries.Select(FormatLine));

    public static void Clear()
    {
        lock (Sync)
        {
            Buffer.Clear();
        }
        var dispatch = UiDispatch;
        if (dispatch is not null) dispatch(() => Entries.Clear());
        else Entries.Clear();
    }

    private static void WriteFileLocked(AppLogEntry entry)
    {
        if (_logDir is null) return;
        try
        {
            var date = entry.At.ToString("yyyy-MM-dd");
            if (_writer is null || _currentDate != date)
            {
                _writer?.Dispose();
                _writer = new StreamWriter(Path.Combine(_logDir, $"desktop-{date}.log"), append: true, new UTF8Encoding(false))
                {
                    AutoFlush = true
                };
                _currentDate = date;
            }
            _writer.WriteLine(FormatLine(entry));
        }
        catch
        {
            try
            {
                _writer?.Dispose();
            }
            catch
            {
                // 忽略
            }
            _writer = null;
            _currentDate = null;
        }
    }

    private static void CleanupExpired()
    {
        string? dir;
        lock (Sync) dir = _logDir;
        if (dir is null || !Directory.Exists(dir)) return;
        try
        {
            var cutoff = DateTime.UtcNow.AddDays(-RetainDays);
            foreach (var file in Directory.EnumerateFiles(dir, "desktop-*.log"))
            {
                try
                {
                    if (File.GetLastWriteTimeUtc(file) < cutoff) File.Delete(file);
                }
                catch
                {
                    // 单个文件清理失败不影响其余文件
                }
            }
        }
        catch
        {
            // 忽略
        }
    }
}
