package dev.oceditor.android.net

import android.os.Build
import dev.oceditor.android.data.ConnectionAuth
import dev.oceditor.android.data.LoginMethod
import dev.oceditor.android.data.MemorySessionTokenStore
import dev.oceditor.android.data.SessionTokenStore
import dev.oceditor.android.log.AppLog
import dev.oceditor.android.protocol.Cbor
import dev.oceditor.android.protocol.CborMaps
import dev.oceditor.android.protocol.Frame
import dev.oceditor.android.protocol.FrameCodec
import dev.oceditor.android.protocol.FrameFlags
import dev.oceditor.android.protocol.ProtocolConstants
import io.ktor.client.HttpClient
import io.ktor.client.engine.okhttp.OkHttp
import io.ktor.client.plugins.websocket.WebSockets
import io.ktor.client.plugins.websocket.webSocket
import io.ktor.client.request.header
import io.ktor.client.request.url
import io.ktor.http.HttpHeaders
import io.ktor.websocket.Frame as WsFrame
import io.ktor.websocket.WebSocketSession
import io.ktor.websocket.close
import io.ktor.websocket.readBytes
import io.ktor.websocket.send
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.TimeoutCancellationException
import kotlinx.coroutines.currentCoroutineContext
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.isActive
import kotlinx.coroutines.launch
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import kotlinx.coroutines.withContext
import kotlinx.coroutines.withTimeout
import java.io.IOException
import java.security.KeyStore
import java.security.cert.CertificateException
import java.security.cert.X509Certificate
import java.util.Base64
import java.util.UUID
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.atomic.AtomicLong
import javax.net.ssl.HostnameVerifier
import javax.net.ssl.HttpsURLConnection
import javax.net.ssl.SSLContext
import javax.net.ssl.TrustManager
import javax.net.ssl.TrustManagerFactory
import javax.net.ssl.X509TrustManager

enum class OcPhase { DISCONNECTED, CONNECTING, READY, RECONNECTING, ERROR, TLS_TRUST_REQUIRED }

/** 登录后的身份与权限标识；权限只来自服务端返回，不存在任何虚拟角色或回环特权。 */
data class OcIdentity(
    val userId: String,
    val username: String,
    val displayName: String,
    val role: String,
    val permissions: List<String>
) {
    fun hasPermission(code: String): Boolean = code in permissions
}

data class OcServerInfo(
    val version: String,
    val apiVersion: Long,
    val wsPath: String,
    val schemaHash: String,
    val compAlg: Int,
    val degraded: String?,
    val authRequired: Boolean = false,
    val identity: OcIdentity? = null
)

data class OcConnection(
    val phase: OcPhase,
    val detail: String = "",
    val server: OcServerInfo? = null,
    val identity: OcIdentity? = null,
    val tlsChallenge: CertificateChallenge? = null
)

open class OcException(message: String) : IOException(message)

class OcNotConnectedException(message: String = "尚未连接服务器") : OcException(message)

/** 登录失败（凭据错误/服务端未启用该登录方式）：不进入自动重连风暴，需用户重新点连接。 */
class OcAuthException(message: String) : OcException(message)

class OcRpcException(
    val statusCode: Int,
    val details: Any? = null,
    message: String = "协议错误 $statusCode"
) : OcException(message)

/**
 * 协议 v2 的 Ktor WebSocket 客户端：HELLO/HELLO_ACK、账号/会话登录、REQ/RES 关联、
 * 应用层心跳、指数退避重连，以及应用级 TLS 证书信任（对齐 Windows 端语义）。
 * 所有连接（含本机地址）都必须完成真实账号登录；不存在 token 握手或免鉴权分支。
 */
