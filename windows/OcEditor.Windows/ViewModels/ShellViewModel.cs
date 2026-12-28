using System.Collections.ObjectModel;
using System.Net.Security;
using System.Security.Cryptography.X509Certificates;
using System.Text.Json;
using OcEditor.Protocol.Generated;
using OcEditor.Windows.Infra;
using OcEditor.Windows.Models;
using OcEditor.Windows.Services;

namespace OcEditor.Windows.ViewModels;

/// <summary>宿主外壳视图模型：连接、工程、模组注册表、主题与状态。</summary>
public sealed class ShellViewModel : ObservableObject, IAsyncDisposable
{
    private readonly ServerProcessManager _server = new();
    private readonly ModService _mods = new();
    private readonly UiRegistry _registry = new();
    private readonly ThemeService _theme = new();
    private readonly SecuritySettings _security = new();
    private readonly ConnectionSettings _connectionSettings = new();
    private V2RpcClient? _client;
    private WorkspaceRepository? _repository;
    private ProjectDocument? _currentProject;
    private ProjectSummary? _selectedProject;
    private AuthIdentityView? _identity;
    private string _connectionMode = "local";
    private bool _needsLogin;
    private string _remoteUrl = string.Empty;
    private string _remoteUser = string.Empty;
    private string _localUser = string.Empty;
    private string _statusText = "正在启动…";
    private string _connectionText = "未连接";
    private string _serverText = "未启动";
    private string _themeSource = "内置";
    private string _dataDirText = string.Empty;
    private string _serverVersion = string.Empty;
    private string _firstRunAdminText = string.Empty;
    private string? _lastError;
    private bool _isBusy;
    private bool _isConnected;
    private bool _remoteMode;

    public ShellViewModel()
    {
        _mods.DeveloperMode = _security.DeveloperMode;
        Editor = new EditorViewModel(() => CurrentProject, ReportAsync, ReloadCurrentProjectAsync);
        Admin = new AdminViewModel(() => _client, ReportAsync);
        _server.StateChanged += (_, message) => ServerText = message;
        _mods.Log += message => StatusText = message;
        RefreshCommand = new AsyncRelayCommand(RefreshAsync);
        CreateProjectCommand = new AsyncRelayCommand<string?>(async parameter => await CreateProjectAsync(parameter ?? "未命名工程", string.Empty));
        OpenProjectCommand = new AsyncRelayCommand<ProjectSummary?>(async project =>
        {
            if (project is not null) await OpenProjectAsync(project.Id);
        });
        SaveCommand = new AsyncRelayCommand(async () => await Editor.SaveAsync(true));
        SnapshotCommand = new AsyncRelayCommand(Editor.CreateSnapshotAsync);
        RestartServerCommand = new AsyncRelayCommand(RestartServerAsync);
        ApplyThemeCommand = new RelayCommand(ApplyTheme);
        RunCommandCommand = new AsyncRelayCommand<CommandDescriptor?>(async command =>
        {
            if (command is not null) await RunModCommandAsync(command);
        });
    }

    public EditorViewModel Editor { get; }
    public AdminViewModel Admin { get; }
    public V2RpcClient? Client => _client;
    public ConnectionSettings ConnectionSettings => _connectionSettings;
    /// <summary>身份（含权限标识）变化时触发，供主窗口重建导航并刷新管理入口。</summary>
    public event Action? IdentityChanged;
    public ObservableCollection<TabDescriptor> Tabs { get; } = new();
    public ObservableCollection<CommandDescriptor> Commands { get; } = new();
    public ObservableCollection<ProjectSummary> Projects { get; } = new();
    public ObservableCollection<EntityRow> Characters { get; } = new();
    public ObservableCollection<EntityRow> WorldEntries { get; } = new();
    public ObservableCollection<AssetRow> Assets { get; } = new();
    public ObservableCollection<HistoryRow> History { get; } = new();
    public ObservableCollection<ModInfo> ModsList { get; } = new();
    public IReadOnlyList<TabDescriptor> BuiltinTabs => UiRegistry.BuiltinTabs;

    /// <summary>统一日志内存缓冲（供「日志」页绑定）。</summary>
    public ObservableCollection<AppLogEntry> Logs => AppLog.Entries;
    public AppLogLevel LogLevel => AppLog.MinLevel;
    /// <summary>当前账号是否拥有 server.logs.read（决定日志页能否拉取服务端运行日志）。</summary>
    public bool HasServerLogsPermission => Identity?.HasPermission("server.logs.read") ?? false;
    public WorkspaceRepository? Repository => _repository;

    public void SetLogLevel(AppLogLevel level)
    {
        AppLog.SetMinLevel(level);
        AppLog.Info("host", $"日志级别切换为 {AppLog.LevelName(level)}");
        OnPropertyChanged(nameof(LogLevel));
    }

