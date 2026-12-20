using System.ComponentModel;
using Microsoft.UI.Xaml;
using Microsoft.UI.Xaml.Controls;
using Microsoft.UI.Xaml.Controls.Primitives;
using Microsoft.UI.Xaml.Navigation;
using OcEditor.Windows.Models;
using OcEditor.Windows.ViewModels;

namespace OcEditor.Windows.Views;

public sealed partial class AdminPage : Page
{
    private ShellViewModel? _shell;
    private string _activeTab = "ops";
    private readonly Dictionary<string, (ToggleButton Button, StackPanel Panel)> _tabs = new();

    public AdminPage()
    {
        InitializeComponent();
        _tabs["ops"] = (TabOps, PanelOps);
        _tabs["users"] = (TabUsers, PanelUsers);
        _tabs["roles"] = (TabRoles, PanelRoles);
        _tabs["permissions"] = (TabPermissions, PanelPermissions);
        _tabs["sessions"] = (TabSessions, PanelSessions);
        _tabs["invites"] = (TabInvites, PanelInvites);
    }

    private AdminViewModel? Admin => _shell?.Admin;

    protected override void OnNavigatedTo(NavigationEventArgs e)
    {
        base.OnNavigatedTo(e);
        if (e.Parameter is ShellViewModel shell)
        {
            _shell = shell;
            DataContext = shell.Admin;
            IdentityText.Text = shell.IdentityText;
            shell.IdentityChanged += OnShellIdentityChanged;
            shell.Admin.PropertyChanged += OnAdminPropertyChanged;
            ProjectCombo.ItemsSource = shell.Projects;
            ApplyPermissions();
            BusyRing.IsActive = shell.Admin.IsBusy;
            _ = RefreshAsync();
        }
    }

    protected override void OnNavigatedFrom(NavigationEventArgs e)
    {
        base.OnNavigatedFrom(e);
        if (_shell is not null)
        {
            _shell.IdentityChanged -= OnShellIdentityChanged;
            _shell.Admin.PropertyChanged -= OnAdminPropertyChanged;
        }
        _shell = null;
    }

    private void OnShellIdentityChanged()
    {
        DispatcherQueue.TryEnqueue(() =>
        {
            if (_shell is null) return;
            IdentityText.Text = _shell.IdentityText;
            ApplyPermissions();
        });
    }

    private void OnAdminPropertyChanged(object? sender, PropertyChangedEventArgs e)
    {
        if (sender is not AdminViewModel admin) return;
        DispatcherQueue.TryEnqueue(() =>
        {
            BusyRing.IsActive = admin.IsBusy;
            if (e.PropertyName == nameof(AdminViewModel.StatusSummary))
            {
                // StatusSummary 已通过绑定更新
            }
        });
    }

    private async Task RefreshAsync()
    {
        if (Admin is null) return;
        await Admin.RefreshAllAsync();
        if (_shell is not null) IdentityText.Text = _shell.IdentityText;
        ApplyPermissions();
    }

    private async void OnRefresh(object sender, RoutedEventArgs e) => await RefreshAsync();

    private static Visibility Vis(bool value) => value ? Visibility.Visible : Visibility.Collapsed;

