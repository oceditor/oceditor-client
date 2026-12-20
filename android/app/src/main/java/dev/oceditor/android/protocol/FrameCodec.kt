package dev.oceditor.android.protocol

import java.io.ByteArrayOutputStream
import java.util.zip.Deflater
import java.util.zip.Inflater

class FrameException(message: String, val statusCode: Int = ProtocolConstants.ErrorIds.INVALID_FRAME) :
    Exception(message)

class UnsupportedCompressionException(val algorithm: Int) :
    Exception("未实现的压缩算法：$algorithm")

data class FrameFlags(
    val more: Boolean = false,
    val compressed: Boolean = false,
    val hasExt: Boolean = false,
    val hasCrc32c: Boolean = false,
    val hasStatus: Boolean = false,
    val ackReq: Boolean = false,
    val encoding: Int = ProtocolConstants.Encodings.CBOR,
    val compression: Int = ProtocolConstants.CompressionAlgorithms.NONE,
    val idempotent: Boolean = false
)

data class Frame(
    val type: Int,
    val connEpoch: Long = 0,
    val opId: Long = 0,
    val reqId: Long = 0,
    val corrId: Long = 0,
    val streamId: Long? = null,
    val seq: Long? = null,
    val statusCode: Int? = null,
    val uncompressedLen: Int? = null,
    val extLen: Int? = null,
    val flags: FrameFlags = FrameFlags(),
    val payload: ByteArray = ByteArray(0),
    val ext: ByteArray = ByteArray(0)
)

/** 协议 v2 帧编解码：12 字节固定头 + 条件 varint 段 + payload/ext + 可选 CRC32C。 */
object FrameCodec {
    private const val HEADER_BYTES = 12

    fun encode(frame: Frame): ByteArray {
        val flags = frame.flags
        if (frame.type !in FRAME_TYPES) throw FrameException("未知帧类型：${frame.type}")
        if (flags.compressed && (flags.compression == ProtocolConstants.CompressionAlgorithms.NONE ||
                frame.uncompressedLen == null)
        ) {
            throw FrameException("压缩帧必须携带压缩算法与解压后长度")
        }
        if (!flags.compressed && frame.uncompressedLen != null) {
            throw FrameException("非压缩帧不得携带解压后长度")
        }

        val payload = frame.payload
        val ext = frame.ext
        val extLen = if (ext.isNotEmpty()) ext.size else (frame.extLen ?: 0)
        val isStream = frame.type == ProtocolConstants.FrameTypes.STREAM
        val payloadLimit = if (isStream) ProtocolConstants.CHUNK_SIZE else ProtocolConstants.PAYLOAD_MAX_BYTES
        if (payload.size > payloadLimit) {
            throw FrameException("载荷超过上限：${payload.size} > $payloadLimit", ProtocolConstants.ErrorIds.PAYLOAD_TOO_LARGE)
        }
        if (extLen > ProtocolConstants.MAX_EXT_BYTES) {
            throw FrameException("扩展段超过上限", ProtocolConstants.ErrorIds.PAYLOAD_TOO_LARGE)
        }
        if (!flags.compressed && extLen > 0 && ext.size != extLen) {
            throw FrameException("extLen 与实际扩展段长度不一致")
        }
        if (isStream && (frame.streamId == null || frame.seq == null)) {
            throw FrameException("STREAM 帧必须携带 streamId 与 seq")
        }
        if (flags.hasStatus && frame.statusCode == null) {
            throw FrameException("HAS_STATUS 置位但缺少状态码")
        }

        var flagsA = 0
        if (flags.more) flagsA = flagsA or ProtocolConstants.FlagsA.MORE
        if (flags.compressed) flagsA = flagsA or ProtocolConstants.FlagsA.COMPRESSED
        if (flags.hasExt) flagsA = flagsA or ProtocolConstants.FlagsA.HAS_EXT
        if (flags.hasCrc32c) flagsA = flagsA or ProtocolConstants.FlagsA.HAS_CRC32_C
        if (flags.hasStatus) flagsA = flagsA or ProtocolConstants.FlagsA.HAS_STATUS
        if (flags.ackReq) flagsA = flagsA or ProtocolConstants.FlagsA.ACK_REQ

        val flagsB = (flags.encoding and 0b11) or
            ((flags.compression and 0b11) shl 2) or
            (if (flags.idempotent) 0b10000 else 0)

        val varints = ArrayList<Long>(8)
        varints.add(frame.opId)
        varints.add(frame.reqId)
        varints.add(frame.corrId)
        if (isStream) {
            varints.add(requireNotNull(frame.streamId))
            varints.add(requireNotNull(frame.seq))
        }
        if (flags.hasStatus) varints.add((frame.statusCode ?: 0).toLong())
        varints.add(payload.size.toLong())
        if (flags.hasExt) varints.add(extLen.toLong())
        if (flags.compressed) varints.add((frame.uncompressedLen ?: 0).toLong())

        val header = ByteArray(HEADER_BYTES)
        header[0] = ProtocolConstants.MAGIC_0.toByte()
        header[1] = ProtocolConstants.MAGIC_1.toByte()
        header[2] = ProtocolConstants.MAJOR.toByte()
        header[3] = frame.type.toByte()
        header[4] = flagsA.toByte()
        header[5] = flagsB.toByte()
        header[6] = 0
        header[7] = 0
        val epoch = (frame.connEpoch and 0xffffffffL).toInt()
        header[8] = (epoch and 0xff).toByte()
        header[9] = ((epoch ushr 8) and 0xff).toByte()
        header[10] = ((epoch ushr 16) and 0xff).toByte()
        header[11] = ((epoch ushr 24) and 0xff).toByte()

        val out = ByteArrayOutputStream()
        out.write(header)
        for (value in varints) writeUleb128(out, value)
        out.write(payload)
        out.write(ext)
        if (flags.hasCrc32c) {
            val body = ByteArray(payload.size + ext.size)
            System.arraycopy(payload, 0, body, 0, payload.size)
            System.arraycopy(ext, 0, body, payload.size, ext.size)
            writeU32Le(out, Crc32C.compute(body))
        }
        return out.toByteArray()
    }