    public ProjectDocument? CurrentProject
    {
        get => _currentProject;
        private set
        {
            if (!SetProperty(ref _currentProject, value)) return;
            Raise(nameof(ProjectTitle), nameof(ProjectSubtitle), nameof(HasProject), nameof(OverviewText));
        }
    }

    public ProjectSummary? SelectedProject
    {
        get => _selectedProject;
        set => SetProperty(ref _selectedProject, value);
    }

    public bool HasProject => CurrentProject is not null;
    public string ProjectTitle => CurrentProject?.Name ?? "未打开工程";
    public string ProjectSubtitle => CurrentProject is null
        ? "新建或打开一个工程开始"
        : $"修订 {CurrentProject.Revision} · {CurrentProject.TotalEntities} 个实体 · {Assets.Count} 个素材";
    public string OverviewText => CurrentProject is null
        ? "尚未打开工程。"
        : $"角色 {CurrentProject.Characters.Count} · 世界观 {CurrentProject.WorldEntries.Count} · 文档 {CurrentProject.Documents.Count} · 关系 {CurrentProject.Relations.Count} · 事件 {CurrentProject.Events.Count} · 地图 {CurrentProject.Maps.Count}";

    public string StatusText
    {
        get => _statusText;
        set => SetProperty(ref _statusText, value);
    }
    public string ConnectionText
    {
        get => _connectionText;
        private set => SetProperty(ref _connectionText, value);
    }
    public string ServerText
    {
        get => _serverText;
        private set => SetProperty(ref _serverText, value);
    }
    public string ThemeSource
    {
        get => _themeSource;
        private set => SetProperty(ref _themeSource, value);
    }
    public string DataDirText
    {
        get => _dataDirText;
        private set => SetProperty(ref _dataDirText, value);
    }
    public string ServerVersion
    {
        get => _serverVersion;
        private set => SetProperty(ref _serverVersion, value);
    }
    /// <summary>首启管理员提示；空字符串表示本次启动没有新建管理员。</summary>
    public string FirstRunAdminText
    {
        get => _firstRunAdminText;
        private set => SetProperty(ref _firstRunAdminText, value);
    }
    public string? LastError
    {
        get => _lastError;
        private set
        {
            if (SetProperty(ref _lastError, value)) OnPropertyChanged(nameof(HasError));
        }
    }
    public bool HasError => !string.IsNullOrEmpty(LastError);
    public bool IsBusy
    {
        get => _isBusy;
        private set => SetProperty(ref _isBusy, value);
    }
    public bool IsConnected
    {
        get => _isConnected;
        private set => SetProperty(ref _isConnected, value);
    }

    /// <summary>当前连接模式：local（内置服务）或 remote（远程服务器）。</summary>
    public string ConnectionMode
    {
        get => _connectionMode;
        private set
        {
            if (SetProperty(ref _connectionMode, value))
            {
                OnPropertyChanged(nameof(IsRemoteMode));
                OnPropertyChanged(nameof(IsLocalMode));
                OnPropertyChanged(nameof(ModeText));
            }
        }
    }
    public bool IsRemoteMode => ConnectionMode == "remote";
    public bool IsLocalMode => !IsRemoteMode;
    public string ModeText => IsRemoteMode ? "远程服务器" : "内置服务";

    /// <summary>登录后的身份；未登录时为 null（不存在任何本地/回环虚拟身份）。</summary>
    public AuthIdentityView? Identity
    {
        get => _identity;
        private set
        {
            if (!SetProperty(ref _identity, value)) return;
            OnPropertyChanged(nameof(IdentityText));
            OnPropertyChanged(nameof(CanAdmin));
            OnPropertyChanged(nameof(HasServerLogsPermission));
            Admin.NotifyIdentityChanged();
            IdentityChanged?.Invoke();
        }
    }
    public string IdentityText => Identity is null
        ? "未登录"
        : $"{Identity.Username}（{Identity.DisplayName}） · {Identity.Role} · {Identity.Permissions.Count} 项权限";
    public bool CanAdmin => Identity is not null && Identity.Permissions.Count > 0;
    public bool NeedsLogin
    {
        get => _needsLogin;
        private set
        {
            if (SetProperty(ref _needsLogin, value)) OnPropertyChanged(nameof(IsLoggedIn));
        }
    }
    public bool IsLoggedIn => !NeedsLogin && Identity is not null;

    public string RemoteUrl
    {
        get => _remoteUrl;
        set => SetProperty(ref _remoteUrl, value);
    }
    public string RemoteUser
    {
        get => _remoteUser;
        set => SetProperty(ref _remoteUser, value);
    }
    public string LocalUser
    {
        get => _localUser;
        set => SetProperty(ref _localUser, value);
    }

