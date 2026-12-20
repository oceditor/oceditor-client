package dev.oceditor.android.net

import android.content.Context
import android.content.SharedPreferences
import java.security.MessageDigest
import java.security.cert.X509Certificate
import java.text.SimpleDateFormat
import java.util.Base64
import java.util.Date
import java.util.Locale

/** 一次 TLS 校验失败时捕获到的服务器证书信息（与 Windows CertificateChallenge 语义对齐）。 */
data class CertificateChallenge(
    val host: String,
    val subject: String,
    val issuer: String,
    val notBefore: Long,
    val notAfter: Long,
    val sha256: String,
    val isExpired: Boolean,
    val isNotYetValid: Boolean,
    val hostMismatch: Boolean,
    val selfSigned: Boolean,
    val problems: List<String>
) {
    /** 过期、尚未生效或主机名不匹配的证书只能「仅本次」放行，不能写入信任列表。 */
    val canPersistTrust: Boolean get() = !isExpired && !isNotYetValid && !hostMismatch

    val validityText: String get() = "${formatTime(notBefore)} → ${formatTime(notAfter)}"
    val problemsText: String get() = problems.joinToString("；")

    companion object {
        fun fromCertificate(
            certificate: X509Certificate,
            host: String,
            hostMismatch: Boolean,
            now: Long = System.currentTimeMillis()
        ): CertificateChallenge {
            val notBefore = certificate.notBefore.time
            val notAfter = certificate.notAfter.time
            val expired = now > notAfter
            val notYetValid = now < notBefore
            val subject = certificate.subjectX500Principal.name
            val issuer = certificate.issuerX500Principal.name
            val selfSigned = subject.equals(issuer, ignoreCase = true)
            val problems = mutableListOf<String>()
            if (selfSigned) problems.add("自签名证书（颁发者不受系统信任）")
            if (expired) problems.add("证书已过期")
            if (notYetValid) problems.add("证书尚未生效")
            if (hostMismatch) problems.add("证书与主机名不匹配")
            if (problems.isEmpty()) problems.add("证书链不受系统信任")
            return CertificateChallenge(
                host = host,
                subject = subject,
                issuer = issuer,
                notBefore = notBefore,
                notAfter = notAfter,
                sha256 = sha256Fingerprint(certificate.encoded),
                isExpired = expired,
                isNotYetValid = notYetValid,
                hostMismatch = hostMismatch,
                selfSigned = selfSigned,
                problems = problems
            )
        }

        /** SHA-256 指纹：大写十六进制、冒号分隔（与 Windows 显示一致）。 */
        fun sha256Fingerprint(der: ByteArray): String =
            MessageDigest.getInstance("SHA-256").digest(der).joinToString(":") { "%02X".format(it) }

        private fun formatTime(millis: Long): String =
            SimpleDateFormat("yyyy-MM-dd HH:mm", Locale.getDefault()).format(Date(millis))
    }
}

enum class TlsDecision {
    /** 持久化信任并重连（仅 canPersistTrust 时可用）。 */
    TRUST_AND_CONTINUE,
    /** 仅本次会话放行并重连。 */
    CONTINUE_ONCE,
    /** 取消连接。 */
    CANCEL
}

data class TrustedCertificate(
    val sha256: String,
    val subject: String,
    val host: String,
    val notAfter: Long
) {
    val notAfterText: String
        get() = SimpleDateFormat("yyyy-MM-dd HH:mm", Locale.getDefault()).format(Date(notAfter))
}

/**
 * 应用级证书信任库：只在本应用内生效，不影响系统信任。
 * - 开发者模式默认开启（与 Windows 端一致）；关闭后已信任证书不生效、也不会生成确认挑战。
 * - 「仅本次」放行只存在内存，进程结束即失效。
 * - 过期/尚未生效/主机名不匹配的证书不能持久化信任。
 */
