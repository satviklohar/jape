package com.jape.browser.ui.theme

import androidx.compose.foundation.isSystemInDarkTheme
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Typography
import androidx.compose.material3.darkColorScheme
import androidx.compose.material3.lightColorScheme
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.Immutable
import androidx.compose.runtime.staticCompositionLocalOf
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.lerp
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.sp

/**
 * Desktop Jape's tokens (src/ui/styles.css): neutral chrome, ink (near-black) primary buttons,
 * the ocean-blue accent only for focus and selection, violet for private browsing.
 */
@Immutable
data class JapeColors(
    val isDark: Boolean,
    val chrome: Color,
    val surface: Color,
    val surface2: Color,
    val border: Color,
    val text: Color,
    val muted: Color,
    val hover: Color,
    val accent: Color,
    val danger: Color,
    val warning: Color,
    val success: Color,
    val private: Color,
    val privateInk: Color,
) {
    /** --accent-soft: the accent at 14% over transparent. */
    val accentSoft: Color get() = accent.copy(alpha = 0.14f)
    val ink: Color get() = text
    val onInk: Color get() = surface
    /** The private tint for bars and pages: --private mixed into the surface. */
    fun privateTint(base: Color, amount: Float = 0.10f): Color = lerp(base, private, amount)
}

private val Light = JapeColors(
    isDark = false,
    chrome = Color(0xFFE8EAEF),
    surface = Color(0xFFFFFFFF),
    surface2 = Color(0xFFF1F3F6),
    border = Color(0xFFE2E5EB),
    text = Color(0xFF1B1E25),
    muted = Color(0xFF6B7180),
    hover = Color(0x0F141821),
    accent = Color(0xFF2563EB),
    danger = Color(0xFFE5484D),
    warning = Color(0xFFB45309),
    success = Color(0xFF15803D),
    private = Color(0xFF7C3AED),
    privateInk = Color(0xFF6D28D9),
)

private val Dark = JapeColors(
    isDark = true,
    chrome = Color(0xFF111216),
    surface = Color(0xFF1C1D23),
    surface2 = Color(0xFF26282F),
    border = Color(0xFF2F323A),
    text = Color(0xFFE8E9EE),
    muted = Color(0xFF989DAB),
    hover = Color(0x12FFFFFF),
    // color-mix(in srgb, #2563eb 78%, #fff), as desktop lightens the accent in dark mode
    accent = Color(0xFF5585EF),
    danger = Color(0xFFF2555A),
    warning = Color(0xFFF59E0B),
    success = Color(0xFF4ADE80),
    private = Color(0xFFA78BFA),
    privateInk = Color(0xFFC4B5FD),
)

val LocalJapeColors = staticCompositionLocalOf { Light }

object Jape {
    val colors: JapeColors
        @Composable get() = LocalJapeColors.current
}

private val BaseText = TextStyle(letterSpacing = 0.sp)

// 13–14sp UI like desktop (13px body); larger sizes only for page titles.
private val JapeTypography = Typography(
    titleLarge = BaseText.copy(fontSize = 22.sp, lineHeight = 28.sp, fontWeight = FontWeight.SemiBold, letterSpacing = (-0.3).sp),
    titleMedium = BaseText.copy(fontSize = 17.sp, lineHeight = 22.sp, fontWeight = FontWeight.SemiBold),
    titleSmall = BaseText.copy(fontSize = 14.sp, lineHeight = 20.sp, fontWeight = FontWeight.SemiBold),
    bodyLarge = BaseText.copy(fontSize = 14.sp, lineHeight = 20.sp),
    bodyMedium = BaseText.copy(fontSize = 14.sp, lineHeight = 20.sp),
    bodySmall = BaseText.copy(fontSize = 13.sp, lineHeight = 18.sp),
    labelLarge = BaseText.copy(fontSize = 14.sp, lineHeight = 20.sp, fontWeight = FontWeight.Medium),
    labelMedium = BaseText.copy(fontSize = 13.sp, lineHeight = 18.sp, fontWeight = FontWeight.Medium),
    labelSmall = BaseText.copy(fontSize = 12.sp, lineHeight = 16.sp, fontWeight = FontWeight.Medium),
)

@Composable
fun JapeTheme(dark: Boolean = isSystemInDarkTheme(), content: @Composable () -> Unit) {
    val c = if (dark) Dark else Light
    val scheme = if (dark) {
        darkColorScheme(
            primary = c.ink, onPrimary = c.onInk, primaryContainer = c.surface2, onPrimaryContainer = c.text,
            secondary = c.accent, onSecondary = Color.White, secondaryContainer = c.accentSoft, onSecondaryContainer = c.text,
            tertiary = c.private, onTertiary = Color.White,
            background = c.chrome, onBackground = c.text, surface = c.surface, onSurface = c.text,
            surfaceVariant = c.surface2, onSurfaceVariant = c.muted, surfaceContainer = c.surface, surfaceContainerHigh = c.surface,
            surfaceContainerHighest = c.surface2, surfaceContainerLow = c.surface, surfaceContainerLowest = c.chrome,
            outline = c.border, outlineVariant = c.border, error = c.danger, onError = Color.White,
            inverseSurface = c.text, inverseOnSurface = c.surface,
        )
    } else {
        lightColorScheme(
            primary = c.ink, onPrimary = c.onInk, primaryContainer = c.surface2, onPrimaryContainer = c.text,
            secondary = c.accent, onSecondary = Color.White, secondaryContainer = c.accentSoft, onSecondaryContainer = c.text,
            tertiary = c.private, onTertiary = Color.White,
            background = c.chrome, onBackground = c.text, surface = c.surface, onSurface = c.text,
            surfaceVariant = c.surface2, onSurfaceVariant = c.muted, surfaceContainer = c.surface, surfaceContainerHigh = c.surface,
            surfaceContainerHighest = c.surface2, surfaceContainerLow = c.surface, surfaceContainerLowest = c.chrome,
            outline = c.border, outlineVariant = c.border, error = c.danger, onError = Color.White,
            inverseSurface = c.text, inverseOnSurface = c.surface,
        )
    }
    CompositionLocalProvider(LocalJapeColors provides c) {
        MaterialTheme(colorScheme = scheme, typography = JapeTypography, content = content)
    }
}
