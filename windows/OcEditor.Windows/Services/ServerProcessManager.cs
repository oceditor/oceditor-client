using System.Diagnostics;
using System.Text;
using System.Text.Json;
using System.Runtime.InteropServices;
using OcEditor.Windows.Models;

namespace OcEditor.Windows.Services;

/// <summary>
/// 内置 oceditor-server.exe 子进程管理：
/// 只监听本机回环 + 端口 0（系统分配）；所有连接（含回环）都必须用真实账号登录，
/// 并通过 Job Object 绑定生命周期，父进程退出（含崩溃）时内核自动杀死服务端。
/// </summary>
public sealed class ServerProcessManager : IDisposable
{
    private const uint JobObjectLimitKillOnJobClose = 0x00002000;
    private const int JobObjectExtendedLimitInformationClass = 9;

    private Process? _process;
    private readonly StringBuilder _stderr = new();
    private readonly object _logLock = new();
    private IntPtr _job = IntPtr.Zero;
    private string? _logPath;

    public ServerState State { get; private set; } = ServerState.Stopped;
    public ServerReadyInfo? Ready { get; private set; }
    public string? LastError { get; private set; }
    /// <summary>空库首启时服务端打印的管理员凭据；只在本次进程内保留，不落盘。</summary>
    public FirstRunAdminInfo? FirstRunAdmin { get; private set; }

    public event Action<ServerState, string>? StateChanged;

    private void SetState(ServerState state, string message)
    {
        State = state;
        if (state == ServerState.Failed) LastError = message;
        StateChanged?.Invoke(state, message);
    }

    private void LogLine(string message)
    {
        if (_logPath is null) return;
        try
        {
            // 不记录引导码、邀请码、令牌等敏感信息；首启管理员密码同样不得进入日志
            var redacted = System.Text.RegularExpressions.Regex.Replace(
                message, @"\b(ocb|ocp|oci)_[A-Za-z0-9_]+", "$1_***");
            redacted = System.Text.RegularExpressions.Regex.Replace(
                redacted, @"(密码\s*[:：]\s*)\S+", "$1***");
            redacted = System.Text.RegularExpressions.Regex.Replace(
                redacted, @"\b[a-z2-9]{4}(-[a-z2-9]{4}){3}\b", "***");
            lock (_logLock)
            {
                TrimLogIfNeeded();
                File.AppendAllText(_logPath, $"[{DateTime.Now:HH:mm:ss.fff}] {redacted}\n");
            }
        }
        catch
        {
            // 日志失败不影响启动
        }
    }

    /// <summary>spawn 日志固定上限：宿主用 --debug 转发帧日志时避免无限增长。</summary>
    private void TrimLogIfNeeded()
    {
        const long maxBytes = 2 * 1024 * 1024;
        var info = new FileInfo(_logPath!);
        if (!info.Exists || info.Length <= maxBytes) return;
        var bytes = File.ReadAllBytes(_logPath!);
        File.WriteAllBytes(_logPath!, bytes[^(int)(maxBytes / 2)..]);
    }

