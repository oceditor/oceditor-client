using System.Collections.ObjectModel;
using Microsoft.UI.Xaml;
using Microsoft.UI.Xaml.Controls;
using Microsoft.UI.Xaml.Media;
using Microsoft.UI.Xaml.Navigation;
using OcEditor.Windows.Services;
using OcEditor.Windows.ViewModels;

namespace OcEditor.Windows.Views;

/// <summary>
/// 统一日志页：合并本机环形缓冲与远程服务端运行日志（admin.logs.list，1.5 秒增量轮询），
/// 支持级别/来源/关键字筛选、调试模式切换、清空本机与导出到 &lt;dataDir&gt;/exports/logs/。
/// </summary>
public sealed partial class LogsPage : Page
{
    private const int MaxRows = 1000;
    private const int MaxRemoteEntries = 2000;

    private ShellViewModel? _shell;
    private readonly ObservableCollection<LogRow> _rows = new();
    private readonly List<ServerLogEntry> _remoteEntries = new();
    private readonly List<LogRowItem> _lastItems = new();
    private readonly HashSet<string> _expanded = new(StringComparer.Ordinal);
    private readonly DispatcherTimer _renderTimer = new() { Interval = TimeSpan.FromMilliseconds(150) };
    private readonly DispatcherTimer _pollTimer = new() { Interval = TimeSpan.FromMilliseconds(1500) };
    private readonly HashSet<string> _knownSources = new(StringComparer.Ordinal);
    private bool _initialized;
    private bool _dirty = true;
    private bool _polling;
    private bool _suppressFilterEvents;
    private bool _forbidden;
    private long _lastSeq;
    private string? _pollError;

    public LogsPage()
    {
        InitializeComponent();
        LogList.ItemsSource = _rows;
        _renderTimer.Tick += (_, _) =>
        {
            if (_dirty) Rebuild();
        };
        _pollTimer.Tick += (_, _) => _ = PollAsync();
    }

    protected override void OnNavigatedTo(NavigationEventArgs e)
    {
        base.OnNavigatedTo(e);
        _shell = e.Parameter as ShellViewModel;
        _initialized = true;
        DebugToggle.IsOn = _shell?.LogLevel == AppLogLevel.Debug;
        AutoScrollToggle.IsOn = true;
        UpdatePermissionState();
        if (ServerLogToggle.IsEnabled) ServerLogToggle.IsOn = true;
        UpdateLevelBadge();
        AppLog.EntryAdded += OnEntryAdded;
        _renderTimer.Start();
        _dirty = true;
        UpdateStatus();
    }

    protected override void OnNavigatedFrom(NavigationEventArgs e)
    {
        base.OnNavigatedFrom(e);
        _initialized = false;
        AppLog.EntryAdded -= OnEntryAdded;
        _renderTimer.Stop();
        _pollTimer.Stop();
    }

    private void OnEntryAdded(AppLogEntry entry) => _dirty = true;

    private void UpdateLevelBadge()
    {
        LevelBadge.Text = $"本机最低级别：{(_shell?.LogLevel ?? AppLog.MinLevel).ToString().ToLowerInvariant()}";
    }

    private void UpdatePermissionState()
    {
        var shell = _shell;
        var connected = shell?.Repository is not null;
        var canRead = shell?.HasServerLogsPermission ?? false;
        var allowed = connected && canRead && !_forbidden;
        _suppressFilterEvents = true;
        ServerLogToggle.IsEnabled = allowed;
        if (!allowed) ServerLogToggle.IsOn = false;
        _suppressFilterEvents = false;
    }

    private void UpdateStatus()
    {
        if (_shell is null) return;
        string text;
        if (_forbidden)
        {
            text = "当前账号缺少 server.logs.read 权限，仅显示本机日志；可请管理员在角色权限中授予";
        }
        else if (ServerLogToggle.IsOn)
        {
            text = _pollError is null
                ? $"跟随服务端日志中 · 每 1.5 秒增量拉取（已收 {_remoteEntries.Count} 条）"
                : $"服务端日志拉取失败：{_pollError}（将自动重试）";
        }
        else if (_shell.Repository is null)
        {
            text = "未连接服务器：仅显示本机日志";
        }
        else if (!_shell.HasServerLogsPermission)
        {
            text = "当前账号缺少 server.logs.read 权限，仅显示本机日志；可请管理员在角色权限中授予";
        }
        else if (_shell.IsLocalMode)
        {
            text = "内置服务日志已实时汇入本机日志；开启「跟随服务端」可再拉取服务端缓冲";
        }
        else
        {
            text = "未开启服务端日志跟随：仅显示本机日志";
        }
        StatusText.Text = text;
    }

    // ------------------------------------------------------------------ 服务端轮询

