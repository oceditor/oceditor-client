using Microsoft.UI.Xaml;
using Microsoft.UI.Xaml.Controls;
using Microsoft.UI.Xaml.Navigation;
using OcEditor.Windows.ViewModels;

namespace OcEditor.Windows.Views;

public sealed partial class AssetsPage : Page
{
    private ShellViewModel? _shell;

    public AssetsPage()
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

    private async void OnDownload(object sender, RoutedEventArgs e)
    {
        if (_shell is null || AssetList.SelectedItem is not AssetRow asset) return;
        await _shell.DownloadAssetAsync(asset);
    }

    private async void OnDelete(object sender, RoutedEventArgs e)
    {
        if (_shell is null || AssetList.SelectedItem is not AssetRow asset) return;
        var dialog = new ContentDialog
        {
            Title = "删除素材",
            Content = $"确定删除素材「{asset.Name}」吗？仍被实体引用时服务端会拒绝。",
            PrimaryButtonText = "删除",
            CloseButtonText = "取消",
            XamlRoot = XamlRoot
        };
        if (await dialog.ShowAsync() == ContentDialogResult.Primary)
        {
            await _shell.DeleteAssetAsync(asset);
        }
    }
}
