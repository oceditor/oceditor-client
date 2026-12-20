package dev.oceditor.android.ui

import android.app.Application
import android.content.Context
import android.net.Uri
import androidx.lifecycle.AndroidViewModel
import androidx.lifecycle.viewModelScope
import dev.oceditor.android.data.ConnectionAuth
import dev.oceditor.android.data.LoginMethod
import dev.oceditor.android.data.PendingOp
import dev.oceditor.android.data.PrefsSessionTokenStore
import dev.oceditor.android.data.WorkspaceRepository
import dev.oceditor.android.mod.InstalledMod
import dev.oceditor.android.mod.ModCommand
import dev.oceditor.android.mod.ModRuntime
import dev.oceditor.android.mod.ModStore
import dev.oceditor.android.net.CertificateTrustStore
import dev.oceditor.android.net.OcClient
import dev.oceditor.android.net.OcConnection
import dev.oceditor.android.net.OcPhase
import dev.oceditor.android.net.TlsDecision
import dev.oceditor.android.net.TrustedCertificate
import dev.oceditor.android.protocol.CborMaps
import dev.oceditor.android.protocol.ProtocolConstants
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.filter
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import java.io.IOException

data class WorkspaceUiState(
    val connection: OcConnection = OcConnection(OcPhase.DISCONNECTED),
    val serverUrl: String = "",
    val loginMethod: LoginMethod = LoginMethod.PASSWORD,
    val username: String = "",
    /** 密码或 API 密钥：只在内存中，不写入 SharedPreferences。 */
    val secret: String = "",
    val adminOpen: Boolean = false,
    val developerMode: Boolean = true,
    val trustedCertificates: List<TrustedCertificate> = emptyList(),
    val projects: List<Map<String, Any?>> = emptyList(),
    val project: Map<String, Any?>? = null,
    val pending: Int = 0,
    val mods: List<InstalledMod> = emptyList(),
    val selectedTab: String = TAB_OVERVIEW,
    val loading: Boolean = false,
    val message: String? = null
) {
    val connected: Boolean get() = connection.phase == OcPhase.READY

    companion object {
        const val TAB_OVERVIEW = "overview"
    }
}

class WorkspaceViewModel(application: Application) : AndroidViewModel(application) {
    private val prefs = application.getSharedPreferences("oceditor", Context.MODE_PRIVATE)
    private val trustStore = CertificateTrustStore.from(application)
    private val sessionTokens = PrefsSessionTokenStore(prefs)
    private val client = OcClient(viewModelScope, trustStore = trustStore, sessionTokens = sessionTokens)
    val admin = AdminViewModel(client, viewModelScope)
    private val repository = WorkspaceRepository(application)
    private val modStore = ModStore(application)
    private val modRuntime = ModRuntime()

    private val _state = MutableStateFlow(
        WorkspaceUiState(
            serverUrl = prefs.getString(KEY_SERVER_URL, DEFAULT_SERVER_URL) ?: DEFAULT_SERVER_URL,
            loginMethod = if (prefs.getString(KEY_AUTH_METHOD, "password") == "apikey") {
                LoginMethod.API_KEY
            } else {
                LoginMethod.PASSWORD
            },
            username = prefs.getString(KEY_USERNAME, "") ?: "",
            developerMode = trustStore.developerMode,
            trustedCertificates = trustStore.snapshot()
        )
    )
    val state: StateFlow<WorkspaceUiState> = _state.asStateFlow()

    init {
        viewModelScope.launch {
            client.connection.collect { connection ->
                _state.update {
                    it.copy(
                        connection = connection,
                        adminOpen = if (connection.phase == OcPhase.READY) it.adminOpen else false
                    )
                }
            }
        }
        viewModelScope.launch {
            repository.projects.collect { projects -> _state.update { it.copy(projects = projects) } }
        }
        viewModelScope.launch {
            repository.project.collect { project -> _state.update { it.copy(project = project) } }
        }
        viewModelScope.launch {
            repository.pending.collect { pending -> _state.update { it.copy(pending = pending) } }
        }
        viewModelScope.launch {
            client.connection.filter { it.phase == OcPhase.READY }.collect { onConnected() }
        }
        viewModelScope.launch {
            val mods = withContext(Dispatchers.IO) { modStore.list() }
            _state.update { it.copy(mods = mods) }
            for (mod in mods.filter { it.enabled }) {
                runCatching { withContext(Dispatchers.IO) { startMod(mod) } }
                    .onFailure { withContext(Dispatchers.IO) { modStore.setEnabled(mod, false) } }
            }
            refreshMods()
        }
    }