    private async Task PollAsync()
    {
        var shell = _shell;
        var repository = shell?.Repository;
        if (_polling || repository is null || !ServerLogToggle.IsOn) return;
        _polling = true;
        try
        {
            var page = await repository.ListServerLogsAsync(limit: 200, afterSeq: _lastSeq > 0 ? _lastSeq : null);
            if (!_initialized || _shell != shell || shell?.Repository != repository) return;
            if (page.Logs.Count > 0)
            {
                _remoteEntries.AddRange(page.Logs);
                _lastSeq = page.Logs[^1].Seq;
                if (_remoteEntries.Count > MaxRemoteEntries)
                {
                    _remoteEntries.RemoveRange(0, _remoteEntries.Count - MaxRemoteEntries);
                }
                _dirty = true;
            }
            _pollError = null;
        }
        catch (RpcException error)
        {
            if (error.Code == "forbidden")
            {
                _forbidden = true;
                _pollError = null;
                _pollTimer.Stop();
                UpdatePermissionState();
            }
            else
            {
                _pollError = error.Code == "unknown_op" ? "服务端版本过旧，不支持查询运行日志" : error.Message;
            }
        }
        catch (Exception error)
        {
            _pollError = error.Message;
        }
        finally
        {
            _polling = false;
            UpdateStatus();
        }
    }

    private async void OnServerLogToggled(object sender, RoutedEventArgs e)
    {
        if (!_initialized) return;
        if (ServerLogToggle.IsOn)
        {
            _pollTimer.Start();
            await PollAsync();
        }
        else
        {
            _pollTimer.Stop();
        }
        _dirty = true;
        UpdateStatus();
    }

    // ------------------------------------------------------------------ 筛选与渲染

    private void OnFilterChanged(object sender, SelectionChangedEventArgs e)
    {
        if (_suppressFilterEvents || !_initialized) return;
        _dirty = true;
        Rebuild();
    }

    private void OnSearchChanged(object sender, TextChangedEventArgs e)
    {
        if (!_initialized) return;
        _dirty = true;
    }

    private void OnDebugToggled(object sender, RoutedEventArgs e)
    {
        if (!_initialized || _shell is null) return;
        var level = DebugToggle.IsOn ? AppLogLevel.Debug : AppLogLevel.Info;
        if (_shell.LogLevel != level) _shell.SetLogLevel(level);
        UpdateLevelBadge();
        _dirty = true;
    }

    private void Rebuild()
    {
        _dirty = false;
        var minLevel = SelectedLevelFilter();
        var source = (SourceFilter.SelectedItem as ComboBoxItem)?.Tag as string ?? "all";
        var keyword = SearchBox.Text?.Trim() ?? string.Empty;

        var items = new List<LogRowItem>();
        foreach (var entry in AppLog.Entries) items.Add(LogRowItem.FromLocal(entry));
        foreach (var entry in _remoteEntries) items.Add(LogRowItem.FromServer(entry));
        if (minLevel is not null) items = items.Where(item => item.Level >= minLevel.Value).ToList();
        if (source != "all") items = items.Where(item => item.Source == source).ToList();
        if (keyword.Length > 0)
        {
            items = items.Where(item => item.Message.Contains(keyword, StringComparison.OrdinalIgnoreCase)
                                        || item.Source.Contains(keyword, StringComparison.OrdinalIgnoreCase)).ToList();
        }
        items.Sort((left, right) => left.At.CompareTo(right.At));
        if (items.Count > MaxRows) items = items.Skip(items.Count - MaxRows).ToList();

        _lastItems.Clear();
        _lastItems.AddRange(items);
        UpdateSourceFilter(items);

        _rows.Clear();
        foreach (var item in items)
        {
            var expanded = _expanded.Contains(item.Key);
            var detail = expanded ? item.BuildDetail() : string.Empty;
            _rows.Add(new LogRow
            {
                Key = item.Key,
                Header = item.Header,
                Detail = detail,
                DetailVisibility = expanded ? Visibility.Visible : Visibility.Collapsed,
                LevelBrush = LevelBrush(item.Level),
                ExportLine = item.ExportLine
            });
        }
        if (AutoScrollToggle.IsOn && _rows.Count > 0)
        {
            try
            {
                LogList.ScrollIntoView(_rows[^1]);
            }
            catch
            {
                // 列表尚未布局时忽略
            }
        }
    }

    private AppLogLevel? SelectedLevelFilter()
    {
        var tag = (LevelFilter.SelectedItem as ComboBoxItem)?.Tag as string ?? "all";
        return tag switch
        {
            "debug" => AppLogLevel.Debug,
            "info" => AppLogLevel.Info,
            "warn" => AppLogLevel.Warn,
            "error" => AppLogLevel.Error,
            _ => null
        };
    }

