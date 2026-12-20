package dev.oceditor.android.protocol

/**
 * CBOR 解码结果是 `Map<Any, Any?>`：整数键来自字段 id，字符串键来自服务端调试/旧实现。
 * 这一层把两种形态统一成字符串键，业务代码不必关心服务端用了哪种键。
 */
object CborMaps {
    fun stringKeys(value: Any?): Any? = when (value) {
        is Map<*, *> -> {
            val result = LinkedHashMap<String, Any?>(value.size)
            for ((key, item) in value) result[key.toString()] = stringKeys(item)
            result
        }
        is List<*> -> value.map { stringKeys(it) }
        else -> value
    }

    fun asMap(value: Any?): Map<String, Any?>? = value as? Map<String, Any?>

    fun asList(value: Any?): List<Any?> = value as? List<Any?> ?: emptyList()

    fun get(map: Map<String, Any?>, name: String): Any? {
        map[name]?.let { return it }
        val id = FieldIds.IDS[name] ?: return null
        return map[id.toString()]
    }

    fun getString(map: Map<String, Any?>, name: String): String? = get(map, name) as? String

    fun getLong(map: Map<String, Any?>, name: String): Long? = (get(map, name) as? Number)?.toLong()

    fun getBool(map: Map<String, Any?>, name: String): Boolean? = get(map, name) as? Boolean

    fun getStrings(map: Map<String, Any?>, name: String): List<String> =
        asList(get(map, name)).mapNotNull { it as? String }

    fun getMap(map: Map<String, Any?>, name: String): Map<String, Any?>? = asMap(get(map, name))

    fun maps(map: Map<String, Any?>, name: String): List<Map<String, Any?>> =
        asList(get(map, name)).mapNotNull { asMap(it) }
}
