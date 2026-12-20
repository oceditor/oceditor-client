using System.Collections.ObjectModel;
using System.Text.Encodings.Web;
using System.Text.Json;
using OcEditor.Windows.Infra;
using OcEditor.Windows.Models;
using OcEditor.Windows.Services;

namespace OcEditor.Windows.ViewModels;

/// <summary>
/// 服务器管理视图模型：所有操作都走当前已登录客户端的 admin.* / backups.* / maintenance.* op，
/// 权限判断只来自登录返回的 Identity.Permissions，不存在任何虚拟特权角色或后门。
/// </summary>
public sealed class AdminViewModel : ObservableObject
{
    private static readonly JsonSerializerOptions PrettyJson = new()
    {
        WriteIndented = true,
        Encoder = JavaScriptEncoder.UnsafeRelaxedJsonEscaping
    };

    private readonly Func<V2RpcClient?> _clientProvider;
    private readonly Func<string, Task> _report;
    private bool _busy;
    private string? _errorText;
    private string _maintenanceText = string.Empty;
    private string? _lastInviteToken;

    public AdminViewModel(Func<V2RpcClient?> clientProvider, Func<string, Task> report)
    {
        _clientProvider = clientProvider;
        _report = report;
    }

    public ObservableCollection<AdminUserRow> Users { get; } = new();
    public ObservableCollection<AdminRoleRow> Roles { get; } = new();
    public ObservableCollection<PermissionRow> Permissions { get; } = new();
    public ObservableCollection<AdminSessionRow> Sessions { get; } = new();
    public ObservableCollection<AdminDeviceRow> Devices { get; } = new();
    public ObservableCollection<AdminInviteRow> Invites { get; } = new();
    public ObservableCollection<AdminBackupRow> Backups { get; } = new();

    public AdminStatusView? Status
    {
        get => _status;
        private set
        {
            if (SetProperty(ref _status, value)) OnPropertyChanged(nameof(StatusSummary));
        }
    }
    private AdminStatusView? _status;

    public string StatusSummary => Status?.Summary ?? "尚未读取服务器状态";

    public string MaintenanceText
    {
        get => _maintenanceText;
        private set
        {
            if (SetProperty(ref _maintenanceText, value)) OnPropertyChanged(nameof(HasMaintenanceText));
        }
    }
    public bool HasMaintenanceText => !string.IsNullOrEmpty(MaintenanceText);

    /// <summary>创建邀请码后的一次性明文（只在内存，关闭对话框后清空）。</summary>
    public string? LastInviteToken
    {
        get => _lastInviteToken;
        private set => SetProperty(ref _lastInviteToken, value);
    }

    public string? ErrorText
    {
        get => _errorText;
        private set
        {
            if (SetProperty(ref _errorText, value)) OnPropertyChanged(nameof(HasError));
        }
    }
    public bool HasError => !string.IsNullOrEmpty(ErrorText);

    public bool IsBusy
    {
        get => _busy;
        private set => SetProperty(ref _busy, value);
    }

    public AuthIdentityView? Identity => _clientProvider()?.Info?.Identity;

    private bool Has(string code) => Identity?.HasPermission(code) ?? false;

    public bool CanViewUsers => Has("server.users.read");
    public bool CanCreateUser => Has("server.users.create");
    public bool CanUpdateUser => Has("server.users.update");
    public bool CanDeleteUser => Has("server.users.delete");
    public bool CanResetPassword => Has("server.users.password");
    public bool CanViewRoles => Has("server.roles.read");
    public bool CanWriteRoles => Has("server.roles.create") || Has("server.roles.update");
    public bool CanCreateRole => Has("server.roles.create");
    public bool CanUpdateRole => Has("server.roles.update");
    public bool CanDeleteRole => Has("server.roles.delete");
    public bool CanViewPermissions => Has("server.permissions.read");
    public bool CanWritePermissions => Has("server.permissions.create") || Has("server.permissions.update");
    public bool CanCreatePermission => Has("server.permissions.create");
    public bool CanUpdatePermission => Has("server.permissions.update");
    public bool CanDeletePermission => Has("server.permissions.delete");
    public bool CanViewSessions => Has("server.sessions.read");
    public bool CanRevokeSessions => Has("server.sessions.revoke");
    public bool CanViewDevices => Has("server.devices.read");
    public bool CanRevokeDevices => Has("server.devices.revoke");
    public bool CanViewInvites => Has("server.invites.read");
    public bool CanWriteInvites => Has("server.invites.create") || Has("server.invites.revoke");
    public bool CanCreateInvite => Has("server.invites.create");
    public bool CanRevokeInvite => Has("server.invites.revoke");
    public bool CanViewStatus => Has("server.status.read");
    public bool CanReadBackups => Has("server.backups.read");
    public bool CanWriteBackups => Has("server.backups.write");
    public bool CanRestoreBackups => Has("server.backups.restore");
    public bool CanMaintenance => Has("server.maintenance.run");

