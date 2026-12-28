using System.Collections.ObjectModel;
using System.Text.Json;
using OcEditor.Windows.Infra;
using OcEditor.Windows.Models;
using OcEditor.Windows.Services;

namespace OcEditor.Windows.ViewModels;

/// <summary>
/// 正文编辑器：原生是唯一权威。WebView2 只提交 {txId, baseRev, intent}，
/// 原生应用后回 ack/setDoc，并用 txId 过滤回显；undo/redo 归原生。
/// </summary>
public sealed class EditorViewModel : ObservableObject
{
    private readonly Func<ProjectDocument?> _projectProvider;
    private readonly Func<string, Task> _report;
    private readonly Func<ProjectDocument, Task> _reload;
    private WorkspaceRepository? _repository;

    private EntityRow? _selectedDocument;
    private string _contentJson = "{\"type\":\"doc\",\"content\":[]}";
    private string _text = string.Empty;
    private long _wordCount;
    private long _revision;
    private bool _isDirty;
    private bool _isSaving;
    private string _saveState = "未修改";
    private long _lastTx;
    private readonly HashSet<long> _seenTx = new();

    private readonly Stack<DocState> _undo = new();
    private readonly Stack<DocState> _redo = new();

    public ObservableCollection<EntityRow> Documents { get; } = new();
    public ObservableCollection<Dictionary<string, object?>> Snapshots { get; } = new();

    /// <summary>文档被外部替换（切换/快照/重载）时触发，页面据此把原生状态推给 WebView。</summary>
    public event Action? DocumentLoaded;

    public EntityRow? SelectedDocument
    {
        get => _selectedDocument;
        set
        {
            if (!SetProperty(ref _selectedDocument, value)) return;
            OnPropertyChanged(nameof(DocumentTitle));
            _ = OpenDocumentAsync();
        }
    }

    public string DocumentTitle => SelectedDocument?.Title ?? "未选择文档";
    public string ContentJson => _contentJson;
    public string Text => _text;
    public long WordCount
    {
        get => _wordCount;
        private set => SetProperty(ref _wordCount, value);
    }
    public long Revision
    {
        get => _revision;
        private set => SetProperty(ref _revision, value);
    }
    public bool IsDirty
    {
        get => _isDirty;
        private set
        {
            if (SetProperty(ref _isDirty, value)) OnPropertyChanged(nameof(DirtyLabel));
        }
    }
    public bool IsSaving
    {
        get => _isSaving;
        private set => SetProperty(ref _isSaving, value);
    }
    public string SaveState
    {
        get => _saveState;
        private set => SetProperty(ref _saveState, value);
    }
    public string DirtyLabel => IsDirty ? "有未保存修改" : "已保存";
    public long NextTx => Interlocked.Increment(ref _lastTx);

    public EditorViewModel(
        Func<ProjectDocument?> projectProvider,
        Func<string, Task> report,
        Func<ProjectDocument, Task> reload)
    {
        _projectProvider = projectProvider;
        _report = report;
        _reload = reload;
    }

    public void AttachRepository(WorkspaceRepository? repository) => _repository = repository;

    public void Load(ProjectDocument project)
    {
        Documents.Clear();
        foreach (var document in project.Documents) Documents.Add(document);
        Revision = project.Revision;
        Snapshots.Clear();
        SelectedDocument = Documents.FirstOrDefault();
        if (SelectedDocument is null)
        {
            _contentJson = "{\"type\":\"doc\",\"content\":[]}";
            _text = string.Empty;
            WordCount = 0;
            IsDirty = false;
            SaveState = "当前工程没有文档";
            OnPropertyChanged(nameof(DocumentTitle));
        }
    }

    private async Task OpenDocumentAsync()
    {
        if (SelectedDocument is null) return;
        if (IsDirty) await SaveAsync(false);
        var raw = SelectedDocument.Raw;
        var content = raw.TryGetValue("content", out var contentValue) ? contentValue : null;
        _contentJson = content is null ? "{\"type\":\"doc\",\"content\":[]}" : JsonSerializer.Serialize(content);
        _text = Oc.Str(raw, "contentText");
        WordCount = Oc.Long(raw, "wordCount");
        IsDirty = false;
        SaveState = "已加载";
        _undo.Clear();
        _redo.Clear();
        _seenTx.Clear();
        Raise(nameof(ContentJson), nameof(Text), nameof(DocumentTitle));
        DocumentLoaded?.Invoke();
    }

    /// <summary>应用 WebView 提交的替换意图；重复 txId 直接忽略（回显过滤）。</summary>
    public bool ApplyReplace(long txId, long baseRevision, string docJson, string text)
    {
        if (!_seenTx.Add(txId)) return false;
        if (baseRevision != 0 && baseRevision != Revision)
        {
            // 原生权威：旧基线的输入仍然接受，但标记冲突提示由保存时的乐观锁兜底
        }
        try
        {
            using var document = JsonDocument.Parse(docJson);
            var parsed = Convert(document.RootElement);
            _undo.Push(new DocState(_contentJson, _text, WordCount));
            _redo.Clear();
            _contentJson = JsonSerializer.Serialize(parsed);
            _text = text;
            WordCount = CountWords(text);
            IsDirty = true;
            SaveState = "编辑中…";
            Raise(nameof(ContentJson), nameof(Text));
            return true;
        }
        catch (JsonException error)
        {
            _ = _report($"编辑器数据解析失败：{error.Message}");
            return false;
        }
    }

