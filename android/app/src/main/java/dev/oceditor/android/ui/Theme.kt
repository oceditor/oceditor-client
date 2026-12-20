package dev.oceditor.android.ui

import androidx.compose.material3.ColorScheme
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.lightColorScheme
import androidx.compose.runtime.Composable
import androidx.compose.ui.graphics.Color

/** 语义 token 与 webui/WinUI 保持同名同义；模组只能覆盖这些 token。 */
private val LightColors = lightColorScheme(
    primary = Color(0xFF5B6CFF),
    onPrimary = Color(0xFFFFFFFF),
    primaryContainer = Color(0xFFE4E7FF),
    background = Color(0xFFF7F6F3),
    onBackground = Color(0xFF1B1B1F),
    surface = Color(0xFFFFFFFF),
    onSurface = Color(0xFF1B1B1F),
    surfaceVariant = Color(0xFFF1EFEA),
    onSurfaceVariant = Color(0xFF6B6862),
    outline = Color(0xFFDDD9D2),
    error = Color(0xFFD14343)
)

@Composable
fun OcEditorTheme(
    overrides: Map<String, String> = emptyMap(),
    content: @Composable () -> Unit
) {
    MaterialTheme(colorScheme = LightColors.withTokens(overrides), content = content)
}

private fun ColorScheme.withTokens(tokens: Map<String, String>): ColorScheme {
    if (tokens.isEmpty()) return this
    fun token(name: String): Color? = parseHex(tokens[name])
    return copy(
        primary = token("accent") ?: primary,
        primaryContainer = token("accent-soft") ?: primaryContainer,
        background = token("bg") ?: background,
        surface = token("surface") ?: surface,
        surfaceVariant = token("raised") ?: surfaceVariant,
        outline = token("line") ?: outline,
        onBackground = token("ink") ?: onBackground,
        onSurface = token("ink") ?: onSurface,
        onSurfaceVariant = token("muted") ?: onSurfaceVariant,
        error = token("danger") ?: error
    )
}

private fun parseHex(value: String?): Color? {
    if (value.isNullOrBlank()) return null
    val hex = value.removePrefix("#")
    val argb = when (hex.length) {
        3 -> "ff" + hex.map { "$it$it" }.joinToString("")
        6 -> "ff$hex"
        8 -> hex
        else -> return null
    }
    return runCatching { Color(argb.toLong(16)) }.getOrNull()
}
