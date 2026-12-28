using System.Collections.Concurrent;
using System.Net.WebSockets;
using System.Security.Cryptography;
using System.Text;
using OcEditor.Protocol;
using OcEditor.Protocol.Generated;
using OcEditor.Windows.Models;

namespace OcEditor.Windows.Services;

/// <summary>服务端返回的结构化错误（对应 errors.yaml 的 25 个错误码）。</summary>
public sealed class RpcException : Exception
{
    public string Code { get; }
    public object? Details { get; }
    public ushort? StatusCode { get; }

    public RpcException(string code, string message, object? details = null, ushort? statusCode = null)
        : base(message)
    {
        Code = code;
        Details = details;
        StatusCode = statusCode;
    }

    public bool IsRevisionConflict => Code == "revision_conflict";
}

public sealed record DownloadedBinary(byte[] Bytes, string Mime, string Filename);

/// <summary>登录后的身份与权限标识（来自 auth.login / auth.whoami，不存在任何虚拟特权角色）。</summary>
public sealed record AuthIdentityView(
    string UserId,
    string Username,
    string DisplayName,
    string Role,
    IReadOnlyList<string> Permissions)
{
    public bool HasPermission(string code) => Permissions.Contains(code);
}

/// <summary>
/// 协议 v2 全二进制客户端：固定 12 字节帧头 + CBOR 载荷 + STREAM 分片。
/// 与 webui 的 v2Client.ts 共用同一份 IDL 契约。
/// </summary>
public sealed class V2RpcClient : IAsyncDisposable
{
    private static readonly TimeSpan RequestTimeout = TimeSpan.FromSeconds(30);
    private static readonly TimeSpan BinaryTimeout = TimeSpan.FromMinutes(10);

    private readonly ClientWebSocket _socket = new();
    private readonly SemaphoreSlim _sendLock = new(1, 1);
    private readonly ConcurrentDictionary<uint, PendingRequest> _pending = new();
    private readonly CancellationTokenSource _lifetime = new();
    private Task? _receiveLoop;
    private Timer? _heartbeat;
    private uint _counter;
    private uint _connEpoch;
    private volatile bool _closed;
    private readonly string _deviceId = $"dev_{Guid.NewGuid():N}"[..20];
    private readonly ServerCertificatePolicy? _certificatePolicy;
    private string? _loginUser;
    private string? _loginPassword;
    private string? _sessionToken;
    private ServerInfoView? _pendingInfo;

    public ServerInfoView? Info { get; private set; }
    public Uri Endpoint { get; }

    public event Action<string>? ConnectionStateChanged;

    public V2RpcClient(Uri endpoint) : this(endpoint, null)
    {
    }

    public V2RpcClient(Uri endpoint, ServerCertificatePolicy? certificatePolicy)
    {
        Endpoint = endpoint;
        _certificatePolicy = certificatePolicy;
        _socket.Options.AddSubProtocol(ProtocolConstants.WsSubprotocolV2);
        _socket.Options.KeepAliveInterval = TimeSpan.FromSeconds(30);
        if (certificatePolicy is not null)
        {
            _socket.Options.RemoteCertificateValidationCallback =
                (_, certificate, _, errors) => certificatePolicy.Validate(certificate, errors);
        }
    }

    public sealed record ServerInfoView(
        string Url,
        string Version,
        int ApiVersion,
        string DataDir,
        long Uptime,
        IReadOnlyList<string> Formats,
        long MaxAssetBytes,
        string WsPath,
        string SchemaHash,
        AuthIdentityView? Identity = null);