class CertificateTrustStore(private val prefs: SharedPreferences? = null) {
    private val sessionOnly = mutableSetOf<String>()
    private val persisted = LinkedHashMap<String, TrustedCertificate>()
    private var developerModeMemory: Boolean = true

    init {
        loadPersisted()
    }

    var developerMode: Boolean
        get() = prefs?.getBoolean(KEY_DEVELOPER_MODE, true) ?: developerModeMemory
        set(value) {
            developerModeMemory = value
            prefs?.edit()?.putBoolean(KEY_DEVELOPER_MODE, value)?.apply()
        }

    fun snapshot(): List<TrustedCertificate> = persisted.values.sortedByDescending { it.notAfter }

    /** 持久化信任；证书不允许持久化（过期/尚未生效/主机名不匹配）时返回 false。 */
    fun trust(challenge: CertificateChallenge): Boolean {
        if (!challenge.canPersistTrust) return false
        val entry = TrustedCertificate(
            sha256 = challenge.sha256.uppercase(Locale.US),
            subject = challenge.subject,
            host = challenge.host,
            notAfter = challenge.notAfter
        )
        persisted[entry.sha256] = entry
        savePersisted()
        return true
    }

    /** 仅本次会话放行（内存集合）。 */
    fun trustForSession(challenge: CertificateChallenge) {
        sessionOnly.add(challenge.sha256.uppercase(Locale.US))
    }

    fun remove(sha256: String) {
        if (persisted.remove(sha256.uppercase(Locale.US)) != null) savePersisted()
    }

    fun isTrusted(sha256: String, now: Long = System.currentTimeMillis()): Boolean {
        if (!developerMode) return false
        val normalized = sha256.uppercase(Locale.US)
        if (normalized in sessionOnly) return true
        val entry = persisted[normalized] ?: return false
        return entry.notAfter > now
    }

    /**
     * 判定一次握手失败是否可按信任策略放行：
     * 开发者模式关闭直接拒绝；「仅本次」放行不看有效期（与 Windows 一致）；
     * 持久化信任要求证书当前有效且主机名匹配。
     */
    fun allows(challenge: CertificateChallenge): Boolean {
        if (!developerMode) return false
        val normalized = challenge.sha256.uppercase(Locale.US)
        if (normalized in sessionOnly) return true
        if (!challenge.canPersistTrust) return false
        val entry = persisted[normalized] ?: return false
        return entry.notAfter > System.currentTimeMillis()
    }

    private fun loadPersisted() {
        val raw = prefs?.getString(KEY_TRUSTED, null) ?: return
        if (raw.isBlank()) return
        for (line in raw.split('\n')) {
            val parts = line.split('|')
            if (parts.size < 4) continue
            val sha = parts[0].trim().uppercase(Locale.US)
            if (sha.isEmpty()) continue
            val subject = decode(parts[1])
            val host = decode(parts[2])
            val notAfter = parts[3].toLongOrNull() ?: continue
            persisted[sha] = TrustedCertificate(sha, subject, host, notAfter)
        }
    }

    private fun savePersisted() {
        val editor = prefs?.edit() ?: return
        val text = persisted.values.joinToString("\n") { entry ->
            listOf(
                entry.sha256,
                encode(entry.subject),
                encode(entry.host),
                entry.notAfter.toString()
            ).joinToString("|")
        }
        editor.putString(KEY_TRUSTED, text).apply()
    }

    private fun encode(value: String): String =
        Base64.getEncoder().encodeToString(value.toByteArray(Charsets.UTF_8))

    private fun decode(value: String): String =
        runCatching { String(Base64.getDecoder().decode(value), Charsets.UTF_8) }.getOrDefault("")

    companion object {
        private const val KEY_DEVELOPER_MODE = "developer_mode"
        private const val KEY_TRUSTED = "trusted_certs"

        fun from(context: Context): CertificateTrustStore = CertificateTrustStore(
            context.applicationContext.getSharedPreferences("oceditor_tls", Context.MODE_PRIVATE)
        )
    }
}