    fun decode(data: ByteArray): Frame {
        if (data.size < HEADER_BYTES) throw FrameException("帧长度不足 12 字节")
        if ((data[0].toInt() and 0xff) != ProtocolConstants.MAGIC_0 ||
            (data[1].toInt() and 0xff) != ProtocolConstants.MAGIC_1
        ) {
            throw FrameException("magic 不匹配")
        }
        if ((data[2].toInt() and 0xff) != ProtocolConstants.MAJOR) {
            throw FrameException("不支持的协议版本：${data[2].toInt() and 0xff}")
        }
        val type = data[3].toInt() and 0xff
        if (type !in FRAME_TYPES) throw FrameException("未知帧类型：$type")
        val flagsA = data[4].toInt() and 0xff
        val flagsB = data[5].toInt() and 0xff
        if (flagsA and 0b11000000 != 0) throw FrameException("flagsA 保留位非 0")
        if (flagsB and 0b11100000 != 0) throw FrameException("flagsB 保留位非 0")
        if (data[6].toInt() != 0 || data[7].toInt() != 0) throw FrameException("保留字节非 0")

        val encoding = flagsB and 0b11
        val compression = (flagsB ushr 2) and 0b11
        val connEpoch = ((data[8].toLong() and 0xff)) or
            ((data[9].toLong() and 0xff) shl 8) or
            ((data[10].toLong() and 0xff) shl 16) or
            ((data[11].toLong() and 0xff) shl 24)

        val hasMore = flagsA and ProtocolConstants.FlagsA.MORE != 0
        val compressed = flagsA and ProtocolConstants.FlagsA.COMPRESSED != 0
        val hasExt = flagsA and ProtocolConstants.FlagsA.HAS_EXT != 0
        val hasCrc32c = flagsA and ProtocolConstants.FlagsA.HAS_CRC32_C != 0
        val hasStatus = flagsA and ProtocolConstants.FlagsA.HAS_STATUS != 0
        val ackReq = flagsA and ProtocolConstants.FlagsA.ACK_REQ != 0
        val idempotent = flagsB and 0b10000 != 0

        val cursor = Cursor(data, HEADER_BYTES)
        val opId = cursor.readUleb128()
        val reqId = cursor.readUleb128()
        val corrId = cursor.readUleb128()
        val isStream = type == ProtocolConstants.FrameTypes.STREAM
        val streamId = if (isStream) cursor.readUleb128() else null
        val seq = if (isStream) cursor.readUleb128() else null
        val statusCode = if (hasStatus) cursor.readUleb128().toInt() else null
        val payloadLen = cursor.readUleb128()
        val extLen = if (hasExt) cursor.readUleb128() else 0L
        val uncompressedLen = if (compressed) cursor.readUleb128() else null

        if (compressed && compression == ProtocolConstants.CompressionAlgorithms.NONE) {
            throw FrameException("压缩帧缺少压缩算法")
        }
        if ((uncompressedLen ?: 0L) > ProtocolConstants.MAX_INFLATE_BYTES) {
            throw FrameException("解压后长度超过上限", ProtocolConstants.ErrorIds.PAYLOAD_TOO_LARGE)
        }
        val payloadLimit = if (isStream) ProtocolConstants.CHUNK_SIZE else ProtocolConstants.PAYLOAD_MAX_BYTES
        if (payloadLen > payloadLimit) {
            throw FrameException("载荷超过上限", ProtocolConstants.ErrorIds.PAYLOAD_TOO_LARGE)
        }
        if (extLen > ProtocolConstants.MAX_EXT_BYTES) {
            throw FrameException("扩展段超过上限", ProtocolConstants.ErrorIds.PAYLOAD_TOO_LARGE)
        }

        val payloadStart = cursor.offset
        val payloadEnd = payloadStart + payloadLen.toInt()
        val extEnd = payloadEnd + extLen.toInt()
        val crcEnd = extEnd + if (hasCrc32c) 4 else 0
        if (crcEnd != data.size) {
            throw FrameException("帧长度不一致：期望 $crcEnd，实际 ${data.size}")
        }
        if (hasCrc32c) {
            val expected = readU32Le(data, extEnd)
            val actual = Crc32C.compute(data.copyOfRange(payloadStart, extEnd))
            if (expected != actual) throw FrameException("CRC32C 校验失败")
        }

        return Frame(
            type = type,
            connEpoch = connEpoch,
            opId = opId,
            reqId = reqId,
            corrId = corrId,
            streamId = streamId,
            seq = seq,
            statusCode = statusCode,
            uncompressedLen = uncompressedLen?.toInt(),
            extLen = if (hasExt) extLen.toInt() else null,
            flags = FrameFlags(
                more = hasMore,
                compressed = compressed,
                hasExt = hasExt,
                hasCrc32c = hasCrc32c,
                hasStatus = hasStatus,
                ackReq = ackReq,
                encoding = encoding,
                compression = compression,
                idempotent = idempotent
            ),
            payload = if (payloadLen > 0) data.copyOfRange(payloadStart, payloadEnd) else ByteArray(0),
            ext = if (extLen > 0) data.copyOfRange(payloadEnd, extEnd) else ByteArray(0)
        )
    }