    /// <summary>建立连接并完成 v2 握手；服务端要求登录时用账号密码完成挑战应答。</summary>
    public async Task<ServerInfoView> ConnectAsync(string? username = null, string? password = null,
        CancellationToken cancellationToken = default)
    {
        ConnectionStateChanged?.Invoke("connecting");
        _loginUser = username;
        _loginPassword = password;
        AppLog.Info("net", $"连接服务器 {Endpoint} 用户={(string.IsNullOrEmpty(username) ? "(无)" : username)}");
        try
        {
            await _socket.ConnectAsync(Endpoint, cancellationToken);
        }
        catch (Exception error)
        {
            AppLog.Warn("net", $"连接服务器失败 {Endpoint}：{error.Message}");
            if (_certificatePolicy?.LastChallenge is { } challenge)
            {
                throw new TlsTrustRequiredException(challenge, error);
            }
            if (_certificatePolicy?.LastRejection is { } rejection)
            {
                throw new TlsCertificateRejectedException(rejection, error);
            }
            throw;
        }
        _receiveLoop = Task.Run(() => ReceiveLoopAsync(_lifetime.Token), CancellationToken.None);

        var hello = new Dictionary<string, object?>(StringComparer.Ordinal)
        {
            ["versions"] = new List<object?> { 2L },
            ["encodings"] = new List<object?> { (long)ProtocolConstants.Encodings.Cbor, (long)ProtocolConstants.Encodings.Raw },
            ["compAlgs"] = new List<object?>(),
            ["compLevel"] = 0L,
            ["maxFrame"] = (long)ProtocolConstants.MaxFrameBytes,
            ["maxInflate"] = (long)ProtocolConstants.MaxInflateBytes,
            ["schemaHash"] = "3",
            ["capBits"] = 0L,
            ["platform"] = "windows",
            ["heartbeatSec"] = 20L,
            ["clientName"] = "oceditor-winui",
            ["clientVersion"] = "0.3.1",
            ["authModes"] = new List<object?> { "pbkdf2-sha256" }
        };

        var ackSource = new TaskCompletionSource<ServerInfoView>(TaskCreationOptions.RunContinuationsAsynchronously);
        _helloAck = ackSource;
        await SendFrameAsync(new Frame
        {
            Type = ProtocolConstants.FrameTypes.Hello,
            ConnEpoch = 0,
            Payload = Cbor.EncodeStrings(hello)
        }, cancellationToken);

        using var timeout = CancellationTokenSource.CreateLinkedTokenSource(cancellationToken);
        timeout.CancelAfter(TimeSpan.FromSeconds(15));
        await using var registration = timeout.Token.Register(() =>
            ackSource.TrySetException(new TimeoutException("等待 HELLO_ACK 超时")));
        ServerInfoView info;
        try
        {
            info = await ackSource.Task;
        }
        catch (Exception error)
        {
            AppLog.Warn("net", $"握手失败 {Endpoint}：{error.Message}");
            throw;
        }
        AppLog.Info("net", $"握手完成：服务端 {info.Version} · api v{info.ApiVersion} · schema {info.SchemaHash}");
        ConnectionStateChanged?.Invoke("connected");
        return info;
    }