    /// <summary>启动服务端并等待 OCEditor_READY 行。</summary>
    public async Task<ServerReadyInfo> StartAsync(string dataDir, IEnumerable<string>? extraArguments = null,
        CancellationToken cancellationToken = default)
    {
        if (_process is { HasExited: false } && Ready is not null) return Ready;
        Stop();
        SetState(ServerState.Starting, "正在启动内置服务端…");

        var exe = ResolveServerExecutable();
        if (exe is null)
        {
            var message = "未找到 oceditor-server.exe（可设置环境变量 OCEDITOR_SERVER_PATH，或先构建 packages/oceditor-server）";
            SetState(ServerState.Failed, message);
            throw new FileNotFoundException(message);
        }

        Directory.CreateDirectory(dataDir);
        // 只绑回环以减少暴露面；但回环同样必须用真实账号登录，不存在免鉴权。
        // --debug 只用于拿到机器可读的 OCEDITOR_READY / OCEDITOR_ADMIN 行；
        // 人读的启动摘要（监听地址、数据目录、鉴权模式）服务端默认就会打印，宿主照样转发到日志。
        var extra = extraArguments is null
            ? string.Empty
            : " " + string.Join(' ', extraArguments.Select(QuoteArgument));
        var arguments = $"--host 127.0.0.1 --port 0 --data-dir \"{dataDir}\" --debug{extra}";
        _logPath = Path.Combine(dataDir, "server-spawn.log");
        LogLine($"exe={exe}");
        LogLine($"dataDir={dataDir}");

        var startInfo = new ProcessStartInfo
        {
            FileName = exe,
            Arguments = arguments,
            UseShellExecute = false,
            CreateNoWindow = true,
            RedirectStandardOutput = true,
            RedirectStandardError = true,
            StandardOutputEncoding = Encoding.UTF8,
            StandardErrorEncoding = Encoding.UTF8,
            WorkingDirectory = Path.GetDirectoryName(exe) ?? AppContext.BaseDirectory
        };

        var process = new Process { StartInfo = startInfo, EnableRaisingEvents = true };
        process.ErrorDataReceived += (_, args) =>
        {
            if (args.Data is null) return;
            LogLine($"stderr: {args.Data}");
            lock (_stderr)
            {
                _stderr.AppendLine(args.Data);
                if (_stderr.Length > 16_000) _stderr.Remove(0, _stderr.Length - 12_000);
            }
        };

        var readySource = new TaskCompletionSource<ServerReadyInfo>(TaskCreationOptions.RunContinuationsAsynchronously);
        process.OutputDataReceived += (_, args) =>
        {
            if (args.Data is null) return;
            // 首启管理员凭据：只在控制台与界面提示里出现，日志文件不记录密码
            if (args.Data.StartsWith("OCEDITOR_ADMIN ", StringComparison.Ordinal))
            {
                try
                {
                    FirstRunAdmin = ParseAdmin(args.Data["OCEDITOR_ADMIN ".Length..]);
                }
                catch (Exception error)
                {
                    LogLine($"stdout: OCEDITOR_ADMIN 解析失败：{error.Message}");
                }
                LogLine($"stdout: OCEDITOR_ADMIN 用户名={FirstRunAdmin?.User ?? "?"} 密码=***（不写入日志）");
                if (FirstRunAdmin is { } admin)
                {
                    Console.WriteLine(admin.Notice);
                    Debug.WriteLine(admin.Notice);
                }
                return;
            }
            LogLine($"stdout: {args.Data}");
            if (args.Data.StartsWith("OCEDITOR_READY ", StringComparison.Ordinal))
            {
                try
                {
                    readySource.TrySetResult(ParseReady(args.Data["OCEDITOR_READY ".Length..]));
                }
                catch (Exception error)
                {
                    readySource.TrySetException(new InvalidOperationException($"OCEDITOR_READY 解析失败：{error.Message}"));
                }
            }
        };

        _process = process;
        _stderr.Clear();
        if (!process.Start())
        {
            SetState(ServerState.Failed, "服务端进程启动失败");
            throw new InvalidOperationException("服务端进程启动失败");
        }

        AttachToJob(process);
        process.BeginOutputReadLine();
        process.BeginErrorReadLine();

        using var timeout = CancellationTokenSource.CreateLinkedTokenSource(cancellationToken);
        timeout.CancelAfter(TimeSpan.FromSeconds(20));
        await using var registration = timeout.Token.Register(() =>
            readySource.TrySetException(new TimeoutException("等待服务端就绪超时")));

        try
        {
            Ready = await readySource.Task;
            SetState(ServerState.Ready, $"服务端已就绪 · 端口 {Ready.Port}");
            return Ready;
        }
        catch
        {
            var detail = StderrTail();
            Stop();
            var message = string.IsNullOrWhiteSpace(detail) ? "服务端启动失败" : $"服务端启动失败：{detail}";
            SetState(ServerState.Failed, message);
            throw;
        }
    }

    public void Stop()
    {
        var process = _process;
        _process = null;
        Ready = null;
        FirstRunAdmin = null;
        if (process is not null)
        {
            try
            {
                if (!process.HasExited)
                {
                    process.Kill(entireProcessTree: true);
                    process.WaitForExit(3000);
                }
            }
            catch
            {
                // 进程可能已经退出
            }
            finally
            {
                process.Dispose();
            }
        }
        if (_job != IntPtr.Zero)
        {
            CloseHandle(_job);
            _job = IntPtr.Zero;
        }
        if (State != ServerState.Failed) SetState(ServerState.Stopped, "服务端已停止");
    }

    private string StderrTail()
    {
        lock (_stderr)
        {
            var text = _stderr.ToString().Trim();
            return text.Length > 800 ? text[^800..] : text;
        }
    }

    private static ServerReadyInfo ParseReady(string json)
    {
        using var document = JsonDocument.Parse(json);
        var root = document.RootElement;
        int port = root.TryGetProperty("port", out var portElement) ? portElement.GetInt32() : 0;
        string? dataDir = root.TryGetProperty("dataDir", out var dataElement) ? dataElement.GetString() : null;
        string? version = root.TryGetProperty("version", out var versionElement) ? versionElement.GetString() : null;
        string? wsPath = root.TryGetProperty("wsPath", out var wsElement) ? wsElement.GetString() : null;
        var tls = root.TryGetProperty("tls", out var tlsElement) && tlsElement.ValueKind == JsonValueKind.True;
        if (port <= 0) throw new InvalidOperationException("READY 缺少有效端口");
        return new ServerReadyInfo(port, dataDir, version, wsPath, tls);
    }

