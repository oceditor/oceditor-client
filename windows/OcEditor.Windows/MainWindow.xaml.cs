using Microsoft.UI.Xaml;
using Microsoft.UI.Xaml.Controls;
using OcEditor.Windows.Models;
using OcEditor.Windows.Services;
using OcEditor.Windows.ViewModels;
using OcEditor.Windows.Views;
using Windows.Graphics;

namespace OcEditor.Windows;

public sealed partial class MainWindow : Window
{
    private const string AdminNavTag = "__admin__";
    private readonly ShellViewModel _shell;
    private bool _initialized;
    private string? _selectedTabId;

    public MainWindow(ShellViewModel shell)
    {
        InitializeComponent();
        _shell = shell;
        _shell.CertificatePrompt = ShowCertificatePromptAsync;
        RootGrid.DataContext = shell;
        Title = "OCEditor";
        try
        {
            AppWindow.Resize(new SizeInt32(1280, 860));
        }
        catch
        {
            // 某些环境不支持调整窗口尺寸
        }

        _shell.Tabs.CollectionChanged += (_, _) => RebuildNavigation();
        _shell.Commands.CollectionChanged += (_, _) => RebuildCommands();
        // 连接/切换账号后身份变化：重建导航（更新「服务器管理」入口）
        _shell.IdentityChanged += () => DispatcherQueue.TryEnqueue(() => RebuildNavigation(forceSelect: true));
        Activated += OnActivated;
        Closed += OnClosed;
    }

    private async void OnActivated(object sender, WindowActivatedEventArgs args)
    {
        if (_initialized) return;
        _initialized = true;
        RebuildNavigation();
        RebuildCommands();
        await _shell.InitializeAsync();
        RebuildNavigation();
        RebuildCommands();
        if (_shell.NeedsLogin && !_shell.CanAdmin)
        {
            // 未登录时自动进入设置页方便输入账号密码
            NavigateToSettings();
        }
        else if (Nav.MenuItems.Count > 0 && ContentFrame.Content is null)
        {
            Nav.SelectedItem = Nav.MenuItems[0];
        }
    }

    private void OnClosed(object sender, WindowEventArgs args)
    {
        _ = _shell.DisposeAsync();
    }

    /// <summary>连接时出现不受信任证书：展示证书详情并让用户决定是否信任。</summary>
    private async Task<CertificateDecision> ShowCertificatePromptAsync(CertificateChallenge challenge)
    {
        var xamlRoot = await GetXamlRootAsync();
        if (xamlRoot is null) return CertificateDecision.Cancel;
        var panel = new StackPanel { Spacing = 6 };
        void Add(string label, string value)
        {
            panel.Children.Add(new TextBlock { Text = label, Opacity = 0.7, FontSize = 12 });
            panel.Children.Add(new TextBlock { Text = value, TextWrapping = TextWrapping.Wrap, IsTextSelectionEnabled = true });
        }
        Add("服务器", challenge.Host);
        Add("主题", challenge.Subject);
        Add("颁发者", challenge.Issuer);
        Add("有效期", challenge.ValidityText);
        Add("SHA-256 指纹", challenge.Thumbprint);
        Add("问题", challenge.Problems);
        if (!challenge.CanPersistTrust)
        {
            panel.Children.Add(new TextBlock
            {
                Text = "该证书不能加入信任列表：只能忽略风险用于本次连接，断开后需要重新确认。",
                TextWrapping = TextWrapping.Wrap,
                Opacity = 0.8
            });
        }

        var dialog = new ContentDialog
        {
            XamlRoot = xamlRoot,
            Title = "服务器证书不受信任",
            Content = new ScrollViewer { Content = panel, MaxHeight = 420 },
            PrimaryButtonText = challenge.CanPersistTrust ? "信任并继续" : "无视风险，仅本次连接",
            SecondaryButtonText = challenge.CanPersistTrust ? "仅本次连接" : null,
            CloseButtonText = "取消",
            DefaultButton = ContentDialogButton.None
        };
        var result = await dialog.ShowAsync();
        if (result == ContentDialogResult.Primary)
        {
            return challenge.CanPersistTrust ? CertificateDecision.TrustAndContinue : CertificateDecision.ContinueOnce;
        }
        if (result == ContentDialogResult.Secondary && challenge.CanPersistTrust)
        {
            return CertificateDecision.ContinueOnce;
        }
        return CertificateDecision.Cancel;
    }

    /// <summary>首次连接可能早于根元素加载完成，等待 XamlRoot 就绪最多 5 秒。</summary>
    private async Task<XamlRoot?> GetXamlRootAsync()
    {
        if (RootGrid.XamlRoot is not null) return RootGrid.XamlRoot;
        var ready = new TaskCompletionSource<XamlRoot?>();
        void OnLoaded(object sender, RoutedEventArgs e)
        {
            RootGrid.Loaded -= OnLoaded;
            ready.TrySetResult(RootGrid.XamlRoot);
        }
        RootGrid.Loaded += OnLoaded;
        var completed = await Task.WhenAny(ready.Task, Task.Delay(TimeSpan.FromSeconds(5)));
        if (completed != ready.Task)
        {
            RootGrid.Loaded -= OnLoaded;
            return RootGrid.XamlRoot;
        }
        return await ready.Task;
    }