    /// <summary>连接时出现不受信任证书的确认入口；由主窗口注入 ContentDialog。</summary>
    public Func<CertificateChallenge, Task<CertificateDecision>>? CertificatePrompt { get; set; }

    /// <summary>开发者模式：允许未签名模组，并允许信任自签服务器证书。</summary>
    public bool DeveloperMode
    {
        get => _security.DeveloperMode;
        set
        {
            if (value == _security.DeveloperMode) return;
            _security.DeveloperMode = value;
            _mods.DeveloperMode = value;
            OnPropertyChanged();
            Raise(nameof(TrustedCertificatesHint));
        }
    }

    public ObservableCollection<TrustedCertificateRow> TrustedCertificates { get; } = new();

    public string TrustedCertificatesHint => DeveloperMode
        ? "仅在本应用内生效，不写入 Windows 根证书存储；过期或主机名不匹配的证书不会进入列表。"
        : "开发者模式已关闭：已保存的证书信任暂不生效，连接自签服务器会被直接拒绝。";

    public AsyncRelayCommand RefreshCommand { get; }
    public AsyncRelayCommand<string?> CreateProjectCommand { get; }
    public AsyncRelayCommand<ProjectSummary?> OpenProjectCommand { get; }
    public AsyncRelayCommand SaveCommand { get; }
    public AsyncRelayCommand SnapshotCommand { get; }
    public AsyncRelayCommand RestartServerCommand { get; }
    public RelayCommand ApplyThemeCommand { get; }
    public AsyncRelayCommand<CommandDescriptor?> RunCommandCommand { get; }