    /// <summary>握手第二阶段：先取用户盐算出密码派生值，再用连接盐派生证明（密码不上线路）。</summary>
    private async Task CompletePasswordLoginAsync(string saltBase64, int iterations)
    {
        try
        {
            var step = await CallMapAsync("auth.login", new Dictionary<string, object?>(StringComparer.Ordinal)
            {
                ["authMethod"] = "password",
                ["authUser"] = _loginUser
            });
            var userSalt = step.TryGetValue("userSalt", out var saltValue) ? saltValue as string : null;
            var userIterations = step.TryGetValue("passwordIterations", out var iterValue)
                ? Convert.ToInt32(iterValue)
                : 210000;
            if (string.IsNullOrEmpty(userSalt))
                throw new RpcException("unauthorized", "服务端没有返回用户盐，无法完成密码登录");
            var digest = Convert.ToHexString(Rfc2898DeriveBytes.Pbkdf2(
                Encoding.UTF8.GetBytes(_loginPassword ?? string.Empty),
                Convert.FromBase64String(userSalt),
                userIterations,
                HashAlgorithmName.SHA256,
                32)).ToLowerInvariant();
            var proof = Convert.ToHexString(Rfc2898DeriveBytes.Pbkdf2(
                Encoding.UTF8.GetBytes(digest),
                Convert.FromBase64String(saltBase64),
                iterations,
                HashAlgorithmName.SHA256,
                32)).ToLowerInvariant();
            var loginResult = await CallMapAsync("auth.login", new Dictionary<string, object?>(StringComparer.Ordinal)
            {
                ["authMethod"] = "password",
                ["authUser"] = _loginUser,
                ["authProof"] = proof,
                ["deviceId"] = _deviceId,
                ["deviceName"] = Environment.MachineName,
                ["platform"] = "windows",
                ["clientName"] = "oceditor-winui",
                ["clientVersion"] = "0.3.1"
            });
            // 会话令牌只保存在内存，不落盘；断开即丢弃
            _sessionToken = Oc.Str(loginResult, "sessionToken");
            AppLog.Info("auth", $"登录成功 用户={_loginUser}");
            _pendingInfo = _pendingInfo is null
                ? null
                : _pendingInfo with { Identity = await FetchIdentityAsync(loginResult) };
            FinishHello();
        }
        catch (Exception error)
        {
            AppLog.Warn("auth", $"登录失败 用户={_loginUser}：{error.Message}");
            _helloAck?.TrySetException(error);
        }
    }

    /// <summary>登录成功后调用 auth.whoami 取身份与权限；旧服务端不支持时返回 null，不阻塞连接。</summary>
    private async Task<AuthIdentityView?> FetchIdentityAsync(Dictionary<string, object?> loginResult)
    {
        try
        {
            var who = await CallMapAsync("auth.whoami");
            var username = Oc.Str(who, "username");
            if (string.IsNullOrEmpty(username)) username = Oc.Str(loginResult, "username");
            if (string.IsNullOrEmpty(username)) return null;
            var permissions = Oc.Strings(who, "permissions");
            if (permissions.Count == 0)
            {
                // 旧服务端 whoami 不带 permissions 时回落到登录响应
                var fallback = Oc.Strings(loginResult, "permissions");
                if (fallback.Count > 0) permissions = fallback;
            }
            return new AuthIdentityView(
                Oc.Str(who, "userId"),
                username,
                string.IsNullOrEmpty(Oc.Str(who, "displayName")) ? username : Oc.Str(who, "displayName"),
                string.IsNullOrEmpty(Oc.Str(who, "role")) ? Oc.Str(loginResult, "role") : Oc.Str(who, "role"),
                permissions);
        }
        catch (Exception error)
        {
            AppLog.Warn("auth", $"读取身份信息失败：{error.Message}");
            return null;
        }
    }

    /// <summary>鉴权通过（或本来就不需要）后才算握手完成。</summary>
    private void FinishHello()
    {
        if (_pendingInfo is not null) Info = _pendingInfo;
        _helloAck?.TrySetResult(_pendingInfo!);
    }

    private TaskCompletionSource<ServerInfoView>? _helloAck;

    // ------------------------------------------------------------------ 主要请求

    public async Task<object?> CallAsync(string op, Dictionary<string, object?>? payload = null,
        CancellationToken cancellationToken = default)
    {
        var opId = ResolveOpId(op);
        var reqId = Interlocked.Increment(ref _counter);
        var pending = new PendingRequest { Kind = PendingKind.Call, Op = op };
        pending.Task = CreateTimeoutTask(pending, RequestTimeout, reqId, cancellationToken);
        _pending[reqId] = pending;
        AppLog.Debug("rpc", $"请求 {op} #{reqId}");

        try
        {
            await SendFrameAsync(new Frame
            {
                Type = ProtocolConstants.FrameTypes.Req,
                ConnEpoch = _connEpoch,
                OpId = opId,
                ReqId = reqId,
                Payload = Cbor.EncodeStrings(payload ?? new Dictionary<string, object?>())
            }, cancellationToken);
        }
        catch (Exception error)
        {
            AppLog.Warn("rpc", $"发送请求失败 {op} #{reqId}：{error.Message}");
            _pending.TryRemove(reqId, out _);
            throw;
        }

        return await pending.Task;
    }

