package dev.oceditor.android.net

import javax.crypto.SecretKeyFactory
import javax.crypto.spec.PBEKeySpec

/**
 * 登录证明派生，与服务端 Accounts.DerivePassword / 客户端 PBKDF2 流程一致：
 * - digest = PBKDF2-HMAC-SHA256(密码 UTF-8, 用户盐, 210000, 32 字节)
 * - proof  = PBKDF2-HMAC-SHA256(digest 小写 hex 的 UTF-8, 连接盐, iterations, 32 字节)
 * 密码与 digest 都不直接上线路。输出统一为小写十六进制。
 */
object AuthProof {
    const val DEFAULT_PASSWORD_ITERATIONS = 210_000
    const val DEFAULT_CONNECTION_ITERATIONS = 120_000
    const val KEY_LENGTH_BYTES = 32

    fun pbkdf2(
        password: String,
        salt: ByteArray,
        iterations: Int,
        keyLengthBytes: Int = KEY_LENGTH_BYTES
    ): ByteArray {
        val spec = PBEKeySpec(password.toCharArray(), salt, iterations, keyLengthBytes * 8)
        try {
            return SecretKeyFactory.getInstance("PBKDF2WithHmacSHA256").generateSecret(spec).encoded
        } finally {
            spec.clearPassword()
        }
    }

    fun pbkdf2Hex(
        password: String,
        salt: ByteArray,
        iterations: Int,
        keyLengthBytes: Int = KEY_LENGTH_BYTES
    ): String = toHex(pbkdf2(password, salt, iterations, keyLengthBytes))

    fun toHex(bytes: ByteArray): String {
        val builder = StringBuilder(bytes.size * 2)
        for (byte in bytes) {
            val value = byte.toInt() and 0xFF
            builder.append(HEX[value ushr 4]).append(HEX[value and 0x0F])
        }
        return builder.toString()
    }

    /** 两步派生：返回提交给服务端的连接证明（小写 hex）。 */
    fun deriveProof(
        password: String,
        userSalt: ByteArray,
        userIterations: Int,
        connectionSalt: ByteArray,
        connectionIterations: Int
    ): String {
        val digest = pbkdf2Hex(password, userSalt, userIterations)
        return pbkdf2Hex(digest, connectionSalt, connectionIterations)
    }

    private const val HEX = "0123456789abcdef"
}