    fun updateServerUrl(value: String) = _state.update { it.copy(serverUrl = value) }

    fun updateLoginMethod(method: LoginMethod) = _state.update { it.copy(loginMethod = method) }

    fun updateUsername(value: String) = _state.update { it.copy(username = value) }

    fun updateSecret(value: String) = _state.update { it.copy(secret = value) }

    fun connect() {
        val current = _state.value
        // 只保存地址、登录方式与用户名；密码 / API 密钥绝不落盘
        prefs.edit()
            .putString(KEY_SERVER_URL, current.serverUrl)
            .putString(KEY_AUTH_METHOD, if (current.loginMethod == LoginMethod.API_KEY) "apikey" else "password")
            .putString(KEY_USERNAME, current.username)
            .apply()
        client.connect(
            current.serverUrl,
            ConnectionAuth(current.loginMethod, current.username.trim(), current.secret)
        )
    }

    fun disconnect() = client.disconnect()

    fun openAdmin() = _state.update { it.copy(adminOpen = true) }

    fun closeAdmin() = _state.update { it.copy(adminOpen = false) }

    /** 用户在 TLS 证书确认弹窗中选择后的动作：持久化信任 / 仅本次放行 / 取消。 */
    fun resolveTlsChallenge(decision: TlsDecision) {
        val challenge = _state.value.connection.tlsChallenge ?: return
        when (decision) {
            TlsDecision.TRUST_AND_CONTINUE -> {
                client.trustCertificate(challenge, persist = true)
                refreshTrustState()
                reconnectWithCurrentAuth()
            }
            TlsDecision.CONTINUE_ONCE -> {
                client.trustCertificate(challenge, persist = false)
                refreshTrustState()
                reconnectWithCurrentAuth()
            }
            TlsDecision.CANCEL -> {
                client.clearTlsChallenge()
                client.disconnect()
            }
        }
    }

    fun setDeveloperMode(enabled: Boolean) {
        trustStore.developerMode = enabled
        refreshTrustState()
    }

    fun removeTrustedCertificate(sha256: String) {
        trustStore.remove(sha256)
        refreshTrustState()
    }

    private fun refreshTrustState() {
        _state.update {
            it.copy(
                developerMode = trustStore.developerMode,
                trustedCertificates = trustStore.snapshot()
            )
        }
    }

    private fun reconnectWithCurrentAuth() {
        val current = _state.value
        client.connect(
            current.serverUrl,
            ConnectionAuth(current.loginMethod, current.username.trim(), current.secret)
        )
    }

    fun refreshProjects() {
        viewModelScope.launch {
            _state.update { it.copy(loading = true) }
            runCatching { withContext(Dispatchers.IO) { repository.refreshProjects(client) } }
                .onSuccess { fromServer -> if (!fromServer) message("离线：显示本地缓存的工程列表") }
                .onFailure { message("加载工程失败：${it.message}") }
            _state.update { it.copy(loading = false) }
        }
    }

    fun createProject(name: String) {
        if (name.isBlank()) return
        if (!_state.value.connected) {
            message("离线时无法新建工程；已有工程仍可继续编辑并排队同步")
            return
        }
        viewModelScope.launch {
            runCatching {
                client.request(ProtocolConstants.OpIds.PROJECTS_CREATE, mapOf("name" to name.trim()))
                repository.refreshProjects(client)
            }.onFailure { message("创建失败：${it.message}") }
        }
    }

    fun openProject(projectId: String) {
        viewModelScope.launch {
            _state.update { it.copy(loading = true) }
            runCatching { withContext(Dispatchers.IO) { repository.openProject(client, projectId) } }
                .onSuccess { fromServer -> if (!fromServer) message("离线：已打开本地缓存的工程") }
                .onFailure { message("打开工程失败：${it.message}") }
            _state.update { it.copy(loading = false, selectedTab = WorkspaceUiState.TAB_OVERVIEW) }
        }
    }

    fun cachedBytes(): Long = repository.cachedBytes()

    fun closeProject() {
        repository.closeProject()
        _state.update { it.copy(selectedTab = WorkspaceUiState.TAB_OVERVIEW) }
    }

    fun selectTab(tabId: String) = _state.update { it.copy(selectedTab = tabId) }

