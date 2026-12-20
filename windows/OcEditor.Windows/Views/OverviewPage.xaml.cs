using Microsoft.UI.Xaml;
using Microsoft.UI.Xaml.Controls;
using Microsoft.UI.Xaml.Navigation;
using OcEditor.Windows.Models;
using OcEditor.Windows.ViewModels;

namespace OcEditor.Windows.Views;

public sealed partial class OverviewPage : Page
{
    private ShellViewModel? _shell;

    public OverviewPage()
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

    private async void OnProjectSelected(object sender, SelectionChangedEventArgs e)
    {
        if (_shell is null || ProjectList.SelectedItem is not ProjectSummary project) return;
        await _shell.OpenProjectAsync(project.Id);
    }

    private async void OnCreate(object sender, RoutedEventArgs e)
    {
        if (_shell is null) return;
        var name = NameBox.Text.Trim();
        if (name.Length == 0)
        {
            NameBox.Focus(FocusState.Programmatic);
            return;
        }
        await _shell.CreateProjectAsync(name, DescriptionBox.Text.Trim());
        NameBox.Text = string.Empty;
        DescriptionBox.Text = string.Empty;
    }

    private async void OnTrash(object sender, RoutedEventArgs e)
    {
        if (_shell is null || ProjectList.SelectedItem is not ProjectSummary project) return;
        var dialog = new ContentDialog
        {
            Title = "移入回收站",
            Content = $"确定将《{project.Name}》移入回收站吗？",
            PrimaryButtonText = "移入回收站",
            CloseButtonText = "取消",
            XamlRoot = XamlRoot
        };
        if (await dialog.ShowAsync() == ContentDialogResult.Primary)
        {
            await _shell.DeleteProjectAsync(project, purge: false);
        }
    }

    private async void OnExport(object sender, RoutedEventArgs e)
    {
        if (_shell is null || sender is not Button { Tag: string format }) return;
        await _shell.ExportAsync(format);
    }
}