    public async Task<Dictionary<string, object?>> CallMapAsync(string op,
        Dictionary<string, object?>? payload = null, CancellationToken cancellationToken = default)
        => Normalize(await CallAsync(op, payload, cancellationToken)) as Dictionary<string, object?>
           ?? new Dictionary<string, object?>(StringComparer.Ordinal);

    /// <summary>两阶段上传：REQ(size) → RES{streamId} → STREAM 分片 → RES(结果)。</summary>
    public async Task<object?> UploadAsync(string op, Dictionary<string, object?> payload, byte[] bytes,
        IProgress<double>? progress = null, CancellationToken cancellationToken = default)
    {
        var opId = ResolveOpId(op);
        var reqId = Interlocked.Increment(ref _counter);
        var pending = new PendingRequest { Kind = PendingKind.Upload, Op = op };
        AppLog.Debug("rpc", $"上传 {op} #{reqId} ({bytes.Length}B)");
        pending.Ready = new TaskCompletionSource<object?>(TaskCreationOptions.RunContinuationsAsynchronously);
        pending.Task = CreateTimeoutTask(pending, BinaryTimeout, reqId, cancellationToken);
        _pending[reqId] = pending;

        var request = new Dictionary<string, object?>(payload, StringComparer.Ordinal)
        {
            ["size"] = (long)bytes.Length
        };
        await SendFrameAsync(new Frame
        {
            Type = ProtocolConstants.FrameTypes.Req,
            ConnEpoch = _connEpoch,
            OpId = opId,
            ReqId = reqId,
            Payload = Cbor.EncodeStrings(request)
        }, cancellationToken);

        var ready = Normalize(await pending.Ready.Task) as Dictionary<string, object?>
                    ?? new Dictionary<string, object?>(StringComparer.Ordinal);
        var streamId = ready.TryGetValue("streamId", out var streamValue)
            ? Convert.ToUInt32(streamValue)
            : reqId;
        var maxBytes = ready.TryGetValue("maxBytes", out var maxValue)
            ? Convert.ToInt64(maxValue)
            : ProtocolConstants.ChunkSize;
        var chunkSize = (int)Math.Clamp(maxBytes, 1, ProtocolConstants.ChunkSize);
        var chunks = bytes.Length == 0 ? 1 : (int)Math.Ceiling(bytes.Length / (double)chunkSize);

        for (var seq = 0; seq < chunks; seq++)
        {
            var offset = seq * chunkSize;
            var length = bytes.Length == 0 ? 0 : Math.Min(chunkSize, bytes.Length - offset);
            var chunk = new byte[length];
            if (length > 0) Buffer.BlockCopy(bytes, offset, chunk, 0, length);
            await SendFrameAsync(new Frame
            {
                Type = ProtocolConstants.FrameTypes.Stream,
                ConnEpoch = _connEpoch,
                ReqId = reqId,
                StreamId = (uint)streamId,
                Seq = (uint)seq,
                More = seq + 1 < chunks,
                Payload = chunk
            }, cancellationToken);
            progress?.Report((seq + 1) / (double)chunks);
        }

        return await pending.Task;
    }

    /// <summary>下载：RES{streamMeta} + 连续 STREAM 分片，末帧 MORE=0。</summary>
    public async Task<DownloadedBinary> DownloadAsync(string op, Dictionary<string, object?>? payload = null,
        CancellationToken cancellationToken = default)
    {
        var opId = ResolveOpId(op);
        var reqId = Interlocked.Increment(ref _counter);
        var pending = new PendingRequest
        {
            Kind = PendingKind.Download,
            Op = op,
            Stream = new DownloadState()
        };
        AppLog.Debug("rpc", $"下载 {op} #{reqId}");
        pending.Task = CreateTimeoutTask(pending, BinaryTimeout, reqId, cancellationToken);
        _pending[reqId] = pending;

        await SendFrameAsync(new Frame
        {
            Type = ProtocolConstants.FrameTypes.Req,
            ConnEpoch = _connEpoch,
            OpId = opId,
            ReqId = reqId,
            Payload = Cbor.EncodeStrings(payload ?? new Dictionary<string, object?>())
        }, cancellationToken);

        return (DownloadedBinary)(await pending.Task)!;
    }

