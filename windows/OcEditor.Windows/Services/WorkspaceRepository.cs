using OcEditor.Windows.Models;

namespace OcEditor.Windows.Services;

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

    public async Task<IReadOnlyList<ProjectSummary>> ListProjectsAsync(bool trash = false,
        CancellationToken cancellationToken = default)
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
    }

    public async Task<ProjectDocument> LoadProjectAsync(string id, CancellationToken cancellationToken = default)
    {
        var map = await _client.CallMapAsync("projects.get", new Dictionary<string, object?> { ["id"] = id }, cancellationToken);
        return ProjectDocument.FromMap(map);
    }

    public async Task<ProjectSummary> CreateProjectAsync(string name, string description,
        CancellationToken cancellationToken = default)
    {
        var map = await _client.CallMapAsync("projects.create", new Dictionary<string, object?>
        {
            ["name"] = name,
            ["description"] = description
        }, cancellationToken);
        return ProjectSummary.FromMap(map);
    }

    public async Task RenameProjectAsync(string id, string name, string description,
        CancellationToken cancellationToken = default)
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
    }

    public async Task DeleteProjectAsync(string id, bool purge, CancellationToken cancellationToken = default)
    {
        var project = await _client.CallMapAsync("projects.get", new Dictionary<string, object?> { ["id"] = id }, cancellationToken);
        await _client.CallAsync("projects.delete", new Dictionary<string, object?>
        {
            ["id"] = id,
            ["confirm"] = Oc.Str(project, "name"),
            ["purge"] = purge
        }, cancellationToken);
    }

    public async Task<Dictionary<string, object?>> CommitAsync(string projectId, long baseRevision,
        IEnumerable<Dictionary<string, object?>> puts, IEnumerable<Dictionary<string, object?>>? deletes = null,
        string? label = null, string source = "local", CancellationToken cancellationToken = default)
    {
        var batch = new Dictionary<string, object?>(StringComparer.Ordinal)
        {
            ["baseRevision"] = baseRevision,
            ["puts"] = puts.Select(item => (object?)item).ToList(),
            ["deletes"] = (deletes ?? Enumerable.Empty<Dictionary<string, object?>>())
                .Select(item => (object?)item).ToList(),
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
    }

    public async Task<IReadOnlyList<Dictionary<string, object?>>> ListHistoryAsync(string projectId, int limit = 50,
        CancellationToken cancellationToken = default)
    {
        var result = await _client.CallAsync("history.list", new Dictionary<string, object?>
        {
            ["id"] = projectId,
            ["limit"] = (long)limit
        }, cancellationToken);
        return Oc.AsList(result).Select(Oc.AsMap).Where(map => map is not null).Select(map => map!).ToList();
    }

    public async Task<IReadOnlyList<Dictionary<string, object?>>> ListBranchesAsync(string projectId,
        CancellationToken cancellationToken = default)
    {
        var result = await _client.CallAsync("branches.list", new Dictionary<string, object?> { ["id"] = projectId }, cancellationToken);
        return Oc.AsList(result).Select(Oc.AsMap).Where(map => map is not null).Select(map => map!).ToList();
    }

    public async Task<IReadOnlyList<Dictionary<string, object?>>> ListSnapshotsAsync(string projectId,
        CancellationToken cancellationToken = default)
    {
        var result = await _client.CallAsync("snapshots.list", new Dictionary<string, object?> { ["id"] = projectId }, cancellationToken);
        return Oc.AsList(result).Select(Oc.AsMap).Where(map => map is not null).Select(map => map!).ToList();
    }

    public Task<Dictionary<string, object?>> CreateSnapshotAsync(string projectId, string label,
        CancellationToken cancellationToken = default)
        => _client.CallMapAsync("snapshots.create", new Dictionary<string, object?>
        {
            ["id"] = projectId,
            ["label"] = label
        }, cancellationToken);

    public Task<DownloadedBinary> ExportAsync(string projectId, string format,
        CancellationToken cancellationToken = default)
        => _client.DownloadAsync("export.download", new Dictionary<string, object?>
        {
            ["projectId"] = projectId,
            ["format"] = format
        }, cancellationToken);

    public Task<Dictionary<string, object?>> UploadAssetAsync(string projectId, string name, string mime, byte[] bytes,
        CancellationToken cancellationToken = default)
        => _client.UploadAsync("assets.upload", new Dictionary<string, object?>
        {
            ["projectId"] = projectId,
            ["name"] = name,
            ["mime"] = mime
        }, bytes, cancellationToken: cancellationToken)
            .ContinueWith(task => (V2RpcClient.Normalize(task.Result) as Dictionary<string, object?>)
                                  ?? new Dictionary<string, object?>(StringComparer.Ordinal),
                cancellationToken, TaskContinuationOptions.ExecuteSynchronously, TaskScheduler.Default);

    public Task<DownloadedBinary> DownloadAssetAsync(string projectId, string assetId,
        CancellationToken cancellationToken = default)
        => _client.DownloadAsync("assets.download", new Dictionary<string, object?>
        {
            ["projectId"] = projectId,
            ["assetId"] = assetId
        }, cancellationToken);

    public Task DeleteAssetAsync(string projectId, string assetId, CancellationToken cancellationToken = default)
        => _client.CallAsync("assets.delete", new Dictionary<string, object?>
        {
            ["projectId"] = projectId,
            ["assetId"] = assetId
        }, cancellationToken);

    public ValueTask DisposeAsync() => _client.DisposeAsync();
}