    private void ApplyPermissions()
    {
        if (Admin is null) return;
        var opsVisible = Admin.CanViewStatus || Admin.CanReadBackups || Admin.CanMaintenance;
        SetTabVisible("ops", opsVisible);
        SetTabVisible("users", Admin.CanViewUsers);
        SetTabVisible("roles", Admin.CanViewRoles);
        SetTabVisible("permissions", Admin.CanViewPermissions);
        SetTabVisible("sessions", Admin.CanViewSessions || Admin.CanViewDevices);
        SetTabVisible("invites", Admin.CanViewInvites);

        NewUserButton.Visibility = Vis(Admin.CanCreateUser);
        NewRoleButton.Visibility = Vis(Admin.CanCreateRole);
        NewPermissionButton.Visibility = Vis(Admin.CanCreatePermission);
        NewInviteButton.Visibility = Vis(Admin.CanCreateInvite);
        NewBackupButton.Visibility = Vis(Admin.CanWriteBackups);
        MaintenanceReportButton.Visibility = Vis(Admin.CanMaintenance);
        MaintenanceSafeButton.Visibility = Vis(Admin.CanMaintenance);
        MaintenanceAllButton.Visibility = Vis(Admin.CanMaintenance);
        ProjectCombo.Visibility = Vis(Admin.CanMaintenance);

        if (!opsVisible && _activeTab == "ops") _activeTab = FirstVisibleTab();
        if (!_tabs.TryGetValue(_activeTab, out var current) || current.Button.Visibility != Visibility.Visible)
        {
            _activeTab = FirstVisibleTab();
        }
        ActivateTab(_activeTab);
    }

    private void SetTabVisible(string tab, bool visible)
    {
        if (!_tabs.TryGetValue(tab, out var entry)) return;
        entry.Button.Visibility = Vis(visible);
        if (!visible) entry.Panel.Visibility = Visibility.Collapsed;
    }

    private string FirstVisibleTab()
    {
        foreach (var tab in new[] { "ops", "users", "roles", "permissions", "sessions", "invites" })
        {
            if (_tabs.TryGetValue(tab, out var entry) && entry.Button.Visibility == Visibility.Visible)
                return tab;
        }
        return "ops";
    }

    private void OnTabClick(object sender, RoutedEventArgs e)
    {
        if (sender is ToggleButton { Tag: string tab }) ActivateTab(tab);
    }

    private void ActivateTab(string tab)
    {
        _activeTab = tab;
        foreach (var (key, entry) in _tabs)
        {
            var active = key == tab && entry.Button.Visibility == Visibility.Visible;
            entry.Button.IsChecked = active;
            entry.Panel.Visibility = active ? Visibility.Visible : Visibility.Collapsed;
        }
    }

    // ------------------------------------------------------------- 通用对话框

    private async Task<bool> ConfirmAsync(string title, string message, string primary = "确定")
    {
        var dialog = new ContentDialog
        {
            XamlRoot = XamlRoot,
            Title = title,
            Content = new TextBlock { Text = message, TextWrapping = TextWrapping.Wrap },
            PrimaryButtonText = primary,
            CloseButtonText = "取消",
            DefaultButton = ContentDialogButton.Close
        };
        return await dialog.ShowAsync() == ContentDialogResult.Primary;
    }

    private async Task ShowMessageAsync(string title, string message)
    {
        var dialog = new ContentDialog
        {
            XamlRoot = XamlRoot,
            Title = title,
            Content = new TextBlock { Text = message, TextWrapping = TextWrapping.Wrap },
            CloseButtonText = "关闭"
        };
        await dialog.ShowAsync();
    }

    private static ComboBox BuildRoleCombo(IEnumerable<AdminRoleRow> roles, string? selectedKey, string? extraRole = null)
    {
        var combo = new ComboBox { Header = "角色", HorizontalAlignment = HorizontalAlignment.Stretch };
        var seen = new HashSet<string>(StringComparer.Ordinal);
        foreach (var role in roles)
        {
            if (!seen.Add(role.Key)) continue;
            combo.Items.Add(new ComboBoxItem { Content = $"{role.Name}（{role.Key}）", Tag = role.Key });
        }
        if (!string.IsNullOrEmpty(extraRole) && seen.Add(extraRole))
        {
            combo.Items.Add(new ComboBoxItem { Content = extraRole, Tag = extraRole });
        }
        if (combo.Items.Count == 0)
        {
            combo.Items.Add(new ComboBoxItem { Content = "成员（member）", Tag = "member" });
        }
        var index = 0;
        for (var i = 0; i < combo.Items.Count; i++)
        {
            if (combo.Items[i] is ComboBoxItem { Tag: string key } &&
                string.Equals(key, selectedKey, StringComparison.Ordinal))
            {
                index = i;
                break;
            }
        }
        combo.SelectedIndex = index;
        return combo;
    }

