package dev.oceditor.android.protocol

/** CRC32C（Castagnoli，多项式 0x1EDC6F41 的反射形式 0x82F63B78）。 */
object Crc32C {
    private const val POLY = 0x82f63b78.toInt()

    private val TABLE = IntArray(256) { index ->
        var crc = index
        repeat(8) {
            crc = if (crc and 1 != 0) (crc ushr 1) xor POLY else crc ushr 1
        }
        crc
    }

    fun compute(data: ByteArray): Int {
        var crc = -1
        for (byte in data) {
            crc = (crc ushr 8) xor TABLE[(crc xor byte.toInt()) and 0xff]
        }
        return crc.inv()
    }
}
