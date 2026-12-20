package dev.oceditor.android.data

import android.content.SharedPreferences

/** Android 端登录方式：账号密码或 API 密钥（不存在免登录/回环特权）。 */
enum class LoginMethod {
    PASSWORD,
    API_KEY
}

/** 一次连接使用的凭据；secret 只在内存中存在，不写入 SharedPreferences。 */
data class ConnectionAuth(
    val method: LoginMethod,
    val username: String,
    val secret: String
)

/** 会话令牌持久化抽象：真实实现写入 SharedPreferences，测试使用内存实现。 */
interface SessionTokenStore {
    fun load(): String?
    fun save(token: String?)
}

class PrefsSessionTokenStore(private val prefs: SharedPreferences) : SessionTokenStore {
    override fun load(): String? = prefs.getString(KEY, null)?.takeIf { it.isNotBlank() }

    override fun save(token: String?) {
        val editor = prefs.edit()
        if (token.isNullOrBlank()) editor.remove(KEY) else editor.putString(KEY, token)
        editor.apply()
    }

    companion object {
        const val KEY = "session_token"
    }
}

class MemorySessionTokenStore(private var token: String? = null) : SessionTokenStore {
    override fun load(): String? = token

    override fun save(token: String?) {
        this.token = token
    }
}