    public bool HasAnySection =>
        CanViewUsers || CanViewRoles || CanViewPermissions || CanViewSessions || CanViewDevices ||
        CanViewInvites || CanViewStatus || CanReadBackups || CanMaintenance;

    /// <summary>身份变化后刷新全部 Can* 绑定与身份文本。</summary>
    public void NotifyIdentityChanged()
    {
        var names = new[]
        {
            nameof(Identity),
            nameof(CanViewUsers), nameof(CanCreateUser), nameof(CanUpdateUser), nameof(CanDeleteUser),
            nameof(CanResetPassword), nameof(CanViewRoles), nameof(CanWriteRoles),
            nameof(CanCreateRole), nameof(CanUpdateRole), nameof(CanDeleteRole),
            nameof(CanViewPermissions), nameof(CanWritePermissions),
            nameof(CanCreatePermission), nameof(CanUpdatePermission), nameof(CanDeletePermission),
            nameof(CanViewSessions),
            nameof(CanRevokeSessions), nameof(CanViewDevices), nameof(CanRevokeDevices),
            nameof(CanViewInvites), nameof(CanWriteInvites), nameof(CanCreateInvite), nameof(CanRevokeInvite),
            nameof(CanViewStatus),
            nameof(CanReadBackups), nameof(CanWriteBackups), nameof(CanRestoreBackups),
            nameof(CanMaintenance), nameof(HasAnySection)
        };
        foreach (var name in names) OnPropertyChanged(name);
    }

    // ------------------------------------------------------------- 刷新

    public async Task RefreshAllAsync()
    {
        var client = _clientProvider();
        if (client?.Info?.Identity is null)
        {
            ErrorText = "尚未登录服务器或缺少身份信息";
            return;
        }
        IsBusy = true;
        ErrorText = null;
        try
        {
            if (CanViewUsers) await LoadUsersAsync(client);
            if (CanViewRoles) await LoadRolesAsync(client);
            if (CanViewPermissions) await LoadPermissionsAsync(client);
            if (CanViewSessions) await LoadSessionsAsync(client);
            if (CanViewDevices) await LoadDevicesAsync(client);
            if (CanViewInvites) await LoadInvitesAsync(client);
            if (CanViewStatus) await LoadStatusAsync(client);
            if (CanReadBackups) await LoadBackupsAsync(client);
        }
        catch (RpcException error)
        {
            ErrorText = error.Message;
        }
        catch (Exception error)
        {
            ErrorText = error.Message;
        }
        finally
        {
            IsBusy = false;
        }
    }

    private async Task LoadUsersAsync(V2RpcClient client)
    {
        var result = await client.CallMapAsync("admin.users.list");
        var selfId = Identity?.UserId ?? string.Empty;
        Users.Clear();
        foreach (var item in Oc.Maps(result, "users"))
        {
            var row = AdminUserRow.FromMap(item);
            var self = !string.IsNullOrEmpty(selfId) && row.Id == selfId;
            row.CanEdit = CanUpdateUser && !self;
            row.CanResetPassword = CanResetPassword && !self;
            row.CanDelete = CanDeleteUser && !self;
            Users.Add(row);
        }
    }

    private async Task LoadRolesAsync(V2RpcClient client)
    {
        var result = await client.CallMapAsync("admin.roles.list");
        Roles.Clear();
        foreach (var item in Oc.Maps(result, "roles"))
        {
            var row = AdminRoleRow.FromMap(item);
            row.CanEdit = CanUpdateRole && row.Key != "server_admin";
            row.CanDelete = CanDeleteRole && !row.Builtin;
            Roles.Add(row);
        }
    }

    private async Task LoadPermissionsAsync(V2RpcClient client)
    {
        var result = await client.CallMapAsync("admin.permissions.list");
        Permissions.Clear();
        foreach (var item in Oc.Maps(result, "catalog"))
        {
            var row = PermissionRow.FromMap(item);
            row.CanEdit = CanUpdatePermission;
            row.CanDelete = CanDeletePermission && !row.Builtin;
            Permissions.Add(row);
        }
    }

    private async Task LoadSessionsAsync(V2RpcClient client)
    {
        var result = await client.CallMapAsync("admin.sessions.list");
        Sessions.Clear();
        foreach (var item in Oc.Maps(result, "sessions"))
        {
            var row = AdminSessionRow.FromMap(item);
            row.CanRevoke = CanRevokeSessions && row.Active;
            Sessions.Add(row);
        }
    }