    private static string SelectedRoleKey(ComboBox combo) =>
        combo.SelectedItem is ComboBoxItem { Tag: string key } ? key : "member";

    // ------------------------------------------------------------- 用户

    private async void OnCreateUser(object sender, RoutedEventArgs e) => await ShowUserDialogAsync(null);

    private async void OnEditUser(object sender, RoutedEventArgs e)
    {
        if (sender is FrameworkElement { Tag: AdminUserRow row }) await ShowUserDialogAsync(row);
    }

    private async Task ShowUserDialogAsync(AdminUserRow? existing)
    {
        if (Admin is null) return;
        var panel = new StackPanel { Spacing = 8 };
        var nameBox = new TextBox { Header = "用户名", Text = existing?.Name ?? string.Empty, IsReadOnly = existing is not null };
        var displayBox = new TextBox { Header = "显示名", Text = existing?.DisplayName ?? string.Empty };
        var roleCombo = BuildRoleCombo(Admin.Roles, existing?.Role, existing?.Role);
        panel.Children.Add(nameBox);
        panel.Children.Add(displayBox);
        panel.Children.Add(roleCombo);
        PasswordBox? passwordBox = null;
        CheckBox? disableBox = null;
        if (existing is null)
        {
            passwordBox = new PasswordBox { Header = "初始密码（可选，至少 8 位）" };
            panel.Children.Add(passwordBox);
        }
        else
        {
            disableBox = new CheckBox { Content = "禁用该账号", IsChecked = existing.Disabled };
            panel.Children.Add(disableBox);
        }

        var dialog = new ContentDialog
        {
            XamlRoot = XamlRoot,
            Title = existing is null ? "新建用户" : $"编辑用户：{existing.Name}",
            Content = new ScrollViewer { Content = panel, MaxHeight = 480 },
            PrimaryButtonText = "保存",
            CloseButtonText = "取消",
            DefaultButton = ContentDialogButton.Primary
        };
        if (await dialog.ShowAsync() != ContentDialogResult.Primary) return;
        var role = SelectedRoleKey(roleCombo);
        if (existing is null)
        {
            await Admin.CreateUserAsync(nameBox.Text, displayBox.Text, passwordBox?.Password ?? string.Empty, role);
        }
        else
        {
            await Admin.UpdateUserAsync(existing.Id, displayBox.Text, role, disableBox?.IsChecked == true);
        }
    }

    private async void OnResetPassword(object sender, RoutedEventArgs e)
    {
        if (Admin is null || sender is not FrameworkElement { Tag: AdminUserRow row }) return;
        var passwordBox = new PasswordBox { Header = "新密码（至少 8 位）" };
        var dialog = new ContentDialog
        {
            XamlRoot = XamlRoot,
            Title = $"重置密码：{row.Name}",
            Content = new StackPanel
            {
                Spacing = 8,
                Children =
                {
                    new TextBlock
                    {
                        Text = "重置后会吊销该用户全部令牌，并让在线连接立即下线。",
                        TextWrapping = TextWrapping.Wrap,
                        Opacity = 0.8
                    },
                    passwordBox
                }
            },
            PrimaryButtonText = "重置密码",
            CloseButtonText = "取消",
            DefaultButton = ContentDialogButton.Primary
        };
        if (await dialog.ShowAsync() != ContentDialogResult.Primary) return;
        await Admin.ResetPasswordAsync(row.Id, passwordBox.Password);
    }

    private async void OnDeleteUser(object sender, RoutedEventArgs e)
    {
        if (Admin is null || sender is not FrameworkElement { Tag: AdminUserRow row }) return;
        if (!await ConfirmAsync("删除用户", $"确定删除用户 {row.Name}？其令牌与设备会一并失效并立即下线。", "删除")) return;
        await Admin.DeleteUserAsync(row.Id);
    }