class OcClient(
    private val scope: CoroutineScope,
    private val clientName: String = "oceditor-android",
    private val clientVersion: String = "0.3.1",
    private val trustStore: CertificateTrustStore = CertificateTrustStore(),
    private val sessionTokens: SessionTokenStore = MemorySessionTokenStore()
) {
    private val deviceId = "android-" + UUID.randomUUID().toString().replace("-", "").take(12)
    private val deviceName = "${Build.MANUFACTURER} ${Build.MODEL}".trim().ifEmpty { "Android" }

    private val defaultTrustManager: X509TrustManager = run {
        val factory = TrustManagerFactory.getInstance(TrustManagerFactory.getDefaultAlgorithm())
        factory.init(null as KeyStore?)
        factory.trustManagers.filterIsInstance<X509TrustManager>().first()
    }
    private val defaultHostnameVerifier: HostnameVerifier = HttpsURLConnection.getDefaultHostnameVerifier()

    @Volatile
    private var chainTrustedBySystem: Boolean = true

    @Volatile
    private var pendingChallenge: CertificateChallenge? = null

    private val trustManager = object : X509TrustManager {
        override fun checkClientTrusted(chain: Array<X509Certificate>?, authType: String?) = Unit

        override fun checkServerTrusted(chain: Array<X509Certificate>?, authType: String?) {
            val certs = chain ?: throw CertificateException("服务器没有提供 TLS 证书")
            try {
                defaultTrustManager.checkServerTrusted(certs, authType)
                chainTrustedBySystem = true
                return
            } catch (error: CertificateException) {
                // 开发者模式关闭：直接拒绝，不生成挑战（已信任证书也不生效）
                if (!trustStore.developerMode) throw error
                // 交给 hostnameVerifier（它能拿到主机名与证书）统一做信任判定并生成挑战
                chainTrustedBySystem = false
            }
        }

        override fun getAcceptedIssuers(): Array<X509Certificate> = defaultTrustManager.acceptedIssuers
    }

    private val hostnameVerifier = HostnameVerifier { hostname, session ->
        val defaultNameOk = defaultHostnameVerifier.verify(hostname, session)
        if (chainTrustedBySystem && defaultNameOk) return@HostnameVerifier true
        if (!trustStore.developerMode) return@HostnameVerifier false
        val certificate = runCatching {
            session.peerCertificates.firstOrNull() as? X509Certificate
        }.getOrNull() ?: return@HostnameVerifier false
        val challenge = CertificateChallenge.fromCertificate(
            certificate = certificate,
            host = hostname,
            hostMismatch = !defaultNameOk
        )
        if (trustStore.allows(challenge)) return@HostnameVerifier true
        pendingChallenge = challenge
        false
    }

    private val engine = HttpClient(OkHttp) {
        install(WebSockets)
        engine {
            config {
                val context = SSLContext.getInstance("TLS")
                context.init(null, arrayOf<TrustManager>(trustManager), null)
                sslSocketFactory(context.socketFactory, trustManager)
                hostnameVerifier(this@OcClient.hostnameVerifier)
            }
        }
    }
    private val sendMutex = Mutex()
    private val pending = ConcurrentHashMap<Long, CompletableDeferred<Any?>>()
    private val nextReqId = AtomicLong(1)
    private val _connection = MutableStateFlow(OcConnection(OcPhase.DISCONNECTED))
    val connection: StateFlow<OcConnection> = _connection.asStateFlow()

    @Volatile
    private var session: WebSocketSession? = null

    @Volatile
    private var ready = false

    @Volatile
    private var connEpoch = 0L

    @Volatile
    private var heartbeatSec = 20

    @Volatile
    private var currentIdentity: OcIdentity? = null

    private var connectionJob: Job? = null
    private var heartbeatJob: Job? = null

    val isReady: Boolean get() = ready && session != null

    val identity: OcIdentity? get() = currentIdentity

    fun connect(url: String, auth: ConnectionAuth) {
        disconnect()
        val target = normalizeUrl(url)
        AppLog.info("net", "连接服务器 $target 用户=${auth.username.ifBlank { "(无)" }} 方式=${auth.method}")
        // 握手、登录（含 PBKDF2 派生）与帧编解码都是阻塞/CPU 密集操作，必须离开主线程
        connectionJob = scope.launch(Dispatchers.IO) { connectionLoop(target, auth) }
    }

    fun disconnect() {
        AppLog.info("net", "主动断开连接")
        connectionJob?.cancel()
        connectionJob = null
        heartbeatJob?.cancel()
        heartbeatJob = null
        val current = session
        session = null
        ready = false
        pendingChallenge = null
        currentIdentity = null
        failAll("已断开连接")
        _connection.value = OcConnection(OcPhase.DISCONNECTED)
        if (current != null) scope.launch(Dispatchers.IO) { runCatching { current.close() } }
    }

    /** 用户确认证书挑战：持久化信任（仅 canPersistTrust）或仅本次放行；返回是否已持久化。 */
    fun trustCertificate(challenge: CertificateChallenge, persist: Boolean): Boolean {
        pendingChallenge = null
        AppLog.info("net", "用户确认服务器证书 ${challenge.host} · 持久信任=$persist")
        if (persist && trustStore.trust(challenge)) return true
        trustStore.trustForSession(challenge)
        return false
    }

    fun clearTlsChallenge() {
        pendingChallenge = null
    }

    suspend fun request(opId: Int, payload: Map<String, Any?> = emptyMap()): Any? =
        request(opId.toLong(), payload)

    suspend fun request(opId: Long, payload: Map<String, Any?> = emptyMap()): Any? {
        if (!ready) throw OcNotConnectedException("尚未完成 HELLO 握手或未登录")
        return rawRequest(opId, payload)
    }

    /** 与 request 相同但不校验 ready，用于握手期间发送 auth.login / auth.whoami。 */
    suspend fun rawRequest(opId: Int, payload: Map<String, Any?> = emptyMap()): Any? =
        rawRequest(opId.toLong(), payload)

    suspend fun rawRequest(opId: Long, payload: Map<String, Any?> = emptyMap()): Any? {
        val ws = session ?: throw OcNotConnectedException()
        val reqId = nextReqId.getAndIncrement()
        val opName = ProtocolConstants.OP_NAMES[opId] ?: opId.toString()
        val deferred = CompletableDeferred<Any?>()
        pending[reqId] = deferred
        AppLog.debug("rpc", "请求 $opName #$reqId")
        try {
            sendFrame(
                ws,
                Frame(
                    type = ProtocolConstants.FrameTypes.REQ,
                    connEpoch = connEpoch,
                    opId = opId,
                    reqId = reqId,
                    payload = Cbor.encode(payload),
                    flags = FrameFlags(idempotent = opId in ProtocolConstants.IDEMPOTENT_OPS)
                )
            )
            val result = withTimeout(30_000L) { deferred.await() }
            AppLog.debug("rpc", "请求完成 $opName #$reqId")
            return result
        } catch (error: TimeoutCancellationException) {
            AppLog.warn("rpc", "请求超时 $opName #$reqId（30s）")
            throw OcException("请求超时：$opName")
        } catch (error: OcRpcException) {
            AppLog.warn("rpc", "请求失败 $opName #$reqId：${error.message}")
            throw error
        } catch (error: OcException) {
            AppLog.warn("rpc", "请求失败 $opName #$reqId：${error.message}")
            throw error
        } finally {
            pending.remove(reqId)
        }
    }

    /* ----------------------------- 连接状态机 ----------------------------- */

    private suspend fun connectionLoop(url: String, auth: ConnectionAuth) {
        var attempt = 0
        while (currentCoroutineContext().isActive) {
            var stop = false
            try {
                _connection.value = OcConnection(OcPhase.CONNECTING, "正在连接 $url")
                openSession(url, auth)
                attempt = 0
            } catch (error: CancellationException) {
                throw error
            } catch (error: OcAuthException) {
                // 登录失败不进入自动重连风暴，等待用户修正凭据后重新点连接
                AppLog.warn("auth", "登录失败 用户=${auth.username}：${error.message}")
                ready = false
                _connection.value = OcConnection(OcPhase.ERROR, error.message ?: "登录失败")
                stop = true
            } catch (error: Exception) {
                val challenge = pendingChallenge
                if (challenge != null) {
                    AppLog.warn("net", "服务器证书不受信任，等待用户确认 ${challenge.host}")
                    _connection.value = OcConnection(
                        OcPhase.TLS_TRUST_REQUIRED,
                        "服务器证书不受信任，需要确认",
                        tlsChallenge = challenge
                    )
                    stop = true
                } else {
                    AppLog.warn("net", "连接失败 $url：${error.message}")
                    _connection.value = OcConnection(OcPhase.ERROR, error.message ?: "连接失败")
                }
            } finally {
                ready = false
                session = null
                heartbeatJob?.cancel()
                heartbeatJob = null
                failAll("连接已断开")
            }
            if (stop || !currentCoroutineContext().isActive) break
            attempt++
            val wait = minOf(30_000L, 1_000L shl minOf(attempt, 5))
            AppLog.info("net", "将在 ${wait / 1000}s 后重连 $url（第 $attempt 次）")
            _connection.value = OcConnection(OcPhase.RECONNECTING, "${wait / 1000}s 后重连")
            delay(wait)
        }
    }

    private suspend fun openSession(url: String, auth: ConnectionAuth) {
        pendingChallenge = null
        engine.webSocket({
            url(url)
            header(HttpHeaders.SecWebSocketProtocol, ProtocolConstants.WS_SUBPROTOCOL_V2)
        }) {
            val ws: WebSocketSession = this
            session = ws
            val ack = CompletableDeferred<Map<String, Any?>>()
            val reader = scope.launch(Dispatchers.IO) { readLoop(ws, ack) }
            try {
                sendFrame(
                    ws,
                    Frame(
                        type = ProtocolConstants.FrameTypes.HELLO,
                        payload = Cbor.encode(helloPayload())
                    )
                )
                val ackPayload = withTimeout(ProtocolConstants.HANDSHAKE_TIMEOUT_MS.toLong()) { ack.await() }
                AppLog.info("net", "握手完成 $url")
                performLogin(ackPayload, auth)
                ready = true
                startHeartbeat(ws)
                reader.join()
            } finally {
                ready = false
                heartbeatJob?.cancel()
                heartbeatJob = null
                reader.cancel()
                runCatching { ws.close() }
            }
        }
    }

    /* ----------------------------- 登录流程 ----------------------------- */

    private suspend fun performLogin(ackPayload: Map<String, Any?>, auth: ConnectionAuth) {
        val authMap = CborMaps.getMap(ackPayload, "auth")
        val authRequired = authMap?.let { CborMaps.getBool(it, "required") } ?: false
        val methods = authMap?.let { CborMaps.getStrings(it, "methods") } ?: emptyList()

        var loginResult: Map<String, Any?>? = null
        // 1) 已保存会话令牌优先续期
        val savedToken = sessionTokens.load()
        if (!savedToken.isNullOrBlank()) {
            loginResult = try {
                CborMaps.asMap(rawRequest(ProtocolConstants.OpIds.AUTH_LOGIN, mapOf(
                    "authMethod" to "session",
                    "sessionToken" to savedToken
                ) + devicePayload()))
            } catch (error: OcRpcException) {
                // 令牌失效/被吊销：清掉本地令牌，继续用内存中的凭据重新登录
                sessionTokens.save(null)
                null
            }
        }

        // 2) 服务端要求登录时按选择的方式登录（新服务端始终 required=true，不区分回环/远程）
        if (loginResult == null && authRequired) {
            val methodName = if (auth.method == LoginMethod.PASSWORD) "password" else "apikey"
            if (methods.isNotEmpty() && methodName !in methods) {
                throw OcAuthException(
                    "服务端未启用「${if (auth.method == LoginMethod.PASSWORD) "账号密码" else "API 密钥"}」登录方式"
                )
            }
            if (auth.username.isBlank()) throw OcAuthException("请填写用户名")
            if (auth.secret.isEmpty()) {
                throw OcAuthException(if (auth.method == LoginMethod.PASSWORD) "请填写密码" else "请填写 API 密钥")
            }
            loginResult = when (auth.method) {
                LoginMethod.PASSWORD -> passwordLogin(auth, authMap)
                LoginMethod.API_KEY -> {
                    try {
                        CborMaps.asMap(rawRequest(ProtocolConstants.OpIds.AUTH_LOGIN, mapOf(
                            "authMethod" to "apikey",
                            "authUser" to auth.username,
                            "authKey" to auth.secret
                        ) + devicePayload())) ?: throw OcAuthException("登录响应无效")
                    } catch (error: OcRpcException) {
                        throw OcAuthException(friendlyAuthError(error))
                    }
                }
            }
        }

        // 3) auth.whoami 补齐身份（旧服务端 required=false 也调用，但不会获得任何权限）
        val who = runCatching {
            CborMaps.asMap(rawRequest(ProtocolConstants.OpIds.AUTH_WHOAMI))
        }.getOrNull()
        if (loginResult == null && authRequired && who == null) {
            throw OcAuthException("登录未完成")
        }
        val token = loginResult?.let { CborMaps.getString(it, "sessionToken") }
        if (!token.isNullOrBlank()) sessionTokens.save(token)
        val identity = parseIdentity(who, loginResult)
        currentIdentity = identity
        AppLog.info("auth", "登录成功 用户=${identity?.username ?: auth.username} 角色=${identity?.role.orEmpty()} 权限=${identity?.permissions?.size ?: 0}")
        _connection.value = OcConnection(
            phase = OcPhase.READY,
            detail = "已连接",
            server = parseServerInfo(ackPayload, authRequired, identity),
            identity = identity
        )
    }

    private suspend fun passwordLogin(
        auth: ConnectionAuth,
        authMap: Map<String, Any?>?
    ): Map<String, Any?> {
        val step = try {
            CborMaps.asMap(rawRequest(ProtocolConstants.OpIds.AUTH_LOGIN, mapOf(
                "authMethod" to "password",
                "authUser" to auth.username
            )))
        } catch (error: OcRpcException) {
            throw OcAuthException(friendlyAuthError(error))
        } ?: throw OcAuthException("服务端没有返回密码登录挑战")
        val saltText = CborMaps.getString(step, "userSalt") ?: throw OcAuthException("服务端没有返回用户盐")
        val iterations = (CborMaps.getLong(step, "passwordIterations")
            ?: AuthProof.DEFAULT_PASSWORD_ITERATIONS.toLong()).toInt()
        val connectionSaltText = authMap?.let { CborMaps.getString(it, "salt") }
            ?: throw OcException("服务端没有下发连接盐")
        val connectionIterations = (authMap?.let { CborMaps.getLong(it, "iterations") }
            ?: AuthProof.DEFAULT_CONNECTION_ITERATIONS.toLong()).toInt()
        val proof = withContext(Dispatchers.Default) {
            AuthProof.deriveProof(
                password = auth.secret,
                userSalt = Base64.getDecoder().decode(saltText),
                userIterations = iterations,
                connectionSalt = Base64.getDecoder().decode(connectionSaltText),
                connectionIterations = connectionIterations
            )
        }
        return try {
            CborMaps.asMap(rawRequest(ProtocolConstants.OpIds.AUTH_LOGIN, mapOf(
                "authMethod" to "password",
                "authUser" to auth.username,
                "authProof" to proof
            ) + devicePayload())) ?: throw OcAuthException("登录响应无效")
        } catch (error: OcRpcException) {
            throw OcAuthException(friendlyAuthError(error))
        }
    }

    private fun friendlyAuthError(error: OcRpcException): String {
        val text = error.message
        return when (error.statusCode) {
            ProtocolConstants.ErrorIds.UNAUTHORIZED -> "账号或凭据不正确，或服务端未启用该登录方式：$text"
            ProtocolConstants.ErrorIds.FORBIDDEN -> "账号没有登录权限：$text"
            else -> "登录失败：$text"
        }
    }

    private fun parseIdentity(
        who: Map<String, Any?>?,
        login: Map<String, Any?>?
    ): OcIdentity? {
        if (who == null && login == null) return null
        fun loginValue(field: String): String? =
            login?.let { CborMaps.getString(it, field) }?.takeIf { it.isNotEmpty() }
        fun whoValue(field: String): String? =
            who?.let { CborMaps.getString(it, field) }?.takeIf { it.isNotEmpty() }
        // userId / username / displayName 以登录响应为准，whoami 补齐
        val username = loginValue("username") ?: whoValue("username") ?: return null
        val userId = loginValue("userId") ?: whoValue("userId") ?: ""
        val displayName = loginValue("displayName") ?: whoValue("displayName") ?: username
        val role = whoValue("role") ?: loginValue("role") ?: ""
        val whoPermissions = who?.let { CborMaps.getStrings(it, "permissions") } ?: emptyList()
        val loginPermissions = login?.let { CborMaps.getStrings(it, "permissions") } ?: emptyList()
        val permissions = if (whoPermissions.isNotEmpty()) whoPermissions else loginPermissions
        return OcIdentity(userId, username, displayName, role, permissions)
    }

    private fun devicePayload(): Map<String, Any?> = mapOf(
        "deviceId" to deviceId,
        "deviceName" to deviceName,
        "platform" to "android",
        "clientName" to clientName,
        "clientVersion" to clientVersion
    )

    /* ----------------------------- 帧循环 ----------------------------- */

    private suspend fun readLoop(ws: WebSocketSession, ack: CompletableDeferred<Map<String, Any?>>) {
        try {
            for (frame in ws.incoming) {
                when (frame) {
                    is WsFrame.Binary -> {
                        val decoded = FrameCodec.inflateFrame(FrameCodec.decode(frame.readBytes()))
                        handleFrame(ws, decoded, ack)
                    }
                    is WsFrame.Close -> break
                    else -> Unit
                }
            }
        } catch (error: CancellationException) {
            throw error
        } catch (error: Exception) {
            AppLog.warn("net", "读循环异常：${error.message}")
            if (!ack.isCompleted) ack.completeExceptionally(error)
            else _connection.value = OcConnection(OcPhase.ERROR, error.message ?: "读循环异常")
        } finally {
            if (!ack.isCompleted) ack.completeExceptionally(OcException("握手未完成连接已关闭"))
            ready = false
        }
    }

    private suspend fun handleFrame(
        ws: WebSocketSession,
        frame: Frame,
        ack: CompletableDeferred<Map<String, Any?>>
    ) {
        when (frame.type) {
            ProtocolConstants.FrameTypes.HELLO_ACK -> {
                val payload = CborMaps.asMap(CborMaps.stringKeys(Cbor.decode(frame.payload)))
                connEpoch = frame.connEpoch
                heartbeatSec = payload?.let { CborMaps.getLong(it, "heartbeatSec") }?.toInt() ?: 20
                if (!ack.isCompleted) ack.complete(payload ?: emptyMap())
            }
            ProtocolConstants.FrameTypes.PING -> {
                runCatching {
                    sendFrame(
                        ws,
                        Frame(
                            type = ProtocolConstants.FrameTypes.PONG,
                            connEpoch = connEpoch,
                            corrId = frame.corrId,
                            payload = frame.payload
                        )
                    )
                }
            }
            ProtocolConstants.FrameTypes.RES -> completeRequest(frame)
            ProtocolConstants.FrameTypes.BYE -> {
                val reason = runCatching {
                    CborMaps.getString(
                        CborMaps.asMap(CborMaps.stringKeys(Cbor.decode(frame.payload))) ?: emptyMap(),
                        "message"
                    )
                }.getOrNull()
                AppLog.info("net", "服务器关闭连接：${reason ?: "(无原因)"}")
                if (!ack.isCompleted) ack.completeExceptionally(OcException(reason ?: "服务器关闭连接"))
                _connection.value = OcConnection(OcPhase.ERROR, reason ?: "服务器关闭连接")
            }
            else -> Unit
        }
    }

    private fun completeRequest(frame: Frame) {
        val deferred = pending.remove(frame.reqId) ?: return
        val status = frame.statusCode
        if (status == null) {
            val payload = runCatching { CborMaps.stringKeys(Cbor.decode(frame.payload)) }
                .getOrElse { deferred.completeExceptionally(it); return }
            deferred.complete(payload)
            return
        }
        val body = runCatching { CborMaps.asMap(CborMaps.stringKeys(Cbor.decode(frame.payload))) }
            .getOrNull()
        val message = body?.let { CborMaps.getString(it, "message") }
            ?: ProtocolConstants.ERROR_MESSAGES[status]
            ?: "协议错误 $status"
        deferred.completeExceptionally(OcRpcException(status, body?.get("details"), message))
    }

    private fun startHeartbeat(ws: WebSocketSession) {
        heartbeatJob = scope.launch(Dispatchers.IO) {
            while (isActive) {
                delay(heartbeatSec.coerceAtLeast(5).toLong() * 1000L)
                try {
                    sendFrame(
                        ws,
                        Frame(
                            type = ProtocolConstants.FrameTypes.PING,
                            connEpoch = connEpoch,
                            payload = Cbor.encode(mapOf("t" to System.currentTimeMillis()))
                        )
                    )
                } catch (error: CancellationException) {
                    throw error
                } catch (error: Exception) {
                    AppLog.warn("net", "心跳发送失败：${error.message}")
                }
            }
        }
    }

    private suspend fun sendFrame(ws: WebSocketSession, frame: Frame) {
        val bytes = FrameCodec.encode(frame)
        sendMutex.withLock { ws.send(WsFrame.Binary(true, bytes)) }
    }

    private fun failAll(reason: String) {
        ready = false
        val error = OcNotConnectedException(reason)
        if (pending.isNotEmpty()) AppLog.debug("net", "中止 ${pending.size} 个待响应请求：$reason")
        for ((reqId, deferred) in pending) {
            pending.remove(reqId)
            deferred.completeExceptionally(error)
        }
    }

    private fun helloPayload(): Map<String, Any?> = mapOf(
        "versions" to listOf(ProtocolConstants.MAJOR),
        "encodings" to listOf(ProtocolConstants.Encodings.CBOR, ProtocolConstants.Encodings.RAW),
        "compAlgs" to listOf(ProtocolConstants.CompressionAlgorithms.DEFLATE),
        "compLevel" to 6,
        "maxFrame" to ProtocolConstants.MAX_FRAME_BYTES,
        "maxInflate" to ProtocolConstants.MAX_INFLATE_BYTES,
        "schemaHash" to "3",
        "capBits" to 0,
        "platform" to "android",
        "heartbeatSec" to 20,
        "clientName" to clientName,
        "clientVersion" to clientVersion,
        "authModes" to listOf("pbkdf2-sha256")
    )

    private fun parseServerInfo(
        payload: Map<String, Any?>?,
        authRequired: Boolean = false,
        identity: OcIdentity? = null
    ): OcServerInfo? {
        if (payload == null) return null
        val server = CborMaps.getMap(payload, "server")
        return OcServerInfo(
            version = server?.let { CborMaps.getString(it, "version") } ?: "",
            apiVersion = server?.let { CborMaps.getLong(it, "apiVersion") } ?: 0,
            wsPath = server?.let { CborMaps.getString(it, "wsPath") } ?: ProtocolConstants.WS_PATH_V2,
            schemaHash = CborMaps.getString(payload, "schemaHash") ?: "",
            compAlg = (CborMaps.getLong(payload, "compAlg") ?: 0).toInt(),
            degraded = CborMaps.getString(payload, "degraded"),
            authRequired = authRequired,
            identity = identity
        )
    }

    private fun normalizeUrl(url: String): String {
        val trimmed = url.trim()
        if (trimmed.isEmpty()) throw OcException("服务器地址为空")
        val withScheme = when {
            trimmed.startsWith("ws://") -> trimmed
            trimmed.startsWith("wss://") -> trimmed
            trimmed.startsWith("https://") -> "wss://" + trimmed.removePrefix("https://")
            trimmed.startsWith("http://") -> "ws://" + trimmed.removePrefix("http://")
            else -> "ws://$trimmed"
        }
        return if (withScheme.contains("/ws/")) withScheme
        else withScheme.trimEnd('/') + ProtocolConstants.WS_PATH_V2
    }
}
