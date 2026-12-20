package dev.oceditor.android.protocol

import java.io.ByteArrayOutputStream

class CborException(message: String) : Exception(message)

/**
 * 协议 v2 的 CBOR 子集（RFC 8949），与 TS / C# 实现共享三条硬规则：
 * 1. map 键按"编码后的键字节"逐字节升序；
 * 2. 浮点一律 float64，整数用最短形式；
 * 3. 未知字段在解码时保留原始键（整数键不会被改写），重新编码逐字节一致。
 */
object Cbor {
    private const val MAX_DEPTH = 64
    private const val MAJOR_UINT = 0
    private const val MAJOR_NINT = 1
    private const val MAJOR_BYTES = 2
    private const val MAJOR_TEXT = 3
    private const val MAJOR_ARRAY = 4
    private const val MAJOR_MAP = 5
    private const val MAJOR_TAG = 6
    private const val MAJOR_SIMPLE = 7

    fun encode(value: Any?): ByteArray {
        val out = ByteArrayOutputStream()
        writeValue(out, value, 0)
        return out.toByteArray()
    }

    fun decode(data: ByteArray): Any? {
        val cursor = Cursor(data)
        val value = readValue(cursor, 0)
        if (cursor.offset != data.size) {
            throw CborException("CBOR 尾部有多余字节：${data.size - cursor.offset}")
        }
        return value
    }

    /* ------------------------------- 编码 ------------------------------- */

    private fun writeValue(out: ByteArrayOutputStream, value: Any?, depth: Int) {
        if (depth > MAX_DEPTH) throw CborException("CBOR 嵌套超过上限")
        when (value) {
            null -> out.write(0xf6)
            is Boolean -> out.write(if (value) 0xf5 else 0xf4)
            is Byte -> writeNumber(out, value.toLong())
            is Short -> writeNumber(out, value.toLong())
            is Int -> writeNumber(out, value.toLong())
            is Long -> writeNumber(out, value)
            is Float -> writeDouble(out, value.toDouble())
            is Double -> writeDouble(out, value)
            is String -> writeText(out, value)
            is ByteArray -> {
                writeHead(out, MAJOR_BYTES, value.size.toLong())
                out.write(value)
            }
            is Array<*> -> writeArray(out, value.toList(), depth)
            is List<*> -> writeArray(out, value, depth)
            is Map<*, *> -> writeMap(out, value, depth)
            else -> throw CborException("CBOR 不支持的类型：${value::class.java.name}")
        }
    }

    private fun writeNumber(out: ByteArrayOutputStream, value: Long) {
        if (value >= 0) writeHead(out, MAJOR_UINT, value)
        else writeHead(out, MAJOR_NINT, -1L - value)
    }

    private fun writeDouble(out: ByteArrayOutputStream, value: Double) {
        if (!value.isFinite()) throw CborException("CBOR 不支持非有限浮点：$value")
        out.write(0xfb)
        val bits = java.lang.Double.doubleToLongBits(value)
        for (index in 7 downTo 0) out.write(((bits ushr (index * 8)) and 0xff).toInt())
    }

    private fun writeText(out: ByteArrayOutputStream, value: String) {
        val bytes = value.toByteArray(Charsets.UTF_8)
        writeHead(out, MAJOR_TEXT, bytes.size.toLong())
        out.write(bytes)
    }

    private fun writeHead(out: ByteArrayOutputStream, major: Int, value: Long) {
        val prefix = major shl 5
        when {
            value < 24 -> out.write(prefix or value.toInt())
            value <= 0xff -> {
                out.write(prefix or 24)
                out.write(value.toInt())
            }
            value <= 0xffff -> {
                out.write(prefix or 25)
                out.write(((value ushr 8) and 0xff).toInt())
                out.write((value and 0xff).toInt())
            }
            value <= 0xffffffffL -> {
                out.write(prefix or 26)
                for (index in 3 downTo 0) out.write(((value ushr (index * 8)) and 0xff).toInt())
            }
            else -> {
                out.write(prefix or 27)
                for (index in 7 downTo 0) out.write(((value ushr (index * 8)) and 0xff).toInt())
            }
        }
    }

    private fun writeArray(out: ByteArrayOutputStream, items: List<*>, depth: Int) {
        writeHead(out, MAJOR_ARRAY, items.size.toLong())
        for (item in items) writeValue(out, item, depth + 1)
    }

    private fun writeMap(out: ByteArrayOutputStream, map: Map<*, *>, depth: Int) {
        val entries = ArrayList<Pair<ByteArray, ByteArray>>(map.size)
        for ((key, item) in map) {
            val keyBytes = ByteArrayOutputStream().also { keyOut ->
                when (key) {
                    is String -> writeText(keyOut, key)
                    is Byte -> writeNumber(keyOut, key.toLong())
                    is Short -> writeNumber(keyOut, key.toLong())
                    is Int -> writeNumber(keyOut, key.toLong())
                    is Long -> writeNumber(keyOut, key)
                    else -> throw CborException("CBOR map 键只支持字符串与整数")
                }
            }.toByteArray()
            val valueBytes = ByteArrayOutputStream().also { writeValue(it, item, depth + 1) }.toByteArray()
            entries.add(keyBytes to valueBytes)
        }
        entries.sortWith { left, right -> compareBytes(left.first, right.first) }
        writeHead(out, MAJOR_MAP, entries.size.toLong())
        for ((key, item) in entries) {
            out.write(key)
            out.write(item)
        }
    }