    private void UpdateSourceFilter(List<LogRowItem> items)
    {
        var sources = items.Select(item => item.Source).Where(value => value.Length > 0)
            .Distinct(StringComparer.Ordinal).OrderBy(value => value, StringComparer.Ordinal).ToList();
        var current = (SourceFilter.SelectedItem as ComboBoxItem)?.Tag as string ?? "all";
        var existing = _knownSources;
        if (existing.Count == sources.Count && sources.All(existing.Contains)) return;

        _suppressFilterEvents = true;
        existing.Clear();
        foreach (var value in sources) existing.Add(value);
        SourceFilter.Items.Clear();
        var all = new ComboBoxItem { Content = "全部", Tag = "all", IsSelected = current == "all" };
        SourceFilter.Items.Add(all);
        ComboBoxItem? toSelect = current == "all" ? all : null;
        foreach (var value in sources)
        {
            var option = new ComboBoxItem { Content = value, Tag = value };
            SourceFilter.Items.Add(option);
            if (value == current) toSelect = option;
        }
        if (toSelect is null)
        {
            all.IsSelected = true;
            toSelect = all;
        }
        SourceFilter.SelectedItem = toSelect;
        _suppressFilterEvents = false;
    }

    private void OnLogClick(object sender, ItemClickEventArgs e)
    {
        if (e.ClickedItem is not LogRow row) return;
        if (!_expanded.Remove(row.Key)) _expanded.Add(row.Key);
        _dirty = true;
        Rebuild();
    }

    private static SolidColorBrush LevelBrush(AppLogLevel level) => new(level switch
    {
        AppLogLevel.Debug => global::Windows.UI.Color.FromArgb(255, 138, 148, 166),
        AppLogLevel.Info => global::Windows.UI.Color.FromArgb(255, 28, 36, 48),
        AppLogLevel.Warn => global::Windows.UI.Color.FromArgb(255, 179, 107, 0),
        _ => global::Windows.UI.Color.FromArgb(255, 178, 58, 58)
    });

    // ------------------------------------------------------------------ 清空与导出

    private void OnClear(object sender, RoutedEventArgs e)
    {
        AppLog.Clear();
        _remoteEntries.Clear();
        _lastSeq = 0;
        _expanded.Clear();
        _dirty = true;
        UpdateStatus();
    }

    private async void OnExport(object sender, RoutedEventArgs e)
    {
        if (_dirty || _lastItems.Count == 0) Rebuild();
        try
        {
            var dataDir = _shell?.DataDirectory ?? App.ResolveDataDirectory();
            var directory = Path.Combine(dataDir, "exports", "logs");
            Directory.CreateDirectory(directory);
            var path = Path.Combine(directory, $"oceditor-log-{DateTime.Now:yyyyMMdd-HHmmss}.log");
            var lines = _lastItems.Select(item => item.ExportLine).ToArray();
            await File.WriteAllLinesAsync(path, lines);
            StatusText.Text = $"已导出 {lines.Length} 行到 {path}";
            AppLog.Info("host", $"导出日志到 {path}（{lines.Length} 行）");
        }
        catch (Exception error)
        {
            StatusText.Text = $"导出失败：{error.Message}";
            AppLog.Warn("host", $"导出日志失败：{error.Message}");
        }
    }

    private sealed record LogRowItem(
        DateTimeOffset At,
        AppLogLevel Level,
        string Source,
        string Message,
        string? Detail,
        bool IsRemote,
        string Key)
    {
        public string Header =>
            $"[{At.ToLocalTime():HH:mm:ss}] [{Source}/{Level.ToString().ToUpperInvariant()}] {Message}";

        public string ExportLine =>
            $"[{At.ToLocalTime():yyyy-MM-dd HH:mm:ss}] [{Source}/{Level.ToString().ToUpperInvariant()}] {Message}" +
            (string.IsNullOrEmpty(Detail) ? string.Empty : Environment.NewLine + Detail);

        public string BuildDetail()
        {
            var origin = IsRemote ? "服务端" : "本机";
            var head = $"{At.ToLocalTime():yyyy-MM-dd HH:mm:ss.fff zzz} · {origin} · source={Source}";
            return string.IsNullOrEmpty(Detail) ? head : $"{head}\n{Detail}";
        }

        public static LogRowItem FromLocal(AppLogEntry entry) => new(
            entry.At, entry.Level, entry.Source, entry.Message, entry.Detail, false,
            $"L:{entry.At.UtcTicks}:{entry.Source}:{entry.Message}");

        public static LogRowItem FromServer(ServerLogEntry entry)
        {
            var at = DateTimeOffset.TryParse(entry.At, out var parsed) ? parsed : DateTimeOffset.MinValue;
            var level = Enum.TryParse<AppLogLevel>(entry.Level, true, out var parsedLevel)
                ? parsedLevel
                : AppLogLevel.Info;
            return new LogRowItem(at, level, entry.Source, entry.Message, null, true, $"S:{entry.Seq}");
        }
    }

    public sealed class LogRow
    {
        public string Key { get; init; } = string.Empty;
        public string Header { get; init; } = string.Empty;
        public string Detail { get; init; } = string.Empty;
        public string ExportLine { get; init; } = string.Empty;
        public Visibility DetailVisibility { get; init; }
        public SolidColorBrush LevelBrush { get; init; } = new(global::Windows.UI.Color.FromArgb(255, 28, 36, 48));
    }
}
