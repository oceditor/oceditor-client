using Microsoft.UI;
using Microsoft.UI.Xaml;
using Microsoft.UI.Xaml.Media;
using Windows.UI;

namespace OcEditor.Windows.Services;

/// <summary>
/// 主题：语义 token → ResourceDictionary / 系统强调色。
/// 模组只能覆盖闭合 token 白名单，不能注入任意 XAML/CSS。
/// </summary>
public sealed class ThemeService
{
    public static readonly IReadOnlySet<string> AllowedTokens = new HashSet<string>(StringComparer.OrdinalIgnoreCase)
    {
        "bg", "surface", "raised", "line", "ink", "muted", "accent", "accent-soft", "danger",
        "fontSizeBase", "fontFamily", "radius"
    };

    public static readonly IReadOnlyDictionary<string, string> DefaultLight = new Dictionary<string, string>(StringComparer.OrdinalIgnoreCase)
    {
        ["bg"] = "#f7f8fa",
        ["surface"] = "#ffffff",
        ["raised"] = "#eef1f5",
        ["line"] = "#d8dee7",
        ["ink"] = "#1c2430",
        ["muted"] = "#5f6b7a",
        ["accent"] = "#2f6feb",
        ["accent-soft"] = "#e7efff",
        ["danger"] = "#b23a3a",
        ["fontSizeBase"] = "14",
        ["fontFamily"] = "Segoe UI, Microsoft YaHei UI",
        ["radius"] = "8"
    };

    public string CurrentSource { get; private set; } = "内置";

    public void ApplyDefaults()
    {
        CurrentSource = "内置";
        ApplyToResources(DefaultLight);
        if (Application.Current.Resources.TryGetValue("OcFontFamily", out _)) { }
    }

    /// <summary>应用一组 token（已通过白名单校验），返回实际生效的键。</summary>
    public IReadOnlyList<string> ApplyOverrides(string source, IReadOnlyDictionary<string, string> tokens)
    {
        var merged = new Dictionary<string, string>(DefaultLight, StringComparer.OrdinalIgnoreCase);
        foreach (var (key, value) in tokens)
        {
            if (!AllowedTokens.Contains(key)) continue;
            if (key is "fontSizeBase" or "radius")
            {
                if (!double.TryParse(value, out _)) continue;
            }
            else if (key == "fontFamily")
            {
                if (string.IsNullOrWhiteSpace(value) || value.Length > 120) continue;
            }
            else if (!TryParseColor(value, out _))
            {
                continue;
            }
            merged[key] = value;
        }
        CurrentSource = source;
        ApplyToResources(merged);
        return tokens.Keys.Where(key => AllowedTokens.Contains(key)).ToList();
    }

    private static void ApplyToResources(IReadOnlyDictionary<string, string> tokens)
    {
        var resources = Application.Current.Resources;
        SetBrush(resources, "OcBackgroundBrush", tokens["bg"]);
        SetBrush(resources, "OcSurfaceBrush", tokens["surface"]);
        SetBrush(resources, "OcRaisedBrush", tokens["raised"]);
        SetBrush(resources, "OcLineBrush", tokens["line"]);
        SetBrush(resources, "OcInkBrush", tokens["ink"]);
        SetBrush(resources, "OcMutedBrush", tokens["muted"]);
        SetBrush(resources, "OcAccentBrush", tokens["accent"]);
        SetBrush(resources, "OcAccentSoftBrush", tokens["accent-soft"]);
        SetBrush(resources, "OcDangerBrush", tokens["danger"]);

        // WinUI 控件（NavigationView 选中态、按钮）使用系统强调色资源
        if (TryParseColor(tokens["accent"], out var accent))
        {
            resources["SystemAccentColor"] = accent;
            resources["SystemAccentColorLight1"] = accent;
            resources["SystemAccentColorLight2"] = accent;
            resources["SystemAccentColorDark1"] = accent;
            resources["SystemAccentColorDark2"] = accent;
            SetBrush(resources, "AccentFillColorDefaultBrush", tokens["accent"]);
            SetBrush(resources, "AccentTextFillColorPrimaryBrush", tokens["accent"]);
        }
        if (TryParseColor(tokens["accent-soft"], out var accentSoft))
        {
            SetBrush(resources, "AccentFillColorSecondaryBrush", accentSoft);
        }        if (double.TryParse(tokens["fontSizeBase"], out var fontSize))
        {
            resources["OcFontSizeBase"] = fontSize;
        }
        resources["OcFontFamily"] = new FontFamily(tokens["fontFamily"]);
        if (double.TryParse(tokens["radius"], out var radius))
        {
            resources["OcCornerRadius"] = new Microsoft.UI.Xaml.CornerRadius(radius);
            resources["ControlCornerRadius"] = new Microsoft.UI.Xaml.CornerRadius(radius);
        }
    }

    private static void SetBrush(ResourceDictionary resources, string key, string color)
    {
        if (!TryParseColor(color, out var parsed)) return;
        resources[key] = new SolidColorBrush(parsed);
    }

    private static void SetBrush(ResourceDictionary resources, string key, Color color)
    {
        resources[key] = new SolidColorBrush(color);
    }

    public static bool TryParseColor(string? value, out Color color)
    {
        color = Colors.Transparent;
        if (string.IsNullOrWhiteSpace(value)) return false;
        var text = value.Trim().TrimStart('#');
        if (text.Length == 3)
        {
            text = string.Concat(text.Select(ch => new string(ch, 2)));
        }
        if (text.Length == 6 && uint.TryParse(text, System.Globalization.NumberStyles.HexNumber, null, out var rgb))
        {
            color = Color.FromArgb(255, (byte)(rgb >> 16), (byte)(rgb >> 8), (byte)rgb);
            return true;
        }
        if (text.Length == 8 && uint.TryParse(text, System.Globalization.NumberStyles.HexNumber, null, out var argb))
        {
            color = Color.FromArgb((byte)(argb >> 24), (byte)(argb >> 16), (byte)(argb >> 8), (byte)argb);
            return true;
        }
        return false;
    }
}