    private fun compareBytes(left: ByteArray, right: ByteArray): Int {
        val limit = minOf(left.size, right.size)
        for (index in 0 until limit) {
            val diff = (left[index].toInt() and 0xff) - (right[index].toInt() and 0xff)
            if (diff != 0) return diff
        }
        return left.size - right.size
    }

    /* ------------------------------- 解码 ------------------------------- */

    private class Cursor(val data: ByteArray, var offset: Int = 0) {
        fun read(): Int {
            if (offset >= data.size) throw CborException("CBOR 数据截断")
            return data[offset++].toInt() and 0xff
        }
    }

    private data class Head(val major: Int, val value: Long)

    private fun readValue(cursor: Cursor, depth: Int): Any? {
        if (depth > MAX_DEPTH) throw CborException("CBOR 嵌套超过上限")
        if (cursor.offset >= cursor.data.size) throw CborException("CBOR 数据截断")
        val first = cursor.data[cursor.offset].toInt() and 0xff
        if ((first ushr 5) == MAJOR_SIMPLE) return readSimple(cursor)
        val head = readHead(cursor)
        return when (head.major) {
            MAJOR_UINT -> head.value
            MAJOR_NINT -> -1L - head.value
            MAJOR_BYTES -> {
                val length = checkedLength(head.value)
                ByteArray(length) { cursor.read().toByte() }
            }
            MAJOR_TEXT -> {
                val length = checkedLength(head.value)
                val start = cursor.offset
                repeat(length) { cursor.read() }
                String(cursor.data, start, length, Charsets.UTF_8)
            }
            MAJOR_ARRAY -> {
                val count = checkedLength(head.value)
                val items = ArrayList<Any?>(count)
                repeat(count) { items.add(readValue(cursor, depth + 1)) }
                items
            }
            MAJOR_MAP -> {
                val count = checkedLength(head.value)
                val map = LinkedHashMap<Any, Any?>(count)
                repeat(count) {
                    val key = readValue(cursor, depth + 1)
                    map[key ?: throw CborException("CBOR map 键不能为空")] = readValue(cursor, depth + 1)
                }
                map
            }
            MAJOR_TAG -> readValue(cursor, depth + 1)
            else -> throw CborException("未知 CBOR major：${head.major}")
        }
    }

    private fun checkedLength(value: Long): Int {
        if (value < 0 || value > Int.MAX_VALUE) throw CborException("CBOR 长度超出范围")
        return value.toInt()
    }

    private fun readHead(cursor: Cursor): Head {
        val first = cursor.read()
        val major = first ushr 5
        val info = first and 0x1f
        if (info < 24) return Head(major, info.toLong())
        if (info == 24) return Head(major, cursor.read().toLong())
        if (info == 25) {
            val high = cursor.read()
            val low = cursor.read()
            return Head(major, ((high shl 8) or low).toLong())
        }
        if (info == 26) {
            var value = 0L
            repeat(4) { value = (value shl 8) or cursor.read().toLong() }
            return Head(major, value)
        }
        if (info == 27) {
            var value = 0L
            repeat(8) { value = (value shl 8) or cursor.read().toLong() }
            if (value < 0) throw CborException("CBOR 整数超出安全范围")
            return Head(major, value)
        }
        if (info == 31) throw CborException("不支持不定长 CBOR")
        throw CborException("非法 CBOR 头：0x${first.toString(16)}")
    }

    private fun readSimple(cursor: Cursor): Any? {
        val first = cursor.read()
        return when (first) {
            0xf4 -> false
            0xf5 -> true
            0xf6, 0xf7 -> null
            0xfa -> {
                var bits = 0
                repeat(4) { bits = (bits shl 8) or cursor.read() }
                java.lang.Float.intBitsToFloat(bits).toDouble()
            }
            0xfb -> {
                var bits = 0L
                repeat(8) { bits = (bits shl 8) or cursor.read().toLong() }
                java.lang.Double.longBitsToDouble(bits)
            }
            0xf9 -> {
                val high = cursor.read()
                val low = cursor.read()
                decodeHalf((high shl 8) or low)
            }
            else -> throw CborException("不支持的 CBOR simple 值：0x${first.toString(16)}")
        }
    }

    private fun decodeHalf(bits: Int): Double {
        val sign = if (bits and 0x8000 != 0) -1.0 else 1.0
        val exponent = (bits ushr 10) and 0x1f
        val fraction = bits and 0x3ff
        if (exponent == 0) return sign * Math.pow(2.0, -14.0) * (fraction / 1024.0)
        if (exponent == 0x1f) return if (fraction == 0) sign * Double.POSITIVE_INFINITY else Double.NaN
        return sign * Math.pow(2.0, (exponent - 15).toDouble()) * (1 + fraction / 1024.0)
    }
}
