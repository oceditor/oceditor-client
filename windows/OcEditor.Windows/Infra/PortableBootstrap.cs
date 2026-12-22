using System.Runtime.CompilerServices;

namespace OcEditor.Windows;

internal static class PortableBootstrap
{
    [ModuleInitializer]
    internal static void Initialize()
    {
        // 单文件自解压发布时，Windows App SDK 原生组件位于解压目录，需在 WinUI 初始化前告知运行时。
        if (string.IsNullOrEmpty(Environment.GetEnvironmentVariable("MICROSOFT_WINDOWSAPPRUNTIME_BASE_DIRECTORY")))
        {
            Environment.SetEnvironmentVariable("MICROSOFT_WINDOWSAPPRUNTIME_BASE_DIRECTORY", AppContext.BaseDirectory);
        }
    }
}
