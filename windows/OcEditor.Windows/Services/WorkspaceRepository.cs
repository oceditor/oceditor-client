using OcEditor.Protocol.Generated;
using OcEditor.Windows.Models;

namespace OcEditor.Windows.Services;

/// <summary>服务端运行日志条目（admin.logs.list 的 logs[]）。</summary>
public sealed record ServerLogEntry(long Seq, string At, string Level, string Source, string Message);

/// <summary>admin.logs.list 响应：logs 按 seq 升序，hasMore 表示更早/更多方向还有。</summary>
public sealed record ServerLogPage(IReadOnlyList<ServerLogEntry> Logs, bool HasMore);

/// <summary>一次加载后的工程视图（实体保留原始字典，提交时原样回写）。</summary>
public sealed class ProjectDocument
{
    public Dictionary<string, object?> Raw { get; init; } = new(StringComparer.Ordinal);
    public string Id { get; init; } = string.Empty;
    public string Name { get; init; } = string.Empty;
    public long Revision { get; set; }
    public List<EntityRow> Characters { get; } = new();
    public List<EntityRow> WorldEntries { get; } = new();
    public List<EntityRow> Documents { get; } = new();
    public List<EntityRow> Relations { get; } = new();
    public List<EntityRow> Events { get; } = new();
    public List<EntityRow> Maps { get; } = new();
    public List<Dictionary<string, object?>> AssetIndex { get; } = new();
    public Dictionary<string, object?> Settings { get; init; } = new(StringComparer.Ordinal);

    public int TotalEntities => Characters.Count + WorldEntries.Count + Documents.Count +
                                Relations.Count + Events.Count + Maps.Count;

    public static ProjectDocument FromMap(Dictionary<string, object?> map)
    {
        var entities = Oc.Map(map, "entities") ?? new Dictionary<string, object?>(StringComparer.Ordinal);
        var document = new ProjectDocument
        {
            Raw = map,
            Id = Oc.Str(map, "id"),
            Name = Oc.Str(map, "name"),
            Revision = Oc.Long(map, "revision"),
            Settings = Oc.Map(map, "settings") ?? new Dictionary<string, object?>(StringComparer.Ordinal)
        };

        foreach (var item in Oc.Maps(entities, "characters"))
        {
            document.Characters.Add(new EntityRow
            {
                Id = Oc.Str(item, "id"),
                Kind = "character",
                Title = Oc.Str(item, "name"),
                Tagline = Oc.Str(item, "tagline"),
                Subtitle = Oc.Truncate(Oc.Str(item, "summary"), 90),
                Raw = item
            });
        }
        foreach (var item in Oc.Maps(entities, "worldEntries"))
        {
            document.WorldEntries.Add(new EntityRow
            {
                Id = Oc.Str(item, "id"),
                Kind = "worldEntry",
                Title = Oc.Str(item, "title"),
                Subtitle = Oc.Truncate(Oc.Str(item, "summary"), 90),
                Raw = item
            });
        }
        foreach (var item in Oc.Maps(entities, "documents"))
        {
            document.Documents.Add(new EntityRow
            {
                Id = Oc.Str(item, "id"),
                Kind = "document",
                Title = Oc.Str(item, "title"),
                Subtitle = $"{Oc.Long(item, "wordCount")} 字",
                Raw = item
            });
        }
        foreach (var item in Oc.Maps(entities, "relations"))
        {
            document.Relations.Add(new EntityRow
            {
                Id = Oc.Str(item, "id"),
                Kind = "relation",
                Title = Oc.Str(item, "label"),
                Subtitle = Oc.Truncate(Oc.Str(item, "summary"), 90),
                Raw = item
            });
        }
        foreach (var item in Oc.Maps(entities, "events"))
        {
            document.Events.Add(new EntityRow
            {
                Id = Oc.Str(item, "id"),
                Kind = "event",
                Title = Oc.Str(item, "title"),
                Subtitle = Oc.Truncate(Oc.Str(item, "summary"), 90),
                Raw = item
            });
        }
        foreach (var item in Oc.Maps(entities, "maps"))
        {
            document.Maps.Add(new EntityRow
            {
                Id = Oc.Str(item, "id"),
                Kind = "map",
                Title = Oc.Str(item, "name"),
                Subtitle = Oc.Truncate(Oc.Str(item, "summary"), 90),
                Raw = item
            });
        }
        foreach (var item in Oc.AsList(map.TryGetValue("assetIndex", out var assets) ? assets : null))
        {
            if (Oc.AsMap(item) is { } asset) document.AssetIndex.Add(asset);
        }
        return document;
    }
}

/// <summary>v2 仓储封装：与 webui remoteRepository 的 op 语义一一对应。</summary>
public sealed class WorkspaceRepository : IAsyncDisposable
{
    private readonly V2RpcClient _client;

    public WorkspaceRepository(V2RpcClient client) => _client = client;

    public V2RpcClient Client => _client;

