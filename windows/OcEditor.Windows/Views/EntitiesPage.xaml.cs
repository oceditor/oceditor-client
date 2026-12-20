using Microsoft.UI.Xaml.Controls;
using Microsoft.UI.Xaml.Navigation;
using OcEditor.Windows.Models;
using OcEditor.Windows.ViewModels;

namespace OcEditor.Windows.Views;

public enum EntityPageMode
{
    Characters,
    World
}

public sealed record EntityPageContext(ShellViewModel Shell, EntityPageMode Mode);

public sealed partial class EntitiesPage : Page
{
    public EntitiesPage()
    {
        InitializeComponent();
    }

    protected override void OnNavigatedTo(NavigationEventArgs e)
    {
        base.OnNavigatedTo(e);
        if (e.Parameter is not EntityPageContext context) return;
        DataContext = context.Shell;
        switch (context.Mode)
        {
            case EntityPageMode.Characters:
                HeaderText.Text = $"角色 · {context.Shell.Characters.Count}";
                EntityList.ItemsSource = context.Shell.Characters;
                break;
            default:
                HeaderText.Text = $"世界观 · {context.Shell.WorldEntries.Count}";
                EntityList.ItemsSource = context.Shell.WorldEntries;
                break;
        }
    }

    private void OnEntitySelected(object sender, SelectionChangedEventArgs e)
    {
        if (EntityList.SelectedItem is not EntityRow row) return;
        DetailTitle.Text = row.Title;
        DetailBody.Text = string.IsNullOrWhiteSpace(row.Subtitle) ? row.Tagline ?? string.Empty : row.Subtitle;
        var raw = row.Raw;
        DetailMeta.Text = $"ID：{row.Id}\n类型：{row.Kind}\n别名：{Oc.Join(raw.TryGetValue("aliases", out var aliases) ? aliases : null)}\n标签：{Oc.Join(raw.TryGetValue("tags", out var tags) ? tags : null)}";
    }
}