    private async Task LoadDevicesAsync(V2RpcClient client)
    {
        var result = await client.CallMapAsync("admin.devices.list");
        Devices.Clear();
        foreach (var item in Oc.Maps(result, "devices"))
        {
            var row = AdminDeviceRow.FromMap(item);
            row.CanRevoke = CanRevokeDevices && !row.Revoked;
            Devices.Add(row);
        }
    }

    private async Task LoadInvitesAsync(V2RpcClient client)
    {
        var result = await client.CallMapAsync("admin.invites.list");
        Invites.Clear();
        foreach (var item in Oc.Maps(result, "invites"))
        {
            var row = AdminInviteRow.FromMap(item);
            row.CanRevoke = CanRevokeInvite && row.Active;
            Invites.Add(row);
        }
    }

    private async Task LoadStatusAsync(V2RpcClient client)
    {
        Status = AdminStatusView.FromMap(await client.CallMapAsync("admin.status"));
    }

    private async Task LoadBackupsAsync(V2RpcClient client)
    {
        var result = await client.CallMapAsync("backups.list");
        Backups.Clear();
        foreach (var item in Oc.Maps(result, "backups"))
        {
            var row = AdminBackupRow.FromMap(item);
            row.CanRestore = CanRestoreBackups;
            row.CanDelete = CanWriteBackups;
            Backups.Add(row);
        }
    }

    // ------------------------------------------------------------- 通用执行

    private async Task<bool> RunAsync(Func<V2RpcClient, Task> action, string? success = null)
    {
        var client = _clientProvider();
        if (client?.Info?.Identity is null)
        {
            ErrorText = "尚未登录服务器或缺少身份信息";
            return false;
        }
        IsBusy = true;
        ErrorText = null;
        try
        {
            await action(client);
            if (!string.IsNullOrEmpty(success)) await _report(success);
            return true;
        }
        catch (RpcException error)
        {
            ErrorText = error.Message;
            return false;
        }
        catch (Exception error)
        {
            ErrorText = error.Message;
            return false;
        }
        finally
        {
            IsBusy = false;
        }
    }

    private static Dictionary<string, object?> Payload(params (string Key, object? Value)[] pairs)
    {
        var map = new Dictionary<string, object?>(StringComparer.Ordinal);
        foreach (var (key, value) in pairs)
        {
            if (value is not null) map[key] = value;
        }
        return map;
    }

    private static List<object?> StringList(IEnumerable<string> values) =>
        values.Select(item => (object?)item).ToList();

    // ------------------------------------------------------------- 用户

    public Task<bool> CreateUserAsync(string name, string displayName, string password, string role) =>
        RunAsync(async client =>
        {
            await client.CallMapAsync("admin.users.create", Payload(
                ("name", name),
                ("displayName", string.IsNullOrWhiteSpace(displayName) ? null : displayName),
                ("password", string.IsNullOrEmpty(password) ? null : password),
                ("role", role)));
            await LoadUsersAsync(client);
        }, "用户已创建");

    public Task<bool> UpdateUserAsync(string id, string displayName, string role, bool disabled) =>
        RunAsync(async client =>
        {
            await client.CallMapAsync("admin.users.update", Payload(
                ("id", id),
                ("displayName", displayName),
                ("role", role),
                ("disabled", disabled)));
            await LoadUsersAsync(client);
        }, "用户已更新");

    public Task<bool> DeleteUserAsync(string id) =>
        RunAsync(async client =>
        {
            await client.CallMapAsync("admin.users.delete", Payload(("id", id)));
            await LoadUsersAsync(client);
        }, "用户已删除");

    public Task<bool> ResetPasswordAsync(string id, string newPassword) =>
        RunAsync(async client =>
        {
            await client.CallMapAsync("admin.users.setPassword", Payload(("id", id), ("newPassword", newPassword)));
            await LoadUsersAsync(client);
            if (CanViewSessions) await LoadSessionsAsync(client);
        }, "密码已重置，该用户全部会话已下线");

    // ------------------------------------------------------------- 角色

    public Task<bool> CreateRoleAsync(string key, string name, string description, IEnumerable<string> permissions) =>
        RunAsync(async client =>
        {
            await client.CallMapAsync("admin.roles.create", Payload(
                ("key", key),
                ("name", string.IsNullOrWhiteSpace(name) ? key : name),
                ("description", string.IsNullOrEmpty(description) ? null : description),
                ("permissions", StringList(permissions))));
            await LoadRolesAsync(client);
        }, "角色已创建");