    /// <summary>统一动作日志：成功记 info，失败记 warn 后原样抛出。</summary>
    private static async Task<T> TraceAsync<T>(string action, Func<Task<T>> run)
    {
        try
        {
            var result = await run();
            AppLog.Info("data", $"{action} 成功");
            return result;
        }
        catch (Exception error)
        {
            AppLog.Warn("data", $"{action} 失败：{error.Message}");
            throw;
        }
    }

    private static async Task TraceActionAsync(string action, Func<Task> run)
    {
        try
        {
            await run();
            AppLog.Info("data", $"{action} 成功");
        }
        catch (Exception error)
        {
            AppLog.Warn("data", $"{action} 失败：{error.Message}");
            throw;
        }
    }

    private static List<Dictionary<string, object?>> MapList(object? result) =>
        Oc.AsList(result).Select(Oc.AsMap).Where(map => map is not null).Select(map => map!).ToList();

    public Task<IReadOnlyList<ProjectSummary>> ListProjectsAsync(bool trash = false,
        CancellationToken cancellationToken = default)
        => TraceAsync<IReadOnlyList<ProjectSummary>>($"projects.list trash={trash}", async () =>
        {
            var payload = new Dictionary<string, object?>(StringComparer.Ordinal);
            if (trash) payload["trash"] = true;
            var result = await _client.CallAsync("projects.list", payload, cancellationToken);
            var list = new List<ProjectSummary>();
            foreach (var item in Oc.AsList(result))
            {
                if (Oc.AsMap(item) is { } map) list.Add(ProjectSummary.FromMap(map));
            }
            return list;
        });

    public Task<ProjectDocument> LoadProjectAsync(string id, CancellationToken cancellationToken = default)
        => TraceAsync($"projects.get {id}", async () =>
        {
            var map = await _client.CallMapAsync("projects.get", new Dictionary<string, object?> { ["id"] = id }, cancellationToken);
            return ProjectDocument.FromMap(map);
        });

    public Task<ProjectSummary> CreateProjectAsync(string name, string description,
        CancellationToken cancellationToken = default)
        => TraceAsync($"projects.create {name}", async () =>
        {
            var map = await _client.CallMapAsync("projects.create", new Dictionary<string, object?>
            {
                ["name"] = name,
                ["description"] = description
            }, cancellationToken);
            return ProjectSummary.FromMap(map);
        });

    public Task RenameProjectAsync(string id, string name, string description,
        CancellationToken cancellationToken = default)
        => TraceActionAsync($"projects.rename {id}", async () =>
        {
            var project = await _client.CallMapAsync("projects.get", new Dictionary<string, object?> { ["id"] = id }, cancellationToken);
            var revision = Oc.Long(project, "revision");
            await _client.CallAsync("projects.rename", new Dictionary<string, object?>
            {
                ["id"] = id,
                ["name"] = name,
                ["description"] = description,
                ["baseRevision"] = revision
            }, cancellationToken);
        });

    public Task DeleteProjectAsync(string id, bool purge, CancellationToken cancellationToken = default)
        => TraceActionAsync($"projects.delete {id} purge={purge}", async () =>
        {
            var project = await _client.CallMapAsync("projects.get", new Dictionary<string, object?> { ["id"] = id }, cancellationToken);
            await _client.CallAsync("projects.delete", new Dictionary<string, object?>
            {
                ["id"] = id,
                ["confirm"] = Oc.Str(project, "name"),
                ["purge"] = purge
            }, cancellationToken);
        });

    public Task<Dictionary<string, object?>> CommitAsync(string projectId, long baseRevision,
        IEnumerable<Dictionary<string, object?>> puts, IEnumerable<Dictionary<string, object?>>? deletes = null,
        string? label = null, string source = "local", CancellationToken cancellationToken = default)
    {
        var putList = puts.ToList();
        var deleteList = (deletes ?? Enumerable.Empty<Dictionary<string, object?>>()).ToList();
        return TraceAsync($"commit.create {projectId} baseRev={baseRevision} puts={putList.Count} deletes={deleteList.Count} source={source}",
            async () =>
            {
                var batch = new Dictionary<string, object?>(StringComparer.Ordinal)
                {
                    ["baseRevision"] = baseRevision,
                    ["puts"] = putList.Select(item => (object?)item).ToList(),
                    ["deletes"] = deleteList.Select(item => (object?)item).ToList(),
                    ["commit"] = new Dictionary<string, object?>(StringComparer.Ordinal)
                    {
                        ["source"] = source,
                        ["label"] = label ?? string.Empty
                    }
                };
                return await _client.CallMapAsync("commit.create", new Dictionary<string, object?>
                {
                    ["id"] = projectId,
                    ["batch"] = batch
                }, cancellationToken);
            });
    }

    public Task<IReadOnlyList<Dictionary<string, object?>>> ListHistoryAsync(string projectId, int limit = 50,
        CancellationToken cancellationToken = default)
        => TraceAsync<IReadOnlyList<Dictionary<string, object?>>>($"history.list {projectId}", async () =>
        {
            var result = await _client.CallAsync("history.list", new Dictionary<string, object?>
            {
                ["id"] = projectId,
                ["limit"] = (long)limit
            }, cancellationToken);
            return MapList(result);
        });