    // ------------------------------------------------------------- 角色

    private async void OnCreateRole(object sender, RoutedEventArgs e) => await ShowRoleDialogAsync(null);

    private async void OnEditRole(object sender, RoutedEventArgs e)
    {
        if (sender is FrameworkElement { Tag: AdminRoleRow row }) await ShowRoleDialogAsync(row);
    }

    private async Task ShowRoleDialogAsync(AdminRoleRow? existing)
    {
        if (Admin is null) return;
        var panel = new StackPanel { Spacing = 8 };
        var keyBox = new TextBox
        {
            Header = "权限字符（key）",
            Text = existing?.Key ?? string.Empty,
            IsReadOnly = existing is not null,
            PlaceholderText = "例如 custom_role"
        };
        var nameBox = new TextBox { Header = "名称", Text = existing?.Name ?? string.Empty };
        var descBox = new TextBox { Header = "描述", Text = existing?.Description ?? string.Empty };
        panel.Children.Add(keyBox);
        panel.Children.Add(nameBox);
        panel.Children.Add(descBox);

        var selected = new HashSet<string>(existing?.Permissions ?? Array.Empty<string>(), StringComparer.Ordinal);
        var checks = new List<(CheckBox Box, string Code)>();
        var permissionPanel = new StackPanel { Spacing = 4 };
        if (Admin.Permissions.Count == 0)
        {
            permissionPanel.Children.Add(new TextBlock
            {
                Text = "无法读取权限目录（需要 server.permissions.read）。",
                TextWrapping = TextWrapping.Wrap,
                Opacity = 0.8
            });
        }
        else
        {
            foreach (var group in Admin.Permissions.GroupBy(item => item.Group))
            {
                permissionPanel.Children.Add(new TextBlock
                {
                    Text = group.Key,
                    FontWeight = Microsoft.UI.Text.FontWeights.SemiBold,
                    Margin = new Thickness(0, 6, 0, 0)
                });
                foreach (var item in group)
                {
                    var box = new CheckBox
                    {
                        Content = $"{item.Name}（{item.Code}）",
                        IsChecked = selected.Contains(item.Code)
                    };
                    checks.Add((box, item.Code));
                    permissionPanel.Children.Add(box);
                }
            }
        }
        panel.Children.Add(new TextBlock { Text = "权限", FontWeight = Microsoft.UI.Text.FontWeights.SemiBold });
        panel.Children.Add(new ScrollViewer { Content = permissionPanel, MaxHeight = 320 });

        var dialog = new ContentDialog
        {
            XamlRoot = XamlRoot,
            Title = existing is null ? "新建角色" : $"编辑角色：{existing.Key}",
            Content = new ScrollViewer { Content = panel, MaxHeight = 560 },
            PrimaryButtonText = "保存",
            CloseButtonText = "取消",
            DefaultButton = ContentDialogButton.Primary
        };
        if (await dialog.ShowAsync() != ContentDialogResult.Primary) return;
        var permissions = checks.Where(item => item.Box.IsChecked == true).Select(item => item.Code).ToList();
        if (existing is null)
        {
            await Admin.CreateRoleAsync(keyBox.Text, nameBox.Text, descBox.Text, permissions);
        }
        else
        {
            await Admin.UpdateRoleAsync(existing.Key, nameBox.Text, descBox.Text, permissions);
        }
    }

    private async void OnDeleteRole(object sender, RoutedEventArgs e)
    {
        if (Admin is null || sender is not FrameworkElement { Tag: AdminRoleRow row }) return;
        if (!await ConfirmAsync("删除角色", $"确定删除角色 {row.Key}？仍被用户或有效邀请码占用时服务端会拒绝。", "删除")) return;
        await Admin.DeleteRoleAsync(row.Key);
    }

    // ------------------------------------------------------------- 权限标识

    private async void OnCreatePermission(object sender, RoutedEventArgs e) => await ShowPermissionDialogAsync(null);