    /* ----------------------------- 压缩 ----------------------------- */

    fun compress(algorithm: Int, data: ByteArray, level: Int = 6): ByteArray {
        if (algorithm != ProtocolConstants.CompressionAlgorithms.DEFLATE) {
            throw UnsupportedCompressionException(algorithm)
        }
        val deflater = Deflater(level.coerceIn(0, 9), true)
        try {
            deflater.setInput(data)
            deflater.finish()
            val out = ByteArrayOutputStream()
            val buffer = ByteArray(8192)
            while (!deflater.finished()) {
                val written = deflater.deflate(buffer)
                if (written > 0) out.write(buffer, 0, written)
            }
            return out.toByteArray()
        } finally {
            deflater.end()
        }
    }

    fun decompress(algorithm: Int, data: ByteArray, expectedLength: Int): ByteArray {
        if (algorithm != ProtocolConstants.CompressionAlgorithms.DEFLATE) {
            throw UnsupportedCompressionException(algorithm)
        }
        if (expectedLength < 0 || expectedLength > ProtocolConstants.MAX_INFLATE_BYTES) {
            throw FrameException("解压后长度超过上限", ProtocolConstants.ErrorIds.PAYLOAD_TOO_LARGE)
        }
        if (expectedLength == 0) return ByteArray(0)
        val inflater = Inflater(true)
        try {
            inflater.setInput(data)
            val out = ByteArray(expectedLength)
            var written = 0
            while (written < expectedLength && !inflater.finished()) {
                val count = inflater.inflate(out, written, expectedLength - written)
                if (count == 0) {
                    if (inflater.needsInput() || inflater.needsDictionary()) break
                }
                written += count
            }
            if (written != expectedLength) {
                throw FrameException("解压后长度不符：期望 $expectedLength，实际 $written")
            }
            return out
        } finally {
            inflater.end()
        }
    }