    public Task<IReadOnlyList<Dictionary<string, object?>>> ListBranchesAsync(string projectId,
        CancellationToken cancellationToken = default)
        => TraceAsync<IReadOnlyList<Dictionary<string, object?>>>($"branches.list {projectId}", async () =>
        {
            var result = await _client.CallAsync("branches.list", new Dictionary<string, object?> { ["id"] = projectId }, cancellationToken);
            return MapList(result);
        });

    public Task<IReadOnlyList<Dictionary<string, object?>>> ListSnapshotsAsync(string projectId,
        CancellationToken cancellationToken = default)
        => TraceAsync<IReadOnlyList<Dictionary<string, object?>>>($"snapshots.list {projectId}", async () =>
        {
            var result = await _client.CallAsync("snapshots.list", new Dictionary<string, object?> { ["id"] = projectId }, cancellationToken);
            return MapList(result);
        });

    public Task<Dictionary<string, object?>> CreateSnapshotAsync(string projectId, string label,
        CancellationToken cancellationToken = default)
        => TraceAsync($"snapshots.create {projectId}", () => _client.CallMapAsync("snapshots.create", new Dictionary<string, object?>
        {
            ["id"] = projectId,
            ["label"] = label
        }, cancellationToken));

    public Task<DownloadedBinary> ExportAsync(string projectId, string format,
        CancellationToken cancellationToken = default)
        => TraceAsync($"export.download {projectId} format={format}", () => _client.DownloadAsync("export.download", new Dictionary<string, object?>
        {
            ["projectId"] = projectId,
            ["format"] = format
        }, cancellationToken));

    public Task<Dictionary<string, object?>> UploadAssetAsync(string projectId, string name, string mime, byte[] bytes,
        CancellationToken cancellationToken = default)
        => TraceAsync($"assets.upload {projectId} name={name} size={bytes.Length}", async () =>
        {
            var result = await _client.UploadAsync("assets.upload", new Dictionary<string, object?>
            {
                ["projectId"] = projectId,
                ["name"] = name,
                ["mime"] = mime
            }, bytes, cancellationToken: cancellationToken);
            return (V2RpcClient.Normalize(result) as Dictionary<string, object?>)
                   ?? new Dictionary<string, object?>(StringComparer.Ordinal);
        });

    public Task<DownloadedBinary> DownloadAssetAsync(string projectId, string assetId,
        CancellationToken cancellationToken = default)
        => TraceAsync($"assets.download {projectId} {assetId}", () => _client.DownloadAsync("assets.download", new Dictionary<string, object?>
        {
            ["projectId"] = projectId,
            ["assetId"] = assetId
        }, cancellationToken));

    public Task DeleteAssetAsync(string projectId, string assetId, CancellationToken cancellationToken = default)
        => TraceActionAsync($"assets.delete {projectId} {assetId}", () => _client.CallAsync("assets.delete", new Dictionary<string, object?>
        {
            ["projectId"] = projectId,
            ["assetId"] = assetId
        }, cancellationToken));

    /// <summary>查询服务端运行日志（admin.logs.list，需要 server.logs.read 权限；旧服务端返回 unknown_op）。</summary>
    public Task<ServerLogPage> ListServerLogsAsync(int limit = 200, string? level = null, string? source = null,
        string? text = null, long? afterSeq = null, long? beforeSeq = null,
        CancellationToken cancellationToken = default)
    {
        var op = ProtocolConstants.OpNames[ProtocolConstants.OpIds.AdminLogsList];
        return TraceAsync($"admin.logs.list limit={limit}", async () =>
        {
            var payload = new Dictionary<string, object?>(StringComparer.Ordinal)
            {
                ["limit"] = (long)limit
            };
            if (!string.IsNullOrEmpty(level)) payload["level"] = level;
            if (!string.IsNullOrEmpty(source)) payload["source"] = source;
            if (!string.IsNullOrEmpty(text)) payload["text"] = text;
            if (afterSeq is not null) payload["afterSeq"] = afterSeq.Value;
            if (beforeSeq is not null) payload["beforeSeq"] = beforeSeq.Value;
            var map = await _client.CallMapAsync(op, payload, cancellationToken);
            var logs = new List<ServerLogEntry>();
            foreach (var item in Oc.Maps(map, "logs"))
            {
                logs.Add(new ServerLogEntry(
                    Oc.Long(item, "seq"),
                    Oc.Str(item, "at"),
                    Oc.Str(item, "level"),
                    Oc.Str(item, "source"),
                    Oc.Str(item, "message")));
            }
            logs.Sort((left, right) => left.Seq.CompareTo(right.Seq));
            return new ServerLogPage(logs, Oc.Bool(map, "hasMore"));
        });
    }

    public ValueTask DisposeAsync() => _client.DisposeAsync();
}
