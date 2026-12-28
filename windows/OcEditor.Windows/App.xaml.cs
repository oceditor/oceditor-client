using Microsoft.UI.Xaml;
using OcEditor.Windows.Services;
using OcEditor.Windows.ViewModels;

namespace OcEditor.Windows;

public partial class App : Application
{
    private Window? _window;
    public static ShellViewModel? Shell { get; private set; }
    public static Window? MainWindow { get; private set; }

    /// <summary>宿主数据目录：OCEDITOR_DATA_DIR 优先，否则 %LOCALAPPDATA%\OCEditor\native-data。</summary>
    public static string ResolveDataDirectory() =>
        Environment.GetEnvironmentVariable("OCEDITOR_DATA_DIR") is { Length: > 0 } custom
            ? custom
            : Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "OCEditor", "native-data");

    public App()
    {
        // 启动最早时准备统一日志，后续崩溃与转发来的服务端日志才有落点
        AppLog.Configure(ResolveDataDirectory());
        var dispatcher = Microsoft.UI.Dispatching.DispatcherQueue.GetForCurrentThread();
        if (dispatcher is not null)
        {
            AppLog.UiDispatch = action =>
            {
                if (dispatcher.HasThreadAccess) action();
                else dispatcher.TryEnqueue(() => action());
            };
        }
        AppLog.Info("host", $"Windows 宿主启动 · 日志目录 {AppLog.LogDirectory ?? "(未启用)"}");
        AppDomain.CurrentDomain.UnhandledException += (_, args) =>
            LogCrash("AppDomain", args.ExceptionObject as Exception);
        TaskScheduler.UnobservedTaskException += (_, args) =>
        {
            LogCrash("TaskScheduler", args.Exception);
            args.SetObserved();
        };
        try
        {
            InitializeComponent();
        }
        catch (Exception error)
        {
            LogCrash("InitializeComponent", error);
            throw;
        }
        UnhandledException += (_, args) =>
        {
            LogCrash("Application.UnhandledException", args.Exception);
            if (Shell is not null) Shell.StatusText = $"未处理异常：{args.Message}";
            args.Handled = true;
        };
    }

    protected override void OnLaunched(LaunchActivatedEventArgs args)
    {
        try
        {
            AppDomain.CurrentDomain.ProcessExit += (_, _) => { };
            Shell = new ShellViewModel();
            _window = new MainWindow(Shell);
            MainWindow = _window;
            _window.Activate();
        }
        catch (Exception error)
        {
            LogCrash("OnLaunched", error);
            throw;
        }
    }

    public static void LogCrash(string stage, Exception? error)
    {
        if (error is null)
        {
            AppLog.Error("host", $"{stage}：未知异常");
            return;
        }
        AppLog.Error("host", $"{stage}：{error.GetType().Name}: {error.Message}", error.ToString());
    }
}
