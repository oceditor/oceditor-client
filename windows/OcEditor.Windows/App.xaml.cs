using Microsoft.UI.Xaml;
using OcEditor.Windows.ViewModels;

namespace OcEditor.Windows;

public partial class App : Application
{
    private Window? _window;
    public static ShellViewModel? Shell { get; private set; }
    public static Window? MainWindow { get; private set; }

    public App()
    {
        AppDomain.CurrentDomain.UnhandledException += (_, args) =>
            LogCrash("AppDomain", args.ExceptionObject as Exception);
        TaskScheduler.UnobservedTaskException += (_, args) =>
            LogCrash("TaskScheduler", args.Exception);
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
        try
        {
            var path = Path.Combine(
                Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData),
                "OCEditor", "winui-crash.log");
            Directory.CreateDirectory(Path.GetDirectoryName(path)!);
            File.AppendAllText(path, $"[{DateTime.Now:O}] {stage}: {error}\n");
        }
        catch
        {
            // 忽略日志失败
        }
    }
}
