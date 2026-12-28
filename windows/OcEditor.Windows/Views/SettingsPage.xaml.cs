using System.ComponentModel;
using Microsoft.UI.Xaml;
using Microsoft.UI.Xaml.Controls;
using Microsoft.UI.Xaml.Navigation;
using OcEditor.Windows.Models;
using OcEditor.Windows.Services;
using OcEditor.Windows.ViewModels;
using Windows.Storage.Pickers;

namespace OcEditor.Windows.Views;

public sealed partial class SettingsPage : Page
{
    private ShellViewModel? _shell;

    public SettingsPage()
    {
        InitializeComponent();
    }

    protected override void OnNavigatedTo(NavigationEventArgs e)
    {
        base.OnNavigatedTo(e);
        if (e.Parameter is ShellViewModel shell)
        {
            _shell = shell;
            DataContext = shell;
            shell.PropertyChanged += OnShellPropertyChanged;
            var root = Path.Combine(
                Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "OCEditor");
            var logDir = AppLog.LogDirectory ?? Path.Combine(shell.DataDirectory, "logs");
            PathText.Text = $"数据：{shell.DataDirectory}\n日志：{logDir}\n模组：{Path.Combine(root, "mods")}\n导出：{Path.Combine(root, "exports")}";
            SyncFromShell(force: true);
            UpdatePanels();
        }
    }

    protected override void OnNavigatedFrom(NavigationEventArgs e)
    {
        base.OnNavigatedFrom(e);
        if (_shell is not null) _shell.PropertyChanged -= OnShellPropertyChanged;
        _shell = null;
    }

    private void OnShellPropertyChanged(object? sender, PropertyChangedEventArgs e)
    {
        if (e.PropertyName is nameof(ShellViewModel.ConnectionMode)
            or nameof(ShellViewModel.IsBusy)
            or nameof(ShellViewModel.NeedsLogin)
            or nameof(ShellViewModel.LocalUser)
            or nameof(ShellViewModel.RemoteUser)
            or nameof(ShellViewModel.RemoteUrl))
        {
            SyncFromShell(force: false);
            UpdatePanels();
        }
    }

    private void SyncFromShell(bool force)
    {
        if (_shell is null) return;
        if (force || (LocalPanel.Visibility == Visibility.Visible && string.IsNullOrEmpty(LocalUserBox.Text)))
            LocalUserBox.Text = _shell.LocalUser;
        if (force || string.IsNullOrEmpty(RemoteUrlBox.Text))
            RemoteUrlBox.Text = _shell.RemoteUrl;
        if (force || string.IsNullOrEmpty(RemoteUserBox.Text))
            RemoteUserBox.Text = _shell.RemoteUser;
    }

    private void UpdatePanels()
    {
        if (_shell is null) return;
        var local = _shell.IsLocalMode;
        LocalPanel.Visibility = local ? Visibility.Visible : Visibility.Collapsed;
        RemotePanel.Visibility = local ? Visibility.Collapsed : Visibility.Visible;
        SwitchToRemoteButton.Visibility = local ? Visibility.Visible : Visibility.Collapsed;
        SwitchToLocalButton.Visibility = local ? Visibility.Collapsed : Visibility.Visible;
        var enabled = !_shell.IsBusy;
        LocalLoginButton.IsEnabled = enabled;
        RemoteLoginButton.IsEnabled = enabled;
        SwitchToRemoteButton.IsEnabled = enabled;
        SwitchToLocalButton.IsEnabled = enabled;
        LocalUserBox.IsEnabled = enabled;
        LocalPasswordBox.IsEnabled = enabled;
        RemoteUrlBox.IsEnabled = enabled;
        RemoteUserBox.IsEnabled = enabled;
        RemotePasswordBox.IsEnabled = enabled;
    }

    private async void OnLocalLogin(object sender, RoutedEventArgs e)
    {
        if (_shell is null) return;
        var user = LocalUserBox.Text;
        var password = LocalPasswordBox.Password;
        LocalPasswordBox.Password = string.Empty;
        await _shell.ConnectLocalAsync(user, password);
        SyncFromShell(force: false);
        UpdatePanels();
    }

    private async void OnRemoteLogin(object sender, RoutedEventArgs e)
    {
        if (_shell is null) return;
        var url = RemoteUrlBox.Text;
        var user = RemoteUserBox.Text;
        var password = RemotePasswordBox.Password;
        RemotePasswordBox.Password = string.Empty;
        await _shell.ConnectRemoteAsync(url, user, password);
        SyncFromShell(force: false);
        UpdatePanels();
    }

    private async void OnSwitchToRemote(object sender, RoutedEventArgs e)
    {
        if (_shell is null) return;
        await _shell.SwitchToRemoteModeAsync();
        SyncFromShell(force: true);
        UpdatePanels();
    }

    private async void OnSwitchToLocal(object sender, RoutedEventArgs e)
    {
        if (_shell is null) return;
        await _shell.SwitchToLocalModeAsync();
        SyncFromShell(force: true);
        UpdatePanels();
    }

    private void OnThemeModeChanged(object sender, SelectionChangedEventArgs e)
    {
        if (ThemeBox.SelectedIndex < 0) return;
        RequestedTheme = ThemeBox.SelectedIndex switch
        {
            1 => ElementTheme.Light,
            2 => ElementTheme.Dark,
            _ => ElementTheme.Default
        };
    }

    private async void OnImportCertificate(object sender, RoutedEventArgs e)
    {
        if (_shell is null) return;
        var picker = new FileOpenPicker();
        picker.FileTypeFilter.Add(".cer");
        picker.FileTypeFilter.Add(".crt");
        picker.FileTypeFilter.Add(".pem");
        if (App.MainWindow is { } window)
        {
            var handle = WinRT.Interop.WindowNative.GetWindowHandle(window);
            WinRT.Interop.InitializeWithWindow.Initialize(picker, handle);
        }
        var file = await picker.PickSingleFileAsync();
        if (file is not null) await _shell.ImportTrustedCertificateAsync(file.Path);
    }

    private void OnRemoveCertificate(object sender, RoutedEventArgs e)
    {
        if (_shell is null || sender is not FrameworkElement { Tag: TrustedCertificateRow row }) return;
        _shell.RemoveTrustedCertificate(row);
    }
}
