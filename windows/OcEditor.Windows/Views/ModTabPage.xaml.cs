using System.Collections.ObjectModel;
using Microsoft.UI.Xaml.Controls;
using Microsoft.UI.Xaml.Navigation;
using OcEditor.Windows.Models;
using OcEditor.Windows.Services;
using OcEditor.Windows.ViewModels;

namespace OcEditor.Windows.Views;

public sealed record ModTabContext(ShellViewModel Shell, TabDescriptor Tab);

public sealed class ModTabRow
{
    public string Title { get; init; } = string.Empty;
    public string Detail { get; init; } = string.Empty;
}

public sealed partial class ModTabPage : Page
{
    private readonly ObservableCollection<ModTabRow> _rows = new();

    public ModTabPage()
    {
        InitializeComponent();
        RowList.ItemsSource = _rows;
    }

    protected override void OnNavigatedTo(NavigationEventArgs e)
    {
        base.OnNavigatedTo(e);
        if (e.Parameter is not ModTabContext context) return;
        var tab = context.Tab;
        TitleText.Text = tab.Title;
        CaptionText.Text = $"模组 {tab.ModId} · {UiRegistry.DescribeView(tab)} · placement={tab.Placement}";
        Unsupported.IsOpen = !UiRegistry.IsSupportedView(tab);

        var entityKind = tab.View is not null && tab.View.TryGetValue("source", out var source) &&
                         source is Dictionary<string, object?> sourceMap &&
                         sourceMap.TryGetValue("entityKind", out var kind)
            ? kind as string
            : null;
        var entities = entityKind switch
        {
            "character" => context.Shell.Characters,
            "worldEntry" => context.Shell.WorldEntries,
            "document" => context.Shell.Editor.Documents,
            _ => new ObservableCollection<EntityRow>()
        };
        var fields = tab.Fields.Count > 0 ? tab.Fields : new[] { "name", "title", "summary" };
        _rows.Clear();
        foreach (var entity in entities)
        {
            var title = FirstValue(entity.Raw, fields) ?? entity.Title;
            var detail = string.Join(" · ",
                fields.Skip(1).Select(field => Value(entity.Raw, field))
                    .Where(value => !string.IsNullOrWhiteSpace(value))
                    .Take(3));
            _rows.Add(new ModTabRow { Title = title, Detail = string.IsNullOrWhiteSpace(detail) ? entity.Subtitle : detail });
        }
    }

    private static string? FirstValue(Dictionary<string, object?> raw, IEnumerable<string> fields)
        => fields.Select(field => Value(raw, field)).FirstOrDefault(value => !string.IsNullOrWhiteSpace(value));

    private static string? Value(Dictionary<string, object?> raw, string field)
    {
        if (!raw.TryGetValue(field, out var value) || value is null) return null;
        return value switch
        {
            string text => Oc.Truncate(text, 120),
            bool flag => flag ? "是" : "否",
            _ => Oc.Truncate(Oc.Join(value), 120)
        };
    }
}