    private static string QuoteArgument(string argument)
        => argument.Contains(' ') || argument.Contains('"')
            ? "\"" + argument.Replace("\"", "\\\"") + "\""
            : argument;

    private static FirstRunAdminInfo ParseAdmin(string json)
    {
        using var document = JsonDocument.Parse(json);
        var root = document.RootElement;
        var user = root.TryGetProperty("user", out var userElement) ? userElement.GetString() : null;
        var password = root.TryGetProperty("password", out var passwordElement) ? passwordElement.GetString() : null;
        if (string.IsNullOrEmpty(user) || string.IsNullOrEmpty(password))
        {
            throw new InvalidOperationException("ADMIN 缺少用户名或密码");
        }
        return new FirstRunAdminInfo(user, password);
    }

    /// <summary>解析服务端可执行文件：环境变量 → 输出目录 server/ → 仓库开发目录。</summary>
    public static string? ResolveServerExecutable()
    {
        var explicitPath = Environment.GetEnvironmentVariable("OCEDITOR_SERVER_PATH");
        if (!string.IsNullOrWhiteSpace(explicitPath) && File.Exists(explicitPath)) return explicitPath;

        var candidates = new List<string>
        {
            Path.Combine(AppContext.BaseDirectory, "server", "oceditor-server.exe"),
            Path.Combine(AppContext.BaseDirectory, "oceditor-server.exe")
        };

        var directory = new DirectoryInfo(AppContext.BaseDirectory);
        for (var depth = 0; depth < 8 && directory is not null; depth++)
        {
            candidates.Add(Path.Combine(directory.FullName, "packages", "oceditor-server", "bin", "Release", "net8.0", "oceditor-server.exe"));
            candidates.Add(Path.Combine(directory.FullName, "packages", "oceditor-server", "bin", "Debug", "net8.0", "oceditor-server.exe"));
            directory = directory.Parent;
        }

        return candidates.FirstOrDefault(File.Exists);
    }

    private void AttachToJob(Process process)
    {
        try
        {
            _job = CreateJobObject(IntPtr.Zero, null);
            if (_job == IntPtr.Zero) return;
            var info = new JobObjectExtendedLimitInformation
            {
                BasicLimitInformation = new JobObjectBasicLimitInformation
                {
                    LimitFlags = JobObjectLimitKillOnJobClose
                }
            };
            var length = Marshal.SizeOf<JobObjectExtendedLimitInformation>();
            var pointer = Marshal.AllocHGlobal(length);
            try
            {
                Marshal.StructureToPtr(info, pointer, false);
                SetInformationJobObject(_job, JobObjectExtendedLimitInformationClass, pointer, (uint)length);
            }
            finally
            {
                Marshal.FreeHGlobal(pointer);
            }
            AssignProcessToJobObject(_job, process.Handle);
        }
        catch
        {
            // Job Object 不可用时仍可运行，只是退出时依赖 Kill(entireProcessTree)
        }
    }

    public void Dispose() => Stop();

    [StructLayout(LayoutKind.Sequential)]
    private struct JobObjectBasicLimitInformation
    {
        public long PerProcessUserTimeLimit;
        public long PerJobUserTimeLimit;
        public uint LimitFlags;
        public UIntPtr MinimumWorkingSetSize;
        public UIntPtr MaximumWorkingSetSize;
        public uint ActiveProcessLimit;
        public UIntPtr Affinity;
        public uint PriorityClass;
        public uint SchedulingClass;
    }

    [StructLayout(LayoutKind.Sequential)]
    private struct IoCounters
    {
        public ulong ReadOperationCount;
        public ulong WriteOperationCount;
        public ulong OtherOperationCount;
        public ulong ReadTransferCount;
        public ulong WriteTransferCount;
        public ulong OtherTransferCount;
    }

    [StructLayout(LayoutKind.Sequential)]
    private struct JobObjectExtendedLimitInformation
    {
        public JobObjectBasicLimitInformation BasicLimitInformation;
        public IoCounters IoInfo;
        public UIntPtr ProcessMemoryLimit;
        public UIntPtr JobMemoryLimit;
        public UIntPtr PeakProcessMemoryUsed;
        public UIntPtr PeakJobMemoryUsed;
    }

    [DllImport("kernel32.dll", CharSet = CharSet.Unicode, SetLastError = true)]
    private static extern IntPtr CreateJobObject(IntPtr attributes, string? name);

    [DllImport("kernel32.dll", SetLastError = true)]
    private static extern bool SetInformationJobObject(IntPtr job, int infoClass, IntPtr info, uint length);

    [DllImport("kernel32.dll", SetLastError = true)]
    private static extern bool AssignProcessToJobObject(IntPtr job, IntPtr process);

    [DllImport("kernel32.dll", SetLastError = true)]
    private static extern bool CloseHandle(IntPtr handle);
}
