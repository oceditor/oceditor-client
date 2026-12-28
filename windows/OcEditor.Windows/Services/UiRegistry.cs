using OcEditor.Windows.Models;

namespace OcEditor.Windows.Services;

/// <summary>
/// 统一 UI 注册表：内置标签页（原硬编码 NAV_ITEMS）+ 模组声明式标签页/命令。
/// 三端同名同义，缺能力显式声明。
/// </summary>
public sealed class UiRegistry
{
    public static readonly IReadOnlyList<TabDescriptor> BuiltinTabs = new List<TabDescriptor>
    {
        new() { Id = "overview", Title = "总览", Icon = "Home", PageKind = TabPageKind.Overview },
        new() { Id = "characters", Title = "角色", Icon = "Contact", PageKind = TabPageKind.Characters },
        new() { Id = "world", Title = "世界观", Icon = "World", PageKind = TabPageKind.World },
        new() { Id = "write", Title = "正文写作", Icon = "Edit", PageKind = TabPageKind.Write },
        new() { Id = "assets", Title = "素材库", Icon = "Pictures", PageKind = TabPageKind.Assets },
        new() { Id = "mods", Title = "模组", Icon = "AllApps", PageKind = TabPageKind.Mods },
        new() { Id = "logs", Title = "日志", Icon = "Message", PageKind = TabPageKind.Logs },
        new() { Id = "settings", Title = "设置", Icon = "Setting", PageKind = TabPageKind.Settings }
    };

    private readonly List<TabDescriptor> _tabs = new();
    private readonly List<CommandDescriptor> _commands = new();

    public IReadOnlyList<TabDescriptor> Tabs => _tabs;
    public IReadOnlyList<CommandDescriptor> Commands => _commands;

    public event Action? Changed;

    public void Rebuild(IEnumerable<ModInfo> mods)
    {
        _tabs.Clear();
        _commands.Clear();
        _tabs.AddRange(BuiltinTabs);
        foreach (var mod in mods.Where(item => item.Enabled))
        {
            foreach (var tab in mod.Tabs)
            {
                if (_tabs.All(existing => existing.Id != tab.Id)) _tabs.Add(tab);
            }
            foreach (var command in mod.Commands)
            {
                if (_commands.All(existing => existing.Id != command.Id)) _commands.Add(command);
            }
        }
        Changed?.Invoke();
    }

    /// <summary>模组声明式 view.type → 原生视图类型说明，未知类型显式降级。</summary>
    public static string DescribeView(TabDescriptor tab)
    {
        if (tab.View is null) return "无视图声明";
        var type = tab.View.TryGetValue("type", out var raw) ? raw as string ?? "unknown" : "unknown";
        return type switch
        {
            "list" => "列表",
            "detail" => "详情",
            "form" => "表单",
            "table" => "表格",
            "markdown" => "Markdown",
            _ => $"不支持的视图类型：{type}"
        };
    }

    public static bool IsSupportedView(TabDescriptor tab)
    {
        if (tab.View is null) return true;
        var type = tab.View.TryGetValue("type", out var raw) ? raw as string : null;
        return type is "list" or "detail" or "form" or "table" or "markdown";
    }
}