    public DocState? UndoState()
    {
        if (_undo.Count == 0) return null;
        _redo.Push(new DocState(_contentJson, _text, WordCount));
        var state = _undo.Pop();
        Restore(state);
        return state;
    }

    public DocState? RedoState()
    {
        if (_redo.Count == 0) return null;
        _undo.Push(new DocState(_contentJson, _text, WordCount));
        var state = _redo.Pop();
        Restore(state);
        return state;
    }

    private void Restore(DocState state)
    {
        _contentJson = state.ContentJson;
        _text = state.Text;
        WordCount = state.WordCount;
        IsDirty = true;
        SaveState = "编辑中…";
        Raise(nameof(ContentJson), nameof(Text));
    }

    public async Task<bool> SaveAsync(bool manual)
    {
        if (_repository is null || SelectedDocument is null || _projectProvider() is null) return false;
        if (!IsDirty && !manual)
        {
            SaveState = Revision > 0 ? $"已保存 · rev {Revision}" : "已保存";
            return true;
        }
        if (IsSaving) return false;
        IsSaving = true;
        SaveState = "保存中…";
        AppLog.Debug("editor", $"开始保存《{SelectedDocument.Title}》 rev {Revision}");
        try
        {
            var project = _projectProvider()!;
            using var document = JsonDocument.Parse(_contentJson);
            var content = Convert(document.RootElement);
            var entity = new Dictionary<string, object?>(SelectedDocument.Raw, StringComparer.Ordinal)
            {
                ["content"] = content,
                ["contentText"] = _text,
                ["wordCount"] = WordCount
            };
            var put = new Dictionary<string, object?>(StringComparer.Ordinal)
            {
                ["kind"] = "document",
                ["entity"] = entity
            };
            var result = await _repository.CommitAsync(project.Id, project.Revision,
                new[] { put }, label: $"保存《{SelectedDocument.Title}》", source: "local");
            var newRevision = Oc.Long(result, "revision", project.Revision + 1);
            project.Revision = newRevision;
            project.Raw["revision"] = newRevision;
            SelectedDocument.Raw["content"] = content;
            SelectedDocument.Raw["contentText"] = _text;
            SelectedDocument.Raw["wordCount"] = WordCount;
            Revision = newRevision;
            IsDirty = false;
            SaveState = $"已保存 · rev {newRevision}";
            AppLog.Info("editor", $"保存成功《{SelectedDocument.Title}》 rev {newRevision}");
            await _report($"《{SelectedDocument.Title}》已保存，rev {newRevision}");
            return true;
        }
        catch (RpcException error) when (error.IsRevisionConflict)
        {
            AppLog.Warn("editor", $"保存冲突《{SelectedDocument?.Title}》：{error.Message}");
            SaveState = "版本冲突，正在重新载入…";
            var project = _projectProvider();
            if (project is not null) await _reload(project);
            await _report("版本冲突：数据已被其他窗口修改，已重新载入工程");
            return false;
        }
        catch (Exception error)
        {
            AppLog.Error("editor", $"保存失败《{SelectedDocument?.Title}》：{error.Message}");
            SaveState = "保存失败";
            await _report($"保存失败：{error.Message}");
            return false;
        }
        finally
        {
            IsSaving = false;
        }
    }

    public async Task CreateSnapshotAsync()
    {
        if (_repository is null || _projectProvider() is not { } project) return;
        if (IsDirty) await SaveAsync(false);
        try
        {
            var snapshot = await _repository.CreateSnapshotAsync(project.Id, $"手动快照 {DateTime.Now:HH:mm:ss}");
            Snapshots.Insert(0, snapshot);
            await _report($"已创建快照 {Oc.Str(snapshot, "label")}");
        }
        catch (Exception error)
        {
            await _report($"创建快照失败：{error.Message}");
        }
    }

    public async Task LoadSnapshotsAsync()
    {
        if (_repository is null || _projectProvider() is not { } project) return;
        try
        {
            var list = await _repository.ListSnapshotsAsync(project.Id);
            Snapshots.Clear();
            foreach (var item in list) Snapshots.Add(item);
        }
        catch (Exception error)
        {
            await _report($"读取快照失败：{error.Message}");
        }
    }

    public sealed record DocState(string ContentJson, string Text, long WordCount);

    public static long CountWords(string text)
    {
        long count = 0;
        var inWord = false;
        foreach (var ch in text)
        {
            if (char.IsWhiteSpace(ch))
            {
                inWord = false;
                continue;
            }
            if (ch > 0x2E7F) // 中日韩表意文字/符号：按字计数
            {
                count++;
                inWord = false;
                continue;
            }
            if (!inWord)
            {
                count++;
                inWord = true;
            }
        }
        return count;
    }

    public static object? Convert(JsonElement element)
    {
        switch (element.ValueKind)
        {
            case JsonValueKind.Object:
            {
                var map = new Dictionary<string, object?>(StringComparer.Ordinal);
                foreach (var property in element.EnumerateObject()) map[property.Name] = Convert(property.Value);
                return map;
            }
            case JsonValueKind.Array:
            {
                var list = new List<object?>();
                foreach (var item in element.EnumerateArray()) list.Add(Convert(item));
                return list;
            }
            case JsonValueKind.String:
                return element.GetString();
            case JsonValueKind.Number:
                return element.TryGetInt64(out var number) ? number : element.GetDouble();
            case JsonValueKind.True:
                return true;
            case JsonValueKind.False:
                return false;
            default:
                return null;
        }
    }
}