    private async void OnEditPermission(object sender, RoutedEventArgs e)
    {
        if (sender is FrameworkElement { Tag: PermissionRow row }) await ShowPermissionDialogAsync(row);
    }

    private async Task ShowPermissionDialogAsync(PermissionRow? existing)
    {
        if (Admin is null) return;
        var panel = new StackPanel { Spacing = 8 };
        var codeBox = new TextBox
        {
            Header = "权限标识（code）",
            Text = existing?.Code ?? string.Empty,
            IsReadOnly = existing is not null,
            PlaceholderText = "例如 custom.feature.read"
        };
        var nameBox = new TextBox { Header = "名称", Text = existing?.Name ?? string.Empty };
        var groupBox = new TextBox { Header = "分组", Text = existing?.Group ?? "server" };
        var descBox = new TextBox { Header = "描述", Text = existing?.Description ?? string.Empty };
        panel.Children.Add(codeBox);
        panel.Children.Add(nameBox);
        panel.Children.Add(groupBox);
        panel.Children.Add(descBox);
        var dialog = new ContentDialog
        {
            XamlRoot = XamlRoot,
            Title = existing is null ? "新增权限标识" : $"编辑权限标识：{existing.Code}",
            Content = new ScrollViewer { Content = panel, MaxHeight = 480 },
            PrimaryButtonText = "保存",
            CloseButtonText = "取消",
            DefaultButton = ContentDialogButton.Primary
        };
        if (await dialog.ShowAsync() != ContentDialogResult.Primary) return;
        if (existing is null)
        {
            await Admin.CreatePermissionAsync(codeBox.Text, nameBox.Text, descBox.Text, groupBox.Text);
        }
        else
        {
            await Admin.UpdatePermissionAsync(existing.Code, nameBox.Text, descBox.Text, groupBox.Text);
        }
    }

    private async void OnDeletePermission(object sender, RoutedEventArgs e)
    {
        if (Admin is null || sender is not FrameworkElement { Tag: PermissionRow row }) return;
        if (!await ConfirmAsync("删除权限标识", $"确定删除权限标识 {row.Code}？它会同时从所有角色中移除。", "删除")) return;
        await Admin.DeletePermissionAsync(row.Code);
    }

    // ------------------------------------------------------------- 会话 / 设备 / 邀请码

    private async void OnRevokeSession(object sender, RoutedEventArgs e)
    {
        if (Admin is null || sender is not FrameworkElement { Tag: AdminSessionRow row }) return;
        if (!await ConfirmAsync("吊销会话", $"确定吊销 {row.Id}？对应在线连接会立即下线。", "吊销")) return;
        await Admin.RevokeSessionAsync(row.Id);
    }

    private async void OnRevokeDevice(object sender, RoutedEventArgs e)
    {
        if (Admin is null || sender is not FrameworkElement { Tag: AdminDeviceRow row }) return;
        if (!await ConfirmAsync("吊销设备", $"确定吊销设备 {row.Id}？其关联令牌会一并失效并踢下线。", "吊销")) return;
        await Admin.RevokeDeviceAsync(row.Id);
    }