    private Task<object?> CreateTimeoutTask(PendingRequest pending, TimeSpan timeout, uint reqId,
        CancellationToken cancellationToken)
    {
        pending.Completion = new TaskCompletionSource<object?>(TaskCreationOptions.RunContinuationsAsynchronously);
        pending.Timer = new Timer(state =>
        {
            if (_pending.TryRemove(reqId, out var removed))
            {
                removed.Timer?.Dispose();
                AppLog.Warn("rpc", $"请求超时 {removed.Op} #{reqId}（{timeout.TotalSeconds:0}s）");
                pending.Completion.TrySetException(new TimeoutException("请求超时"));
            }
        }, null, timeout, Timeout.InfiniteTimeSpan);
        if (cancellationToken.CanBeCanceled)
        {
            cancellationToken.Register(() =>
            {
                if (_pending.TryRemove(reqId, out var removed))
                {
                    removed.Timer?.Dispose();
                    pending.Completion.TrySetCanceled(cancellationToken);
                }
            });
        }
        return pending.Completion.Task;
    }

    // ------------------------------------------------------------------ 接收循环

    private async Task ReceiveLoopAsync(CancellationToken cancellationToken)
    {
        var buffer = new byte[64 * 1024];
        try
        {
            while (!cancellationToken.IsCancellationRequested && _socket.State == WebSocketState.Open)
            {
                using var stream = new MemoryStream();
                WebSocketReceiveResult result;
                do
                {
                    result = await _socket.ReceiveAsync(buffer, cancellationToken);
                    if (result.MessageType == WebSocketMessageType.Close) return;
                    if (result.MessageType != WebSocketMessageType.Binary) return;
                    stream.Write(buffer, 0, result.Count);
                    if (stream.Length > ProtocolConstants.MaxFrameBytes)
                    {
                        throw new ProtocolException("帧超过上限", "payload_too_large");
                    }
                } while (!result.EndOfMessage);

                HandlePayload(stream.ToArray());
            }
        }
        catch (OperationCanceledException)
        {
        }
        catch (Exception error)
        {
            // 连接异常：通知并让所有等待方失败
            AppLog.Warn("net", $"连接异常中断：{error.Message}");
        }
        finally
        {
            if (!_closed)
            {
                _closed = true;
                AppLog.Info("net", $"服务器连接已断开 {Endpoint}");
                FailAll(new RpcException("network_error", "连接已断开，请重试"));
                ConnectionStateChanged?.Invoke("disconnected");
            }
        }
    }

