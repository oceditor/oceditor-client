package dev.oceditor.android.net

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test
import java.math.BigInteger
import java.security.PublicKey
import java.security.cert.X509Certificate
import java.util.Date
import javax.security.auth.x500.X500Principal

class CertificateTrustTest {
    private fun challenge(
        sha: String = "AA:BB",
        notBefore: Long = System.currentTimeMillis() - 60_000,
        notAfter: Long = System.currentTimeMillis() + 60_000,
        expired: Boolean = false,
        hostMismatch: Boolean = false
    ) = CertificateChallenge(
        host = "example.local",
        subject = "CN=example.local",
        issuer = "CN=example.local",
        notBefore = notBefore,
        notAfter = notAfter,
        sha256 = sha,
        isExpired = expired,
        isNotYetValid = false,
        hostMismatch = hostMismatch,
        selfSigned = true,
        problems = listOf("自签名证书（颁发者不受系统信任）")
    )

    @Test
    fun `sha256 fingerprint uses uppercase colon separated hex`() {
        val fingerprint = CertificateChallenge.sha256Fingerprint("abc".toByteArray())
        assertEquals(
            "BA:78:16:BF:8F:01:CF:EA:41:41:40:DE:5D:AE:22:23:B0:03:61:A3:96:17:7A:9C:B4:10:FF:61:F2:00:15:AD",
            fingerprint
        )
    }

    @Test
    fun `challenge from certificate reports validity self-signed and host mismatch`() {
        val now = System.currentTimeMillis()
        val valid = FakeCertificate(
            der = "cert-1".toByteArray(),
            notBefore = Date(now - 60_000),
            notAfter = Date(now + 60_000),
            subject = "CN=example.local",
            issuer = "CN=example.local"
        )
        val challenge = CertificateChallenge.fromCertificate(valid, "example.local", hostMismatch = false, now = now)
        assertFalse(challenge.isExpired)
        assertTrue(challenge.selfSigned)
        assertTrue(challenge.canPersistTrust)
        assertEquals("CN=example.local", challenge.subject)
        assertEquals(CertificateChallenge.sha256Fingerprint("cert-1".toByteArray()), challenge.sha256)

        val mismatched = CertificateChallenge.fromCertificate(valid, "other.local", hostMismatch = true, now = now)
        assertFalse(mismatched.canPersistTrust)
        assertTrue(mismatched.problemsText.contains("主机名"))

        val expired = CertificateChallenge.fromCertificate(
            valid,
            "example.local",
            hostMismatch = false,
            now = now + 120_000
        )
        assertTrue(expired.isExpired)
        assertFalse(expired.canPersistTrust)
    }

    @Test
    fun `persisted trust works and removal revokes it`() {
        val store = CertificateTrustStore()
        val entry = challenge()
        assertTrue(store.trust(entry))
        assertEquals(1, store.snapshot().size)
        assertTrue(store.isTrusted(entry.sha256))
        assertTrue(store.allows(entry))
        store.remove(entry.sha256)
        assertEquals(0, store.snapshot().size)
        assertFalse(store.isTrusted(entry.sha256))
        assertFalse(store.allows(entry))
    }

    @Test
    fun `expired or host mismatch certificate can only be trusted for this session`() {
        val store = CertificateTrustStore()
        val expired = challenge(sha = "CC:DD", expired = true)
        assertFalse(store.trust(expired))
        assertFalse(store.allows(expired))
        store.trustForSession(expired)
        assertTrue(store.allows(expired))
        assertEquals(0, store.snapshot().size)

        val mismatch = challenge(sha = "EE:FF", hostMismatch = true)
        assertFalse(store.trust(mismatch))
        assertFalse(store.allows(mismatch))
        store.trustForSession(mismatch)
        assertTrue(store.allows(mismatch))
    }

    @Test
    fun `developer mode off disables all trust and allows`() {
        val store = CertificateTrustStore()
        val entry = challenge()
        assertTrue(store.trust(entry))
        assertTrue(store.isTrusted(entry.sha256))
        store.developerMode = false
        assertFalse(store.isTrusted(entry.sha256))
        assertFalse(store.allows(entry))
        val sessionOnce = challenge(sha = "11:22")
        store.trustForSession(sessionOnce)
        assertFalse(store.allows(sessionOnce))
    }

    private class FakeCertificate(
        private val der: ByteArray,
        private val notBefore: Date,
        private val notAfter: Date,
        private val subject: String,
        private val issuer: String
    ) : X509Certificate() {
        override fun getEncoded(): ByteArray = der
        override fun getNotBefore(): Date = notBefore
        override fun getNotAfter(): Date = notAfter
        override fun getSubjectX500Principal(): X500Principal = X500Principal(subject)
        override fun getIssuerX500Principal(): X500Principal = X500Principal(issuer)
        override fun checkValidity() = Unit
        override fun checkValidity(date: Date?) = Unit
        override fun getVersion(): Int = 3
        override fun getSerialNumber(): BigInteger = BigInteger.ONE
        override fun getIssuerDN() = getIssuerX500Principal()
        override fun getSubjectDN() = getSubjectX500Principal()
        override fun getTBSCertificate(): ByteArray = ByteArray(0)
        override fun getSignature(): ByteArray = ByteArray(0)
        override fun getSigAlgName(): String = "SHA256withRSA"
        override fun getSigAlgOID(): String = "1.2.840.113549.1.1.11"
        override fun getSigAlgParams(): ByteArray? = null
        override fun getIssuerUniqueID(): BooleanArray? = null
        override fun getSubjectUniqueID(): BooleanArray? = null
        override fun getKeyUsage(): BooleanArray? = null
        override fun hasUnsupportedCriticalExtension(): Boolean = false
        override fun getExtensionValue(oid: String?): ByteArray? = null
        override fun getCriticalExtensionOIDs(): MutableSet<String>? = emptySet<String>().toMutableSet()
        override fun getNonCriticalExtensionOIDs(): MutableSet<String>? = emptySet<String>().toMutableSet()
        override fun getBasicConstraints(): Int = -1
        override fun verify(key: PublicKey?) = Unit
        override fun verify(key: PublicKey?, sigProvider: String?) = Unit
        override fun getPublicKey(): PublicKey? = null
        override fun toString(): String = "FakeCertificate($subject)"
    }
}