    private async void OnCreateInvite(object sender, RoutedEventArgs e)
    {
        if (Admin is null) return;
        var panel = new StackPanel { Spacing = 8 };
        var roleCombo = BuildRoleCombo(Admin.Roles, "member");
        var ttlBox = new TextBox { Header = "有效期（小时，1~720）", Text = "168" };
        panel.Children.Add(roleCombo);
        panel.Children.Add(ttlBox);
        var dialog = new ContentDialog
        {
            XamlRoot = XamlRoot,
            Title = "生成邀请码",
            Content = panel,
            PrimaryButtonText = "生成",
            CloseButtonText = "取消",
            DefaultButton = ContentDialogButton.Primary
        };
        if (await dialog.ShowAsync() != ContentDialogResult.Primary) return;
        if (!int.TryParse(ttlBox.Text, out var hours)) hours = 168;
        var ok = await Admin.CreateInviteAsync(SelectedRoleKey(roleCombo), hours);
        var token = Admin.LastInviteToken;
        if (!ok || string.IsNullOrEmpty(token)) return;
        var tokenBox = new TextBox
        {
            Text = token,
            IsReadOnly = true,
            TextWrapping = TextWrapping.Wrap,
            IsSpellCheckEnabled = false,
            FontFamily = new Microsoft.UI.Xaml.Media.FontFamily("Consolas")
        };
        var tokenPanel = new StackPanel { Spacing = 8 };
        tokenPanel.Children.Add(new TextBlock
        {
            Text = "邀请码明文只显示一次，请立即保存（可全选复制）：",
            TextWrapping = TextWrapping.Wrap
        });
        tokenPanel.Children.Add(tokenBox);
        await new ContentDialog
        {
            XamlRoot = XamlRoot,
            Title = "邀请码已生成",
            Content = tokenPanel,
            CloseButtonText = "我已保存，关闭",
            DefaultButton = ContentDialogButton.Close
        }.ShowAsync();
        Admin.ClearInviteToken();
    }

    private async void OnRevokeInvite(object sender, RoutedEventArgs e)
    {
        if (Admin is null || sender is not FrameworkElement { Tag: AdminInviteRow row }) return;
        if (!await ConfirmAsync("撤销邀请码", $"确定撤销邀请码 {row.Id}？", "撤销")) return;
        await Admin.RevokeInviteAsync(row.Id);
    }

    // ------------------------------------------------------------- 运维

    private async void OnCreateBackup(object sender, RoutedEventArgs e)
    {
        if (Admin is null) return;
        await Admin.CreateBackupAsync("manual");
    }

    private async void OnDeleteBackup(object sender, RoutedEventArgs e)
    {
        if (Admin is null || sender is not FrameworkElement { Tag: AdminBackupRow row }) return;
        if (!await ConfirmAsync("删除备份", $"确定删除备份 {row.Id}？删除后无法恢复。", "删除")) return;
        await Admin.DeleteBackupAsync(row.Id);
    }

    private async void OnRestoreBackup(object sender, RoutedEventArgs e)
    {
        if (Admin is null || sender is not FrameworkElement { Tag: AdminBackupRow row }) return;
        if (!await ConfirmAsync("还原备份",
                "还原会用该备份覆盖当前数据库与资产，并自动创建一个 pre-restore 备份。\n请先关闭所有正在编辑的工程。\n\n确定继续？",
                "继续")) return;
        if (!await ConfirmAsync("再次确认", $"确定立即还原备份 {row.Id}？", "还原")) return;
        await Admin.RestoreBackupAsync(row.Id);
    }

    private ProjectSummary? SelectedMaintenanceProject => ProjectCombo.SelectedItem as ProjectSummary;

    private async void OnMaintenanceReport(object sender, RoutedEventArgs e)
    {
        if (Admin is null) return;
        await Admin.MaintenanceReportAsync(SelectedMaintenanceProject?.Id);
    }

    private async void OnMaintenanceRepairSafe(object sender, RoutedEventArgs e) => await RepairAsync(true);

    private async void OnMaintenanceRepairAll(object sender, RoutedEventArgs e) => await RepairAsync(false);

    private async Task RepairAsync(bool safeOnly)
    {
        if (Admin is null) return;
        var project = SelectedMaintenanceProject;
        if (project is null)
        {
            await ShowMessageAsync("请选择工程", "修复前请先在工程下拉框中选择要修复的工程。");
            return;
        }
        var mode = safeOnly ? "仅安全修复" : "全部修复";
        if (!await ConfirmAsync("维护修复",
                $"确定对《{project.Name}》执行「{mode}」？修复会修改工程 revision 与内容。", "修复")) return;
        await Admin.MaintenanceRepairAsync(project.Id, safeOnly);
    }
}
