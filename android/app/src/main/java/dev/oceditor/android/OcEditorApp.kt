package dev.oceditor.android

import android.app.Application
import dev.oceditor.android.log.AppLog

/** 应用入口：最早初始化统一日志，并记录未捕获异常后交回系统默认处理器。 */
class OcEditorApp : Application() {
    override fun onCreate() {
        super.onCreate()
        AppLog.configure(this)
        val previous = Thread.getDefaultUncaughtExceptionHandler()
        Thread.setDefaultUncaughtExceptionHandler { thread, error ->
            AppLog.error("host", "未捕获异常 thread=${thread.name}: ${error.javaClass.simpleName}: ${error.message}")
            previous?.uncaughtException(thread, error)
        }
        AppLog.info("host", "Android 宿主启动")
    }
}