    private void HandlePayload(byte[] bytes)
    {
        Frame frame;
        try
        {
            frame = FrameCodec.Decode(bytes);
        }
        catch (Exception error)
        {
            AppLog.Warn("rpc", $"帧解码失败：{error.Message}");
            return;
        }

        switch (frame.Type)
        {
            case ProtocolConstants.FrameTypes.HelloAck:
                HandleHelloAck(frame);
                return;
            case ProtocolConstants.FrameTypes.Pong:
            case ProtocolConstants.FrameTypes.Event:
            case ProtocolConstants.FrameTypes.Ext:
                return;
            case ProtocolConstants.FrameTypes.Bye:
                AppLog.Info("net", "服务器已关闭连接");
                FailAll(new RpcException("network_error", "服务器已关闭连接"));
                return;
        }

        if (frame.Type == ProtocolConstants.FrameTypes.Stream)
        {
            HandleStream(frame);
            return;
        }
        if (frame.Type != ProtocolConstants.FrameTypes.Res) return;
        if (!_pending.TryGetValue(frame.ReqId, out var pending)) return;

        object? decoded;
        try
        {
            decoded = Normalize(Cbor.Decode(frame.Payload));
        }
        catch (Exception error)
        {
            Complete(pending, frame.ReqId, null, new RpcException("invalid_frame", $"响应载荷解析失败：{error.Message}"));
            return;
        }

        if (frame.HasStatus)
        {
            var body = decoded as Dictionary<string, object?>;
            var code = body is not null && body.TryGetValue("code", out var codeValue)
                ? codeValue as string ?? "internal_error"
                : ProtocolConstants.ErrorNames.TryGetValue((ushort)(frame.StatusCode ?? 0), out var name) ? name : "internal_error";
            var message = body is not null && body.TryGetValue("message", out var messageValue)
                ? messageValue as string ?? string.Empty
                : string.Empty;
            var detail = body is not null && body.TryGetValue("details", out var d) ? d : null;
            Complete(pending, frame.ReqId, null,
                new RpcException(code, string.IsNullOrEmpty(message) ? code : message, detail,
                    frame.StatusCode is null ? null : (ushort)frame.StatusCode.Value));
            return;
        }

        if (pending.Kind == PendingKind.Upload)
        {
            // 第一阶段：上传就绪信息
            pending.Ready?.TrySetResult(decoded);
            return;
        }

        if (pending.Kind == PendingKind.Download)
        {
            if (pending.Stream is { Meta: null } && decoded is Dictionary<string, object?> map &&
                map.TryGetValue("streamMeta", out var metaValue) && Normalize(metaValue) is Dictionary<string, object?> meta)
            {
                pending.Stream.Meta = new Dictionary<string, object?>(meta, StringComparer.Ordinal);
                return;
            }
            Complete(pending, frame.ReqId, decoded, null);
            return;
        }

        Complete(pending, frame.ReqId, decoded, null);
    }

    private void HandleHelloAck(Frame frame)
    {
        var ack = Normalize(Cbor.Decode(frame.Payload)) as Dictionary<string, object?>
                  ?? new Dictionary<string, object?>(StringComparer.Ordinal);
        _connEpoch = frame.ConnEpoch;
        var server = ack.TryGetValue("server", out var serverValue) ? Normalize(serverValue) as Dictionary<string, object?> : null;
        var info = new ServerInfoView(
            Endpoint.ToString(),
            server is not null && server.TryGetValue("version", out var v) ? v as string ?? "unknown" : "unknown",
            server is not null && server.TryGetValue("apiVersion", out var api) ? Convert.ToInt32(api) : 2,
            server is not null && server.TryGetValue("dataDir", out var dir) ? dir as string ?? string.Empty : string.Empty,
            server is not null && server.TryGetValue("uptime", out var uptime) ? Convert.ToInt64(uptime) : 0,
            server is not null && server.TryGetValue("formats", out var formats) && formats is List<object?> list
                ? list.Select(item => item?.ToString() ?? string.Empty).ToList()
                : new List<string>(),
            server is not null && server.TryGetValue("maxAssetBytes", out var max) ? Convert.ToInt64(max) : ProtocolConstants.MaxAssetBytes,
            server is not null && server.TryGetValue("wsPath", out var ws) ? ws as string ?? ProtocolConstants.WsPathV2 : ProtocolConstants.WsPathV2,
            ack.TryGetValue("schemaHash", out var schema) ? schema?.ToString() ?? string.Empty : string.Empty);
        _pendingInfo = info;

        var heartbeatSeconds = ack.TryGetValue("heartbeatSec", out var hb) ? Convert.ToInt32(hb) : 20;
        heartbeatSeconds = Math.Clamp(heartbeatSeconds, 5, 60);
        _heartbeat?.Dispose();
        _heartbeat = new Timer(_ => _ = SendPingAsync(), null,
            TimeSpan.FromSeconds(heartbeatSeconds), TimeSpan.FromSeconds(heartbeatSeconds));

        // 新服务端始终要求账号登录（不存在回环免鉴权）；旧服务端 required=false 时只完成握手且 Identity 为空
        var auth = ack.TryGetValue("auth", out var authValue)
            ? Normalize(authValue) as Dictionary<string, object?>
            : null;
        var required = auth is not null && auth.TryGetValue("required", out var requiredValue) &&
                       requiredValue is bool flag && flag;
        if (!required)
        {
            FinishHello();
            return;
        }

        var salt = auth!.TryGetValue("salt", out var saltValue) ? saltValue as string : null;
        var iterations = auth.TryGetValue("iterations", out var iterValue) ? Convert.ToInt32(iterValue) : 120000;
        if (string.IsNullOrEmpty(_loginUser) || string.IsNullOrEmpty(_loginPassword) || string.IsNullOrEmpty(salt))
        {
            _helloAck?.TrySetException(new RpcException("credentials_required",
                "服务端要求账号登录，请填写用户名与密码"));
            return;
        }
        _ = Task.Run(() => CompletePasswordLoginAsync(salt!, iterations));
    }