    /** 按协商阈值尝试压缩；不划算时原样返回。 */
    fun maybeCompress(
        frame: Frame,
        algorithm: Int = ProtocolConstants.CompressionAlgorithms.DEFLATE,
        threshold: Int = ProtocolConstants.COMPRESSION_DEFAULT_THRESHOLD,
        minRatio: Int = ProtocolConstants.COMPRESSION_DEFAULT_MIN_RATIO,
        level: Int = 6
    ): Frame {
        val payload = frame.payload
        val ext = frame.ext
        val raw = ByteArray(payload.size + ext.size)
        System.arraycopy(payload, 0, raw, 0, payload.size)
        System.arraycopy(ext, 0, raw, payload.size, ext.size)
        if (raw.size < threshold) return frame
        val compressed = compress(algorithm, raw, level)
        if (compressed.size.toLong() * 100L > raw.size.toLong() * minRatio) return frame
        return frame.copy(
            payload = compressed,
            ext = ByteArray(0),
            extLen = if (ext.isNotEmpty()) ext.size else frame.extLen,
            uncompressedLen = raw.size,
            flags = frame.flags.copy(
                compressed = true,
                hasExt = ext.isNotEmpty(),
                compression = algorithm
            )
        )
    }

    /** 解压并还原为逻辑帧（payload 与 ext 已分离）。 */
    fun inflateFrame(frame: Frame): Frame {
        if (!frame.flags.compressed) return frame
        val raw = decompress(
            frame.flags.compression,
            frame.payload,
            frame.uncompressedLen ?: throw FrameException("压缩帧缺少解压后长度")
        )
        val extLength = frame.extLen ?: 0
        val payloadLength = raw.size - extLength
        if (payloadLength < 0) throw FrameException("解压后长度小于扩展段长度")
        return frame.copy(
            payload = raw.copyOfRange(0, payloadLength),
            ext = if (extLength > 0) raw.copyOfRange(payloadLength, raw.size) else ByteArray(0),
            uncompressedLen = null,
            extLen = if (extLength > 0) extLength else null,
            flags = frame.flags.copy(compressed = false, hasExt = extLength > 0)
        )
    }

    /* ------------------------------ 辅助 ------------------------------ */

    private val FRAME_TYPES = setOf(
        ProtocolConstants.FrameTypes.HELLO,
        ProtocolConstants.FrameTypes.HELLO_ACK,
        ProtocolConstants.FrameTypes.REQ,
        ProtocolConstants.FrameTypes.RES,
        ProtocolConstants.FrameTypes.EVENT,
        ProtocolConstants.FrameTypes.STREAM,
        ProtocolConstants.FrameTypes.PING,
        ProtocolConstants.FrameTypes.PONG,
        ProtocolConstants.FrameTypes.BYE,
        ProtocolConstants.FrameTypes.EXT
    )

    private fun writeUleb128(out: ByteArrayOutputStream, value: Long) {
        if (value < 0) throw FrameException("ULEB128 只接受非负整数")
        var current = value
        do {
            val byte = (current and 0x7f).toInt()
            current = current ushr 7
            out.write(if (current > 0) byte or 0x80 else byte)
        } while (current > 0)
    }

    private fun writeU32Le(out: ByteArrayOutputStream, value: Int) {
        out.write(value and 0xff)
        out.write((value ushr 8) and 0xff)
        out.write((value ushr 16) and 0xff)
        out.write((value ushr 24) and 0xff)
    }

    private fun readU32Le(data: ByteArray, offset: Int): Int =
        (data[offset].toInt() and 0xff) or
            ((data[offset + 1].toInt() and 0xff) shl 8) or
            ((data[offset + 2].toInt() and 0xff) shl 16) or
            ((data[offset + 3].toInt() and 0xff) shl 24)

    private class Cursor(val data: ByteArray, var offset: Int) {
        fun readUleb128(): Long {
            var result = 0L
            var shift = 0
            repeat(9) {
                if (offset >= data.size) throw FrameException("ULEB128 数据截断")
                val byte = data[offset++].toInt() and 0xff
                result = result or ((byte and 0x7f).toLong() shl shift)
                if (byte and 0x80 == 0) return result
                shift += 7
            }
            throw FrameException("ULEB128 超过 9 字节")
        }
    }
}