    fun saveEntity(kind: String, existing: Map<String, Any?>?, name: String, summary: String) {
        val project = _state.value.project ?: return
        val projectId = CborMaps.getString(project, "id") ?: return
        val entity = if (existing == null) {
            Entities.create(kind, name, summary)
        } else {
            Entities.edit(kind, existing, name, summary)
        }
        val revision = CborMaps.getLong(project, "revision") ?: 1L
        repository.queuePut(projectId, kind, entity, revision)
        val count = repository.pendingCount(projectId)
        message(if (_state.value.connected) "已提交，正在同步…" else "已保存到离线队列（$count 项）")
        viewModelScope.launch {
            if (_state.value.connected) {
                runCatching { withContext(Dispatchers.IO) { repository.flush(client, projectId) } }
                    .onSuccess { report -> report.message?.let { message(it) } }
                    .onFailure { message("同步失败：${it.message}") }
            }
        }
    }

    fun installMod(uri: Uri) {
        viewModelScope.launch {
            try {
                val bytes = withContext(Dispatchers.IO) {
                    getApplication<Application>().contentResolver.openInputStream(uri)?.use { it.readBytes() }
                        ?: throw IOException("无法读取文件")
                }
                val mod = withContext(Dispatchers.IO) { modStore.install(bytes) }
                refreshMods()
                runCatching { withContext(Dispatchers.IO) { startMod(mod) } }
                    .onFailure { disableMod(mod, it.message ?: "启动失败") }
                    .onSuccess { message("已安装 ${mod.name} v${mod.version}") }
            } catch (error: Exception) {
                message("安装失败：${error.message}")
            }
        }
    }

    fun setModEnabled(mod: InstalledMod, enabled: Boolean) {
        viewModelScope.launch {
            if (enabled) {
                runCatching { withContext(Dispatchers.IO) { startMod(mod) } }
                    .onFailure {
                        disableMod(mod, it.message ?: "启动失败")
                        return@launch
                    }
            } else {
                withContext(Dispatchers.IO) { modRuntime.stop(mod.id) }
            }
            withContext(Dispatchers.IO) { modStore.setEnabled(mod, enabled) }
            refreshMods()
        }
    }

    fun uninstallMod(mod: InstalledMod) {
        viewModelScope.launch {
            withContext(Dispatchers.IO) {
                modRuntime.stop(mod.id)
                modStore.remove(mod)
            }
            refreshMods()
            message("已卸载 ${mod.name}")
        }
    }

    fun runCommand(mod: InstalledMod, command: ModCommand) {
        viewModelScope.launch {
            runCatching { withContext(Dispatchers.IO) { modRuntime.command(mod.id, command.actionName) } }
                .onSuccess { result ->
                    val text = String(result, Charsets.UTF_8).ifEmpty { "ok" }
                    message("${command.titleKey} → $text")
                }
                .onFailure { message("${command.titleKey} 失败：${it.message}") }
        }
    }

    fun pendingOps(): List<PendingOp> {
        val projectId = CborMaps.getString(_state.value.project ?: return emptyList(), "id") ?: return emptyList()
        return repository.pendingOps(projectId)
    }

    fun dismissMessage() = _state.update { it.copy(message = null) }

    override fun onCleared() {
        modRuntime.stopAll()
        client.disconnect()
        super.onCleared()
    }

    private suspend fun onConnected() = withContext(Dispatchers.IO) {
        runCatching { repository.refreshProjects(client) }
            .onFailure { message("加载工程失败：${it.message}") }
        val project = _state.value.project ?: return@withContext
        val projectId = CborMaps.getString(project, "id") ?: return@withContext
        runCatching { repository.flush(client, projectId) }
            .onSuccess { report -> report.message?.let { message(it) } }
            .onFailure { message("同步失败：${it.message}") }
        runCatching { repository.openProject(client, projectId) }
            .onFailure { message("刷新工程失败：${it.message}") }
    }

    private fun startMod(mod: InstalledMod) {
        modRuntime.start(mod, modStore.wasmBytes(mod))
    }

    private fun disableMod(mod: InstalledMod, reason: String) {
        modStore.setEnabled(mod, false)
        refreshMods()
        message("已禁用 ${mod.name}：$reason")
    }

    private fun refreshMods() {
        viewModelScope.launch {
            val mods = withContext(Dispatchers.IO) { modStore.list() }
            _state.update { it.copy(mods = mods) }
        }
    }

    private fun message(text: String) = _state.update { it.copy(message = text) }

    companion object {
        private const val KEY_SERVER_URL = "server_url"
        private const val KEY_AUTH_METHOD = "auth_method"
        private const val KEY_USERNAME = "username"
        private const val DEFAULT_SERVER_URL = "ws://10.0.2.2:4318/ws/v2"
    }
}
