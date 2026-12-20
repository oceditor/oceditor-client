using Microsoft.UI.Xaml;
using Microsoft.UI.Xaml.Controls;
using Microsoft.UI.Xaml.Navigation;
using OcEditor.Windows.Models;
using OcEditor.Windows.ViewModels;
using Windows.Storage.Pickers;

namespace OcEditor.Windows.Views;

public sealed partial class ModsPage : Page
{
    private ShellViewModel? _shell;

    public ModsPage()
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
        }
    }

    private async void OnInstall(object sender, RoutedEventArgs e)
    {
        if (_shell is null) return;
        var picker = new FileOpenPicker();
        picker.FileTypeFilter.Add(".ocmod");
        if (App.MainWindow is not null)
        {
            var handle = WinRT.Interop.WindowNative.GetWindowHandle(App.MainWindow);
            WinRT.Interop.InitializeWithWindow.Initialize(picker, handle);
        }
        var file = await picker.PickSingleFileAsync();
        if (file is null) return;
        await _shell.InstallModAsync(file.Path);
    }

    private void OnToggle(object sender, RoutedEventArgs e)
    {
        if (_shell is null || sender is not FrameworkElement { Tag: ModInfo mod }) return;
        _shell.ToggleMod(mod);
    }

    private void OnUninstall(object sender, RoutedEventArgs e)
    {
        if (_shell is null || sender is not FrameworkElement { Tag: ModInfo mod }) return;
        _shell.UninstallMod(mod);
    }
}