    public string DataDirectory =>
        Environment.GetEnvironmentVariable("OCEDITOR_DATA_DIR") is { Length: > 0 } custom
            ? custom
            : Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "OCEditor", "native-data");

    public async Task InitializeAsync()
    {
        IsBusy = true;
        StatusText = "正在加载模组…";
        try
        {
            _mods.LoadInstalled();
            _mods.StartEnabled();
            RefreshMods();
            RefreshTrustedCertificates();
            ApplyTheme();

            var envRemote = Environment.GetEnvironmentVariable("OCEDITOR_REMOTE_URL");
            if (!string.IsNullOrWhiteSpace(envRemote))
            {
                // 自动化/冒烟：环境变量提供远程地址与账号密码
                _remoteMode = true;
                ConnectionMode = "remote";
                RemoteUrl = envRemote;
                RemoteUser = (Environment.GetEnvironmentVariable("OCEDITOR_REMOTE_USER") ?? string.Empty).Trim();
                var normalized = NormalizeRemoteUrl(envRemote);
                RemoteUrl = normalized.DisplayUrl;
                var password = Environment.GetEnvironmentVariable("OCEDITOR_REMOTE_PASSWORD");
                if (string.IsNullOrEmpty(password))
                {
                    NeedsLogin = true;
                    ConnectionText = "未连接";
                    StatusText = "远程模式：请在设置中输入密码登录";
                }
                else
                {
                    await ConnectCoreAsync(normalized.Endpoint, RemoteUser, password);
                }
                return;
            }

            _connectionSettings.Load();
            if (_connectionSettings.IsRemote)
            {
                _remoteMode = true;
                ConnectionMode = "remote";
                RemoteUrl = _connectionSettings.RemoteUrl;
                RemoteUser = _connectionSettings.RemoteUser;
                NeedsLogin = true;
                ConnectionText = "未连接";
                StatusText = "远程模式：请在设置中登录";
                return;
            }

            _remoteMode = false;
            ConnectionMode = "local";
            LocalUser = _connectionSettings.LocalUser;
            var ready = await StartLocalServerAsync();
            var firstRun = _server.FirstRunAdmin;
            if (firstRun is not null)
            {
                // 首次启动：用首启管理员凭据自动登录一次（密码只在内存使用，不落盘）
                LocalUser = firstRun.User;
                await ConnectCoreAsync(new Uri(ready.WsUrl), firstRun.User, firstRun.Password);
                _connectionSettings.Mode = "local";
                _connectionSettings.LocalUser = firstRun.User;
                _connectionSettings.Save();
            }
            else
            {
                if (string.IsNullOrEmpty(LocalUser)) LocalUser = "admin";
                NeedsLogin = true;
                ConnectionText = "未连接";
                StatusText = "内置服务已启动，请在设置中输入账号密码登录";
            }
        }
        catch (Exception error)
        {
            LastError = error.Message;
            StatusText = "初始化失败";
            ConnectionText = "未连接";
            IsConnected = false;
            NeedsLogin = true;
            Identity = null;
        }
        finally
        {
            IsBusy = false;
        }
    }

    /// <summary>启动（或复用）内置服务并读取首启管理员提示；不包含任何免登录逻辑。</summary>
    public async Task<ServerReadyInfo> StartLocalServerAsync()
    {
        StatusText = "正在启动内置服务端…";
        var ready = await _server.StartAsync(DataDirectory);
        FirstRunAdminText = _server.FirstRunAdmin?.Notice ?? string.Empty;
        ServerText = $"本机 {ready.Port}";
        return ready;
    }

    /// <summary>以账号密码登录内置服务；成功后保存 mode=local 与用户名（不保存密码）。</summary>
    public async Task ConnectLocalAsync(string username, string password)
    {
        LastError = null;
        IsBusy = true;
        try
        {
            var user = (username ?? string.Empty).Trim();
            if (user.Length == 0) throw new InvalidOperationException("请填写用户名");
            if (string.IsNullOrEmpty(password)) throw new InvalidOperationException("请填写密码");
            await DisconnectClientAsync();
            _remoteMode = false;
            ConnectionMode = "local";
            LocalUser = user;
            _connectionSettings.Mode = "local";
            _connectionSettings.LocalUser = user;
            _connectionSettings.Save();
            var ready = await StartLocalServerAsync();
            await ConnectCoreAsync(new Uri(ready.WsUrl), user, password);
            AppLog.Info("user", $"登录内置服务成功 用户={user}");
        }
        catch (Exception error)
        {
            ApplyConnectFailure(error, "内置服务登录失败");
        }
        finally
        {
            IsBusy = false;
        }
    }

    /// <summary>停止内置服务并以账号密码连接远程服务器；成功后保存 mode=remote、地址与用户名（不保存密码）。</summary>
    public async Task ConnectRemoteAsync(string url, string username, string password)
    {
        LastError = null;
        IsBusy = true;
        try
        {
            var user = (username ?? string.Empty).Trim();
            if (user.Length == 0) throw new InvalidOperationException("请填写用户名");
            if (string.IsNullOrEmpty(password)) throw new InvalidOperationException("请填写密码");
            var normalized = NormalizeRemoteUrl(url);
            await DisconnectClientAsync();
            _server.Stop();
            ServerText = "内置服务已停止";
            _remoteMode = true;
            ConnectionMode = "remote";
            NeedsLogin = true;
            RemoteUrl = normalized.DisplayUrl;
            RemoteUser = user;
            _connectionSettings.Mode = "remote";
            _connectionSettings.RemoteUrl = normalized.DisplayUrl;
            _connectionSettings.RemoteUser = user;
            _connectionSettings.Save();
            await ConnectCoreAsync(normalized.Endpoint, user, password);
            AppLog.Info("user", $"连接远程服务器成功 {normalized.DisplayUrl} 用户={user}");
        }
        catch (Exception error)
        {
            ApplyConnectFailure(error, "远程服务器连接失败");
        }
        finally
        {
            IsBusy = false;
        }
    }

    /// <summary>切换到远程模式：断开当前连接并停止内置服务，等待用户在设置页登录。</summary>
    public async Task SwitchToRemoteModeAsync()
    {
        LastError = null;
        IsBusy = true;
        try
        {
            await DisconnectClientAsync();
            _server.Stop();
            _remoteMode = true;
            ConnectionMode = "remote";
            NeedsLogin = true;
            ConnectionText = "未连接";
            ServerText = "内置服务已停止";
            StatusText = "远程模式：请在设置中登录";
            RemoteUrl = _connectionSettings.RemoteUrl;
            RemoteUser = _connectionSettings.RemoteUser;
            _connectionSettings.Mode = "remote";
            _connectionSettings.Save();
            AppLog.Info("user", "切换到远程服务器模式");
        }
        catch (Exception error)
        {
            LastError = error.Message;
            AppLog.Warn("user", $"切换到远程服务器模式失败：{error.Message}");
        }
        finally
        {
            IsBusy = false;
        }
        await Task.CompletedTask;
    }

    /// <summary>切回内置服务：启动内置服务并等待用户输入账号密码登录（不自动登录）。</summary>
    public async Task SwitchToLocalModeAsync()
    {
        LastError = null;
        IsBusy = true;
        try
        {
            await DisconnectClientAsync();
            _remoteMode = false;
            ConnectionMode = "local";
            NeedsLogin = true;
            ConnectionText = "未连接";
            LocalUser = _connectionSettings.LocalUser;
            await StartLocalServerAsync();
            if (_server.FirstRunAdmin is { } first) LocalUser = first.User;
            if (string.IsNullOrEmpty(LocalUser)) LocalUser = "admin";
            _connectionSettings.Mode = "local";
            _connectionSettings.LocalUser = LocalUser;
            _connectionSettings.Save();
            StatusText = "内置服务已启动，请在设置中输入账号密码登录";
            AppLog.Info("user", "切换到内置服务模式");
        }
        catch (Exception error)
        {
            LastError = error.Message;
            AppLog.Warn("user", $"切换到内置服务模式失败：{error.Message}");
            ConnectionText = "连接失败";
            StatusText = "内置服务启动失败";
        }
        finally
        {
            IsBusy = false;
        }
    }

    public async Task RestartServerAsync()
    {
        if (_remoteMode)
        {
            StatusText = "远程模式：请在连接方式中重新登录";
            NeedsLogin = true;
            await Task.CompletedTask;
            return;
        }
        await SwitchToLocalModeAsync();
    }

    private async Task ConnectCoreAsync(Uri endpoint, string username, string password)
    {
        await DisconnectClientAsync();
        StatusText = "正在握手…";
        var (client, info) = await ConnectWithTrustAsync(endpoint, username, password);
        _client = client;
        _repository = new WorkspaceRepository(_client);
        Editor.AttachRepository(_repository);
        DataDirText = info.DataDir;
        ServerVersion = $"{info.Version} · api v{info.ApiVersion} · schema {info.SchemaHash}";
        ConnectionText = "已连接（v2）";
        IsConnected = true;
        NeedsLogin = false;
        ServerText = _remoteMode ? $"远程 {client.Endpoint}" : $"本机 {endpoint.Port}";
        Identity = info.Identity;
        await RefreshAsync();
        StatusText = Identity is null ? "已连接（未取得身份）" : $"就绪 · {Identity.Username}（{Identity.Role}）";
    }

    private async Task DisconnectClientAsync()
    {
        if (_client is not null)
        {
            try
            {
                await _client.DisposeAsync();
            }
            catch
            {
                // 忽略断开异常
            }
            _client = null;
        }
        _repository = null;
        Editor.AttachRepository(null);
        IsConnected = false;
        Identity = null;
    }

    private void ApplyConnectFailure(Exception error, string stage)
    {
        AppLog.Warn("user", $"{stage}：{error.Message}");
        LastError = error.Message;
        ConnectionText = "连接失败";
        IsConnected = false;
        NeedsLogin = true;
        Identity = null;
        StatusText = stage;
    }

    private static (string DisplayUrl, Uri Endpoint) NormalizeRemoteUrl(string raw)
    {
        var text = (raw ?? string.Empty).Trim();
        if (text.Length == 0) throw new InvalidOperationException("请填写服务器地址");
        if (!text.Contains("://", StringComparison.Ordinal)) text = "https://" + text;
        if (!Uri.TryCreate(text, UriKind.Absolute, out var uri))
        {
            throw new InvalidOperationException("服务器地址格式不正确");
        }
        var scheme = uri.Scheme.ToLowerInvariant();
        if (scheme is not ("http" or "https" or "ws" or "wss"))
        {
            throw new InvalidOperationException("服务器地址仅支持 http / https / ws / wss");
        }
        var secure = scheme is "https" or "wss";
        var builder = new UriBuilder(uri);
        if (uri.IsDefaultPort) builder.Port = 4318;
        var wsPath = builder.Path.Contains("/ws/", StringComparison.Ordinal) ? builder.Path : "/ws/v2";
        var endpoint = new Uri($"{(secure ? "wss" : "ws")}://{builder.Host}:{builder.Port}{wsPath}");
        var display = $"{(secure ? "https" : "http")}://{builder.Host}:{builder.Port}";
        return (display, endpoint);
    }

    /// <summary>
    /// 建立连接。首次 TLS 校验失败时记录证书并拒绝；开发者模式开启且注入了确认入口时，
    /// 弹窗询问一次，再按「信任并继续」或「仅本次」重建连接。
    /// </summary>
    private async Task<(V2RpcClient Client, V2RpcClient.ServerInfoView Info)> ConnectWithTrustAsync(
        Uri endpoint, string? loginUser, string? loginPassword)
    {
        string? sessionOverride = null;
        for (var attempt = 0; attempt < 2; attempt++)
        {
            var policy = new ServerCertificatePolicy(
                DeveloperMode, _security.Snapshot(), endpoint.Host, sessionOverride);
            var client = new V2RpcClient(endpoint, policy);
            client.ConnectionStateChanged += state => ConnectionText = state switch
            {
                "connecting" => "连接中…",
                "connected" => "已连接（v2）",
                "disconnected" => "已断开",
                _ => state
            };
            try
            {
                var info = await client.ConnectAsync(loginUser, loginPassword);
                return (client, info);
            }
            catch (TlsTrustRequiredException challenged)
                when (attempt == 0 && DeveloperMode && CertificatePrompt is not null)
            {
                await client.DisposeAsync();
                var decision = await CertificatePrompt(challenged.Challenge);
                if (decision == CertificateDecision.Cancel)
                {
                    throw new RpcException("tls_certificate", "已取消：服务器证书不受信任");
                }
                if (decision == CertificateDecision.TrustAndContinue && _security.Trust(challenged.Challenge))
                {
                    RefreshTrustedCertificates();
                    sessionOverride = null;
                }
                else
                {
                    sessionOverride = challenged.Challenge.Thumbprint;
                }
            }
            catch
            {
                await client.DisposeAsync();
                throw;
            }
        }
        throw new RpcException("tls_certificate", "服务器证书不被信任，连接已取消");
    }

    public void RefreshTrustedCertificates()
    {
        TrustedCertificates.Clear();
        foreach (var entry in _security.Snapshot().OrderByDescending(item => item.AddedAt, StringComparer.Ordinal))
        {
            TrustedCertificates.Add(new TrustedCertificateRow { Entry = entry });
        }
    }

    /// <summary>从 .cer / .crt / .pem 导入公钥证书；过期或尚未生效的证书拒绝导入。</summary>
    public async Task ImportTrustedCertificateAsync(string path)
    {
        if (!DeveloperMode)
        {
            LastError = "请先开启开发者模式，再导入证书";
            return;
        }
        try
        {
            using var certificate = LoadPublicCertificate(path);
            var challenge = CertificateChallenge.FromCertificate(
                certificate, "导入", SslPolicyErrors.RemoteCertificateChainErrors);
            if (!challenge.CanPersistTrust)
            {
                LastError = $"证书不可加入信任列表：{challenge.Problems}";
                return;
            }
            if (!_security.Trust(challenge))
            {
                LastError = "证书不可加入信任列表";
                return;
            }
            RefreshTrustedCertificates();
            StatusText = $"已信任证书：{challenge.Subject}";
        }
        catch (Exception error)
        {
            LastError = $"导入证书失败：{error.Message}";
        }
        await Task.CompletedTask;
    }

    public void RemoveTrustedCertificate(TrustedCertificateRow row)
    {
        if (!_security.Remove(row.Entry.Thumbprint)) return;
        RefreshTrustedCertificates();
        StatusText = $"已移除证书信任：{row.Subject}";
    }

    private static X509Certificate2 LoadPublicCertificate(string path)
    {
        var text = File.ReadAllText(path);
        if (text.Contains("BEGIN CERTIFICATE", StringComparison.Ordinal))
        {
            return X509Certificate2.CreateFromPem(text);
        }
        return new X509Certificate2(File.ReadAllBytes(path));
    }

    public async Task RefreshAsync()
    {
        if (_repository is null) return;
        try
        {
            var list = await _repository.ListProjectsAsync();
            Projects.Clear();
            foreach (var project in list) Projects.Add(project);
            if (CurrentProject is not null)
            {
                var match = list.FirstOrDefault(item => item.Id == CurrentProject.Id);
                if (match is not null) SelectedProject = match;
                await ReloadCurrentProjectAsync(CurrentProject);
            }
            else if (list.Count > 0)
            {
                await OpenProjectAsync(list[0].Id);
            }
            Raise(nameof(ProjectSubtitle));
        }
        catch (Exception error)
        {
            LastError = error.Message;
        }
    }

    public async Task OpenProjectAsync(string id)
    {
        if (_repository is null) return;
        IsBusy = true;
        try
        {
            var project = await _repository.LoadProjectAsync(id);
            CurrentProject = project;
            SelectedProject = Projects.FirstOrDefault(item => item.Id == id);
            FillCollections(project);
            Editor.Load(project);
            await Editor.LoadSnapshotsAsync();
            await LoadHistoryAsync();
            var opened = _mods.Broadcast(ModAbiConstants.Events.ProjectOpened,
                JsonSerializer.Serialize(new { projectId = project.Id, project.Name, project.Revision }));
            foreach (var (modId, ret, result) in opened)
            {
                if (ret < 0) StatusText = $"模组 {modId} projectOpened 返回 {ret} {result}";
            }
            StatusText = $"已打开《{project.Name}》";
            AppLog.Info("user", $"打开工程《{project.Name}》 rev {project.Revision}");
        }
        catch (Exception error)
        {
            AppLog.Warn("user", $"打开工程失败：{error.Message}");
            LastError = error.Message;
            StatusText = "打开工程失败";
        }
        finally
        {
            IsBusy = false;
        }
    }

    public async Task CreateProjectAsync(string name, string description)
    {
        if (_repository is null) return;
        IsBusy = true;
        try
        {
            var meta = await _repository.CreateProjectAsync(name.Trim(), description);
            await RefreshAsync();
            await OpenProjectAsync(meta.Id);
            StatusText = $"已创建《{meta.Name}》";
            AppLog.Info("user", $"创建工程《{meta.Name}》");
        }
        catch (Exception error)
        {
            AppLog.Warn("user", $"创建工程失败：{error.Message}");
            LastError = error.Message;
        }
        finally
        {
            IsBusy = false;
        }
    }

    public async Task DeleteProjectAsync(ProjectSummary project, bool purge)
    {
        if (_repository is null) return;
        IsBusy = true;
        try
        {
            await _repository.DeleteProjectAsync(project.Id, purge);
            if (CurrentProject?.Id == project.Id)
            {
                CurrentProject = null;
                Editor.Load(new ProjectDocument { Id = string.Empty, Name = string.Empty, Revision = 0 });
                FillCollections(null);
            }
            await RefreshAsync();
            StatusText = purge ? $"已彻底删除《{project.Name}》" : $"《{project.Name}》已移入回收站";
            AppLog.Info("user", purge ? $"彻底删除工程《{project.Name}》" : $"工程《{project.Name}》移入回收站");
        }
        catch (Exception error)
        {
            AppLog.Warn("user", $"删除工程失败：{error.Message}");
            LastError = error.Message;
        }
        finally
        {
            IsBusy = false;
        }
    }

    private async Task ReloadCurrentProjectAsync(ProjectDocument project)
    {
        if (_repository is null) return;
        var loaded = await _repository.LoadProjectAsync(project.Id);
        CurrentProject = loaded;
        FillCollections(loaded);
        Editor.Load(loaded);
    }

    private void FillCollections(ProjectDocument? project)
    {
        Characters.Clear();
        WorldEntries.Clear();
        Assets.Clear();
        if (project is not null)
        {
            foreach (var item in project.Characters) Characters.Add(item);
            foreach (var item in project.WorldEntries) WorldEntries.Add(item);
            foreach (var asset in project.AssetIndex)
            {
                Assets.Add(new AssetRow
                {
                    Id = Oc.Str(asset, "id"),
                    Name = Oc.Str(asset, "name"),
                    Mime = Oc.Str(asset, "mime"),
                    Size = Oc.Long(asset, "size")
                });
            }
        }
        Raise(nameof(ProjectSubtitle), nameof(OverviewText));
    }

    private async Task LoadHistoryAsync()
    {
        History.Clear();
        if (_repository is null || CurrentProject is null) return;
        try
        {
            var list = await _repository.ListHistoryAsync(CurrentProject.Id, 50);
            foreach (var item in list)
            {
                History.Add(new HistoryRow
                {
                    Id = Oc.Str(item, "id"),
                    Revision = Oc.Long(item, "revision"),
                    Source = Oc.Str(item, "source"),
                    Label = Oc.Str(item, "label"),
                    CreatedAt = Oc.Str(item, "createdAt")
                });
            }
        }
        catch (Exception error)
        {
            StatusText = $"读取历史失败：{error.Message}";
        }
    }

    // ------------------------------------------------------------------ 模组

    public void RefreshMods()
    {
        ModsList.Clear();
        foreach (var mod in _mods.Mods.OrderBy(item => item.Name, StringComparer.OrdinalIgnoreCase))
        {
            ModsList.Add(mod);
        }
        _registry.Rebuild(ModsList);
        Tabs.Clear();
        foreach (var tab in _registry.Tabs) Tabs.Add(tab);
        Commands.Clear();
        foreach (var command in _registry.Commands) Commands.Add(command);
    }

    public async Task InstallModAsync(string path)
    {
        IsBusy = true;
        try
        {
            await _mods.InstallAsync(path);
            _mods.StartEnabled();
            RefreshMods();
            ApplyTheme();
            StatusText = $"已安装模组：{Path.GetFileName(path)}";
            AppLog.Info("user", $"安装模组 {Path.GetFileName(path)}");
        }
        catch (Exception error)
        {
            AppLog.Warn("user", $"安装模组失败：{error.Message}");
            LastError = $"安装模组失败：{error.Message}";
        }
        finally
        {
            IsBusy = false;
        }
    }

    public void ToggleMod(ModInfo mod)
    {
        _mods.SetEnabled(mod.Id, !mod.Enabled);
        RefreshMods();
        ApplyTheme();
        StatusText = mod.Enabled ? $"已禁用模组 {mod.Name}" : $"已启用模组 {mod.Name}";
        AppLog.Info("user", mod.Enabled ? $"禁用模组 {mod.Name} {mod.Version}" : $"启用模组 {mod.Name} {mod.Version}");
        if (!string.IsNullOrEmpty(mod.DisabledReason)) LastError = mod.DisabledReason;
    }

    public void UninstallMod(ModInfo mod)
    {
        _mods.Uninstall(mod.Id);
        RefreshMods();
        ApplyTheme();
        StatusText = $"已卸载模组 {mod.Name}";
        AppLog.Info("user", $"卸载模组 {mod.Name}");
    }

    public void ApplyTheme()
    {
        var tokens = _mods.CollectTheme();
        ThemeSource = _mods.ThemeSource();
        if (tokens.Count == 0) _theme.ApplyDefaults();
        else _theme.ApplyOverrides(ThemeSource, tokens);
    }

    public async Task RunModCommandAsync(CommandDescriptor command)
    {
        var (ret, result) = _mods.RunCommand(command);
        StatusText = ret >= 0 ? $"模组命令 {command.Title} 返回 {ret}：{result}" : $"模组命令失败（{ret}）：{result}";
        await Task.CompletedTask;
    }

    public void NotifyTabLoad(TabDescriptor tab)
    {
        if (tab.ModId is null) return;
        var results = _mods.Broadcast(ModAbiConstants.Events.TabLoad, JsonSerializer.Serialize(new { tabId = tab.Id }));
        foreach (var (modId, ret, result) in results)
        {
            if (ret < 0) StatusText = $"模组 {modId} tabLoad 返回 {ret} {result}";
        }
    }

    public async Task ExportAsync(string format)
    {
        if (_repository is null || CurrentProject is null) return;
        try
        {
            var binary = await _repository.ExportAsync(CurrentProject.Id, format);
            var directory = ExportDirectory;
            Directory.CreateDirectory(directory);
            var extension = format switch { "html" => ".html", "md" => ".md", "oce" => ".oce", _ => ".json" };
            var path = Path.Combine(directory, $"{CurrentProject.Name}-{DateTime.Now:yyyyMMdd-HHmmss}{extension}");
            await File.WriteAllBytesAsync(path, binary.Bytes);
            StatusText = $"已导出到 {path}";
            AppLog.Info("user", $"导出工程《{CurrentProject.Name}》格式 {format} 到 {path}");
        }
        catch (Exception error)
        {
            AppLog.Warn("user", $"导出工程失败：{error.Message}");
            LastError = $"导出失败：{error.Message}";
        }
    }

    public async Task DownloadAssetAsync(AssetRow asset)
    {
        if (_repository is null || CurrentProject is null) return;
        try
        {
            var binary = await _repository.DownloadAssetAsync(CurrentProject.Id, asset.Id);
            var directory = Path.Combine(ExportDirectory, "assets");
            Directory.CreateDirectory(directory);
            var path = Path.Combine(directory, $"{CurrentProject.Id}-{binary.Filename}");
            await File.WriteAllBytesAsync(path, binary.Bytes);
            StatusText = $"素材已保存到 {path}";
            AppLog.Info("user", $"下载素材 {asset.Name} 到 {path}");
        }
        catch (Exception error)
        {
            AppLog.Warn("user", $"下载素材失败：{error.Message}");
            LastError = $"下载素材失败：{error.Message}";
        }
    }

    public async Task DeleteAssetAsync(AssetRow asset)
    {
        if (_repository is null || CurrentProject is null) return;
        try
        {
            await _repository.DeleteAssetAsync(CurrentProject.Id, asset.Id);
            Assets.Remove(asset);
            StatusText = $"已删除素材 {asset.Name}";
            AppLog.Info("user", $"删除素材 {asset.Name}");
            Raise(nameof(ProjectSubtitle));
        }
        catch (Exception error)
        {
            AppLog.Warn("user", $"删除素材失败：{error.Message}");
            LastError = $"删除素材失败：{error.Message}";
        }
    }

    private static string ExportDirectory => Path.Combine(
        Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "OCEditor", "exports");

    public async Task ReportAsync(string message)
    {
        StatusText = message;
        await Task.CompletedTask;
    }

    public async ValueTask DisposeAsync()
    {
        try
        {
            if (CurrentProject is not null) _mods.Broadcast(ModAbiConstants.Events.ProjectClosed,
                JsonSerializer.Serialize(new { projectId = CurrentProject.Id }));
        }
        catch
        {
            // 忽略
        }
        AppLog.Info("host", "Windows 宿主正在关闭");
        if (_client is not null) await _client.DisposeAsync();
        _mods.Dispose();
        _server.Dispose();
    }
}

public sealed class AssetRow
{
    public string Id { get; init; } = string.Empty;
    public string Name { get; init; } = string.Empty;
    public string Mime { get; init; } = string.Empty;
    public long Size { get; init; }
    public string Subtitle => $"{Mime} · {FormatSize(Size)}";

    private static string FormatSize(long bytes) => bytes switch
    {
        < 1024 => $"{bytes} B",
        < 1024 * 1024 => $"{bytes / 1024.0:0.#} KiB",
        _ => $"{bytes / (1024.0 * 1024.0):0.##} MiB"
    };
}

public sealed class HistoryRow
{
    public string Id { get; init; } = string.Empty;
    public long Revision { get; init; }
    public string Source { get; init; } = string.Empty;
    public string Label { get; init; } = string.Empty;
    public string CreatedAt { get; init; } = string.Empty;
    public string Display => $"rev {Revision} · {Source}" + (string.IsNullOrEmpty(Label) ? string.Empty : $" · {Label}");
}