    private async Task SendPingAsync()
    {
        if (_closed || _socket.State != WebSocketState.Open) return;
        try
        {
            await SendFrameAsync(new Frame
            {
                Type = ProtocolConstants.FrameTypes.Ping,
                ConnEpoch = _connEpoch,
                ReqId = Interlocked.Increment(ref _counter),
                Payload = Cbor.EncodeStrings(new Dictionary<string, object?>
                {
                    ["t"] = DateTimeOffset.UtcNow.ToUnixTimeMilliseconds()
                })
            }, CancellationToken.None);
        }
        catch (Exception error)
        {
            // 断线由接收循环处理
            AppLog.Warn("net", $"心跳发送失败：{error.Message}");
        }
    }

    private void HandleStream(Frame frame)
    {
        if (!_pending.TryGetValue(frame.ReqId, out var pending) || pending.Stream is not { } stream) return;
        if (frame.Seq is null || frame.Seq.Value != stream.NextSeq)
        {
            Complete(pending, frame.ReqId, null, new RpcException("invalid_frame", "分片序号不连续"));
            return;
        }
        stream.Chunks.Add(frame.Payload);
        stream.Total += frame.Payload.Length;
        stream.NextSeq++;
        if (frame.More) return;

        var merged = new byte[stream.Total];
        var offset = 0;
        foreach (var chunk in stream.Chunks)
        {
            Buffer.BlockCopy(chunk, 0, merged, offset, chunk.Length);
            offset += chunk.Length;
        }
        var mime = stream.Meta is not null && stream.Meta.TryGetValue("mime", out var m) ? m as string ?? "application/octet-stream" : "application/octet-stream";
        var filename = stream.Meta is not null && stream.Meta.TryGetValue("filename", out var f) ? f as string ?? "download" : "download";
        Complete(pending, frame.ReqId, new DownloadedBinary(merged, mime, filename), null);
    }

    private void Complete(PendingRequest pending, uint reqId, object? value, Exception? error)
    {
        if (!_pending.TryRemove(reqId, out _)) return;
        pending.Timer?.Dispose();
        if (error is not null)
        {
            AppLog.Warn("rpc", $"请求失败 {pending.Op} #{reqId}：{error.Message}");
            pending.Ready?.TrySetException(error);
            pending.Completion.TrySetException(error);
        }
        else
        {
            AppLog.Debug("rpc", $"请求完成 {pending.Op} #{reqId}");
            pending.Completion.TrySetResult(value);
        }
    }

    private void FailAll(Exception error)
    {
        foreach (var pair in _pending.ToArray())
        {
            if (_pending.TryRemove(pair.Key, out var pending))
            {
                pending.Timer?.Dispose();
                pending.Ready?.TrySetException(error);
                pending.Completion.TrySetException(error);
            }
        }
    }

