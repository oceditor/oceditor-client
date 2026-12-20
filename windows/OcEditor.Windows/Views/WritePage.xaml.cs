using System.Text.Json;
using Microsoft.UI.Xaml;
using Microsoft.UI.Xaml.Controls;
using Microsoft.UI.Xaml.Navigation;
using Microsoft.Web.WebView2.Core;
using OcEditor.Windows.Models;
using OcEditor.Windows.ViewModels;

namespace OcEditor.Windows.Views;

public sealed partial class WritePage : Page
{
    private ShellViewModel? _shell;
    private EditorViewModel? _editor;
    private bool _webReady;
    private long _tx;
    private readonly DispatcherTimer _autoSave = new() { Interval = TimeSpan.FromSeconds(2.5) };

    public WritePage()
    {
        InitializeComponent();
        _autoSave.Tick += async (_, _) =>
        {
            _autoSave.Stop();
            if (_editor is { IsDirty: true }) await _editor.SaveAsync(false);
        };
    }

    protected override async void OnNavigatedTo(NavigationEventArgs e)
    {
        base.OnNavigatedTo(e);
        if (e.Parameter is not ShellViewModel shell) return;
        _shell = shell;
        _editor = shell.Editor;
        DataContext = shell;
        DocumentList.ItemsSource = _editor.Documents;
        DocumentList.SelectedItem = _editor.SelectedDocument;
        _editor.DocumentLoaded += PushDocument;
        _editor.PropertyChanged += OnEditorPropertyChanged;
        DocumentTitle.Text = _editor.DocumentTitle;
        await EnsureWebViewAsync();
        PushDocument();
    }

    protected override void OnNavigatedFrom(NavigationEventArgs e)
    {
        base.OnNavigatedFrom(e);
        _autoSave.Stop();
        if (_editor is not null)
        {
            _editor.DocumentLoaded -= PushDocument;
            _editor.PropertyChanged -= OnEditorPropertyChanged;
        }
    }

    private void OnEditorPropertyChanged(object? sender, System.ComponentModel.PropertyChangedEventArgs e)
    {
        if (e.PropertyName is nameof(EditorViewModel.DocumentTitle) && _editor is not null)
        {
            DocumentTitle.Text = _editor.DocumentTitle;
        }
        if (e.PropertyName is nameof(EditorViewModel.SaveState))
        {
            DocumentMeta.Text = _editor?.SaveState ?? string.Empty;
        }
    }

    private async Task EnsureWebViewAsync()
    {
        if (_webReady) return;
        try
        {
            await EditorWebView.EnsureCoreWebView2Async();
            var folder = Path.Combine(AppContext.BaseDirectory, "Assets", "editor");
            EditorWebView.CoreWebView2.SetVirtualHostNameToFolderMapping(
                "oceditor.local", folder, CoreWebView2HostResourceAccessKind.DenyCors);
            EditorWebView.CoreWebView2.WebMessageReceived += OnWebMessage;
            EditorWebView.CoreWebView2.Settings.AreDefaultContextMenusEnabled = false;
            EditorWebView.CoreWebView2.Settings.IsStatusBarEnabled = false;
            EditorWebView.Source = new Uri("https://oceditor.local/index.html");
            _webReady = true;
        }
        catch (Exception error)
        {
            if (_shell is not null) _shell.StatusText = $"WebView2 初始化失败：{error.Message}";
        }
    }

    private void OnWebMessage(object? sender, CoreWebView2WebMessageReceivedEventArgs e)
    {
        if (_editor is null) return;
        JsonDocument document;
        try
        {
            document = JsonDocument.Parse(e.WebMessageAsJson);
        }
        catch
        {
            return;
        }
        using (document)
        {
            var root = document.RootElement;
            var type = root.TryGetProperty("type", out var typeValue) ? typeValue.GetString() : null;
            switch (type)
            {
                case "ready":
                    PushDocument();
                    break;
                case "intent":
                {
                    var txId = root.TryGetProperty("txId", out var txValue) ? txValue.GetInt64() : 0;
                    var baseRev = root.TryGetProperty("baseRev", out var revValue) ? revValue.GetInt64() : 0;
                    var text = root.TryGetProperty("text", out var textValue) ? textValue.GetString() ?? string.Empty : string.Empty;
                    var docJson = root.TryGetProperty("doc", out var docValue) ? docValue.GetRawText() : "{\"type\":\"doc\",\"content\":[]}";
                    var applied = _editor.ApplyReplace(txId, baseRev, docJson, text);
                    PostToWeb(new { type = applied ? "ack" : "nack", txId });
                    if (applied) _autoSave.Start();
                    break;
                }
                case "undo":
                {
                    var state = _editor.UndoState();
                    if (state is not null) PushState(state);
                    _autoSave.Start();
                    break;
                }
                case "redo":
                {
                    var state = _editor.RedoState();
                    if (state is not null) PushState(state);
                    _autoSave.Start();
                    break;
                }
                case "save":
                    _ = _editor.SaveAsync(true);
                    break;
                case "log":
                    if (_shell is not null && root.TryGetProperty("message", out var message))
                    {
                        _shell.StatusText = $"编辑器：{message.GetString()}";
                    }
                    break;
            }
        }
    }

    private void PushState(EditorViewModel.DocState state)
    {
        var txId = Interlocked.Increment(ref _tx);
        PostRaw(
            $"{{\"type\":\"setDoc\",\"txId\":{txId},\"rev\":{_editor?.Revision ?? 0}," +
            $"\"text\":{JsonSerializer.Serialize(state.Text)},\"doc\":{state.ContentJson}}}");
    }

    private void PushDocument()
    {
        if (_editor is null || !_webReady) return;
        if (EditorWebView.CoreWebView2 is null) return;
        var txId = Interlocked.Increment(ref _tx);
        PostRaw(
            $"{{\"type\":\"setDoc\",\"txId\":{txId},\"rev\":{_editor.Revision}," +
            $"\"text\":{JsonSerializer.Serialize(_editor.Text)},\"doc\":{_editor.ContentJson}}}");
        DocumentTitle.Text = _editor.DocumentTitle;
        DocumentMeta.Text = _editor.SaveState;
    }

    private void PostToWeb(object payload)
    {
        var json = JsonSerializer.Serialize(payload);
        PostRaw(json);
    }

    private void PostRaw(string json)
    {
        try
        {
            EditorWebView.CoreWebView2?.PostWebMessageAsJson(json);
        }
        catch
        {
            // WebView 尚未就绪
        }
    }

    private void OnDocumentSelected(object sender, SelectionChangedEventArgs e)
    {
        if (_editor is null || DocumentList.SelectedItem is not EntityRow row) return;
        _editor.SelectedDocument = row;
    }

    private async void OnSave(object sender, RoutedEventArgs e)
    {
        if (_editor is null) return;
        await _editor.SaveAsync(true);
        DocumentMeta.Text = _editor.SaveState;
    }

    private void OnUndo(object sender, RoutedEventArgs e)
    {
        var state = _editor?.UndoState();
        if (state is not null) PushState(state);
    }

    private void OnRedo(object sender, RoutedEventArgs e)
    {
        var state = _editor?.RedoState();
        if (state is not null) PushState(state);
    }

    private async void OnSnapshot(object sender, RoutedEventArgs e)
    {
        if (_editor is null) return;
        await _editor.CreateSnapshotAsync();
    }
}