    private void RebuildNavigation(bool forceSelect = false)
    {
        if (_shell.Tabs.Count == 0) return;
        var previous = _selectedTabId;
        Nav.MenuItems.Clear();
        NavigationViewItem? toSelect = null;
        foreach (var tab in _shell.Tabs)
        {
            var item = new NavigationViewItem
            {
                Content = tab.Title,
                Tag = tab,
                Icon = new SymbolIcon(ResolveSymbol(tab.Icon))
            };
            if (tab.IsModTab) item.InfoBadge = new InfoBadge { Value = 1 };
            Nav.MenuItems.Add(item);
            if (tab.Id == previous) toSelect = item;
        }
        if (_shell.CanAdmin)
        {
            var adminItem = new NavigationViewItem
            {
                Content = "服务器管理",
                Tag = AdminNavTag,
                Icon = new SymbolIcon(Symbol.Setting)
            };
            Nav.MenuItems.Add(adminItem);
            if (previous == AdminNavTag) toSelect = adminItem;
        }
        if (toSelect is null && Nav.MenuItems.Count > 0)
        {
            toSelect = Nav.MenuItems[0] as NavigationViewItem;
        }
        if (toSelect is not null && (ContentFrame.Content is null || forceSelect))
        {
            Nav.SelectedItem = toSelect;
        }
    }

    private void NavigateToSettings()
    {
        foreach (var item in Nav.MenuItems)
        {
            if (item is NavigationViewItem { Tag: TabDescriptor tab } && tab.PageKind == TabPageKind.Settings)
            {
                Nav.SelectedItem = item;
                return;
            }
        }
    }

    private void RebuildCommands()
    {
        CommandFlyout.Items.Clear();
        var hasCommands = _shell.Commands.Count > 0;
        CommandButton.IsEnabled = hasCommands;
        if (!hasCommands) return;
        foreach (var command in _shell.Commands)
        {
            var item = new MenuFlyoutItem { Text = command.Title };
            item.Click += async (_, _) => await _shell.RunModCommandAsync(command);
            CommandFlyout.Items.Add(item);
        }
    }

    private static Symbol ResolveSymbol(string icon) => icon switch
    {
        "Home" => Symbol.Home,
        "Contact" => Symbol.Contact,
        "World" => Symbol.World,
        "Edit" => Symbol.Edit,
        "Pictures" => Symbol.Pictures,
        "Setting" => Symbol.Setting,
        "AllApps" => Symbol.AllApps,
        "Message" => Symbol.Message,
        "book" or "notebook" => Symbol.Library,
        "list" => Symbol.List,
        "table" => Symbol.ViewAll,
        "form" => Symbol.Document,
        "markdown" => Symbol.Document,
        _ => Symbol.Document
    };

    private void OnNavSelectionChanged(NavigationView sender, NavigationViewSelectionChangedEventArgs args)
    {
        if (args.SelectedItem is NavigationViewItem { Tag: string tag } && tag == AdminNavTag)
        {
            _selectedTabId = AdminNavTag;
            ContentFrame.Navigate(typeof(AdminPage), _shell);
            return;
        }
        if (args.SelectedItem is not NavigationViewItem { Tag: TabDescriptor tab }) return;
        _selectedTabId = tab.Id;
        Navigate(tab);
        _shell.NotifyTabLoad(tab);
    }

    private void Navigate(TabDescriptor tab)
    {
        switch (tab.PageKind)
        {
            case TabPageKind.Overview:
                ContentFrame.Navigate(typeof(OverviewPage), _shell);
                break;
            case TabPageKind.Characters:
                ContentFrame.Navigate(typeof(EntitiesPage), new EntityPageContext(_shell, EntityPageMode.Characters));
                break;
            case TabPageKind.World:
                ContentFrame.Navigate(typeof(EntitiesPage), new EntityPageContext(_shell, EntityPageMode.World));
                break;
            case TabPageKind.Write:
                ContentFrame.Navigate(typeof(WritePage), _shell);
                break;
            case TabPageKind.Assets:
                ContentFrame.Navigate(typeof(AssetsPage), _shell);
                break;
            case TabPageKind.Settings:
                ContentFrame.Navigate(typeof(SettingsPage), _shell);
                break;
            case TabPageKind.Mods:
                ContentFrame.Navigate(typeof(ModsPage), _shell);
                break;
            case TabPageKind.Logs:
                ContentFrame.Navigate(typeof(LogsPage), _shell);
                break;
            case TabPageKind.ModTab:
                ContentFrame.Navigate(typeof(ModTabPage), new ModTabContext(_shell, tab));
                break;
        }
    }
}