    private async Task SendFrameAsync(Frame frame, CancellationToken cancellationToken)
    {
        if (_closed) throw new RpcException("network_error", "连接已关闭");
        var bytes = FrameCodec.Encode(frame);
        await _sendLock.WaitAsync(cancellationToken);
        try
        {
            await _socket.SendAsync(bytes, WebSocketMessageType.Binary, true, cancellationToken);
        }
        finally
        {
            _sendLock.Release();
        }
    }

    private static uint ResolveOpId(string op)
    {
        foreach (var pair in ProtocolConstants.OpNames)
        {
            if (pair.Value == op) return pair.Key;
        }
        throw new ArgumentException($"未知 op：{op}", nameof(op));
    }

    /// <summary>把 CBOR 解码结果统一成普通字典/列表，并展开字段 id 扩展。</summary>
    public static object? Normalize(object? value)
    {
        switch (value)
        {
            case CborObject cbor:
            {
                var map = new Dictionary<string, object?>(StringComparer.Ordinal);
                foreach (var (key, item) in cbor.Values) map[key] = Normalize(item);
                if (cbor.Extension is { Count: > 0 } extension)
                {
                    foreach (var (key, item) in extension)
                    {
                        if (key != "legacy" && !map.ContainsKey(key)) map[key] = Normalize(item);
                    }
                    if (extension.TryGetValue("legacy", out var legacyValue) &&
                        Normalize(legacyValue) is Dictionary<string, object?> legacy)
                    {
                        foreach (var (key, item) in legacy) map[key] = item;
                    }
                }
                return map;
            }
            case Dictionary<string, object?> dictionary:
            {
                var map = new Dictionary<string, object?>(StringComparer.Ordinal);
                foreach (var (key, item) in dictionary) map[key] = Normalize(item);
                return map;
            }
            case List<object?> list:
                return list.Select(Normalize).ToList();
            default:
                return value;
        }
    }

    public async ValueTask DisposeAsync()
    {
        if (_closed)
        {
            _socket.Dispose();
            _lifetime.Dispose();
            _sendLock.Dispose();
            return;
        }
        _closed = true;
        _heartbeat?.Dispose();
        AppLog.Info("net", $"主动断开连接 {Endpoint}");
        try
        {
            if (_socket.State == WebSocketState.Open)
            {
                using var timeout = new CancellationTokenSource(TimeSpan.FromSeconds(2));
                try
                {
                    await _socket.SendAsync(FrameCodec.Encode(new Frame
                    {
                        Type = ProtocolConstants.FrameTypes.Bye,
                        ConnEpoch = _connEpoch,
                        Payload = Cbor.EncodeStrings(new Dictionary<string, object?> { ["reason"] = "client_shutdown" })
                    }), WebSocketMessageType.Binary, true, timeout.Token);
                }
                catch
                {
                    // 忽略
                }
                try
                {
                    await _socket.CloseAsync(WebSocketCloseStatus.NormalClosure, "bye", timeout.Token);
                }
                catch
                {
                    // 忽略
                }
            }
        }
        finally
        {
            _lifetime.Cancel();
            FailAll(new RpcException("network_error", "连接已关闭"));
            _socket.Dispose();
            _lifetime.Dispose();
            _sendLock.Dispose();
        }
    }

    private enum PendingKind
    {
        Call,
        Upload,
        Download
    }

    private sealed class PendingRequest
    {
        public PendingKind Kind { get; init; }
        public string Op { get; init; } = string.Empty;
        public TaskCompletionSource<object?>? Ready { get; set; }
        public TaskCompletionSource<object?> Completion { get; set; } = new(TaskCreationOptions.RunContinuationsAsynchronously);
        public Task<object?> Task { get; set; } = System.Threading.Tasks.Task.FromResult<object?>(null);
        public Timer? Timer { get; set; }
        public DownloadState? Stream { get; set; }
    }

    private sealed class DownloadState
    {
        public Dictionary<string, object?>? Meta { get; set; }
        public List<byte[]> Chunks { get; } = new();
        public long Total { get; set; }
        public uint NextSeq { get; set; }
    }
}
