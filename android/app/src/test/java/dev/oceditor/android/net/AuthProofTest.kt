package dev.oceditor.android.net

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotEquals
import org.junit.Test

class AuthProofTest {
    @Test
    fun `pbkdf2 hex matches known vector`() {
        // RFC 7914 / 常见 PBKDF2-HMAC-SHA256 测试向量：password + salt, 1 iteration
        val hex = AuthProof.pbkdf2Hex("password", "salt".toByteArray(), 1)
        assertEquals("120fb6cffcf8b32c43e7225256c4f837a86548c92ccc35480805987cb70be17b", hex)
        assertEquals(64, hex.length)
        assertEquals(hex.lowercase(), hex)
    }

    @Test
    fun `toHex encodes bytes as lowercase`() {
        assertEquals("000fff10", AuthProof.toHex(byteArrayOf(0x00, 0x0F, 0xFF.toByte(), 0x10)))
    }

    @Test
    fun `deriveProof is two-step pbkdf2 and changes with salt`() {
        val userSalt = byteArrayOf(1, 2, 3, 4)
        val connectionSalt = byteArrayOf(9, 8, 7, 6)
        val digest = AuthProof.pbkdf2Hex("s3cret-pass", userSalt, 100)
        val expected = AuthProof.pbkdf2Hex(digest, connectionSalt, 50)
        val proof = AuthProof.deriveProof("s3cret-pass", userSalt, 100, connectionSalt, 50)
        assertEquals(expected, proof)
        assertEquals(64, proof.length)
        // 直接拿密码当输入会得到不同结果（证明不是单步派生）
        val singleStep = AuthProof.pbkdf2Hex("s3cret-pass", connectionSalt, 50)
        assertNotEquals(singleStep, proof)
        // 连接盐不同，证明也不同
        val other = AuthProof.deriveProof("s3cret-pass", userSalt, 100, byteArrayOf(1, 1, 1, 1), 50)
        assertNotEquals(proof, other)
    }
}