    public Task<bool> UpdateRoleAsync(string key, string name, string description, IEnumerable<string> permissions) =>
        RunAsync(async client =>
        {
            await client.CallMapAsync("admin.roles.update", Payload(
                ("key", key),
                ("name", name),
                ("description", description),
                ("permissions", StringList(permissions))));
            await LoadRolesAsync(client);
        }, "角色已更新");

    public Task<bool> DeleteRoleAsync(string key) =>
        RunAsync(async client =>
        {
            await client.CallMapAsync("admin.roles.delete", Payload(("key", key)));
            await LoadRolesAsync(client);
        }, "角色已删除");

    // ------------------------------------------------------------- 权限标识

    public Task<bool> CreatePermissionAsync(string code, string name, string description, string group) =>
        RunAsync(async client =>
        {
            await client.CallMapAsync("admin.permissions.create", Payload(
                ("code", code),
                ("name", string.IsNullOrWhiteSpace(name) ? code : name),
                ("description", string.IsNullOrEmpty(description) ? null : description),
                ("group", string.IsNullOrWhiteSpace(group) ? null : group)));
            await LoadPermissionsAsync(client);
        }, "权限标识已创建");

    public Task<bool> UpdatePermissionAsync(string code, string name, string description, string group) =>
        RunAsync(async client =>
        {
            await client.CallMapAsync("admin.permissions.update", Payload(
                ("code", code),
                ("name", name),
                ("description", description),
                ("group", group)));
            await LoadPermissionsAsync(client);
        }, "权限标识已更新");

    public Task<bool> DeletePermissionAsync(string code) =>
        RunAsync(async client =>
        {
            await client.CallMapAsync("admin.permissions.delete", Payload(("code", code)));
            await LoadPermissionsAsync(client);
            if (CanViewRoles) await LoadRolesAsync(client);
        }, "权限标识已删除");

    // ------------------------------------------------------------- 会话与设备

    public Task<bool> RevokeSessionAsync(string id) =>
        RunAsync(async client =>
        {
            await client.CallMapAsync("admin.sessions.revoke", Payload(("id", id)));
            if (CanViewSessions) await LoadSessionsAsync(client);
        }, "会话已吊销");

    public Task<bool> RevokeDeviceAsync(string id) =>
        RunAsync(async client =>
        {
            await client.CallMapAsync("admin.devices.revoke", Payload(("id", id)));
            if (CanViewDevices) await LoadDevicesAsync(client);
            if (CanViewSessions) await LoadSessionsAsync(client);
        }, "设备已吊销");

    // ------------------------------------------------------------- 邀请码

    public Task<bool> CreateInviteAsync(string role, int ttlHours) =>
        RunAsync(async client =>
        {
            var result = await client.CallMapAsync("admin.invites.create", Payload(
                ("role", role),
                ("ttlHours", (long)ttlHours)));
            LastInviteToken = Oc.Str(result, "token");
            await LoadInvitesAsync(client);
        }, "邀请码已生成");

    public Task<bool> RevokeInviteAsync(string id) =>
        RunAsync(async client =>
        {
            await client.CallMapAsync("admin.invites.revoke", Payload(("id", id)));
            await LoadInvitesAsync(client);
        }, "邀请码已撤销");

    public void ClearInviteToken() => LastInviteToken = null;

    // ------------------------------------------------------------- 备份与维护

    public Task<bool> CreateBackupAsync(string label) =>
        RunAsync(async client =>
        {
            await client.CallMapAsync("backups.create", Payload(("label", label)));
            await LoadBackupsAsync(client);
        }, "已创建备份");

    public Task<bool> DeleteBackupAsync(string id) =>
        RunAsync(async client =>
        {
            await client.CallMapAsync("backups.delete", Payload(("id", id)));
            await LoadBackupsAsync(client);
        }, "备份已删除");

    public Task<bool> RestoreBackupAsync(string id) =>
        RunAsync(async client =>
        {
            await client.CallMapAsync("backups.restore", Payload(("id", id)));
            await LoadBackupsAsync(client);
        }, "已还原备份，请重新打开工程以载入数据");

    public Task<bool> MaintenanceReportAsync(string? projectId) =>
        RunAsync(async client =>
        {
            var result = await client.CallMapAsync("maintenance.report",
                projectId is null ? new Dictionary<string, object?>() : Payload(("projectId", projectId)));
            MaintenanceText = JsonSerializer.Serialize(result, PrettyJson);
        });

    public Task<bool> MaintenanceRepairAsync(string projectId, bool safeOnly) =>
        RunAsync(async client =>
        {
            var result = await client.CallMapAsync("maintenance.repair",
                Payload(("projectId", projectId), ("safeOnly", safeOnly)));
            MaintenanceText = JsonSerializer.Serialize(result, PrettyJson);
        }, "修复完成");
}
