package com.jape.browser.ui

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.RowScope
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.statusBarsPadding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.BasicTextField
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Switch
import androidx.compose.material3.SwitchDefaults
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.ImageBitmap
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.compose.foundation.Image
import com.jape.browser.core.UrlParts
import com.jape.browser.ui.theme.Jape
import com.jape.browser.ui.theme.JapeIcons

@Composable
fun JIcon(icon: ImageVector, contentDescription: String?, modifier: Modifier = Modifier, tint: Color = Jape.colors.text, size: Dp = 20.dp) {
    Icon(icon, contentDescription, modifier.size(size), tint = tint)
}

@Composable
fun IconBtn(
    icon: ImageVector,
    contentDescription: String,
    onClick: () -> Unit,
    modifier: Modifier = Modifier,
    enabled: Boolean = true,
    tint: Color = Jape.colors.text,
    selected: Boolean = false,
) {
    val c = Jape.colors
    IconButton(onClick = onClick, enabled = enabled, modifier = modifier) {
        Box(
            Modifier.size(36.dp).clip(RoundedCornerShape(10.dp)).background(if (selected) c.accentSoft else Color.Transparent),
            contentAlignment = Alignment.Center,
        ) {
            JIcon(icon, contentDescription, tint = if (!enabled) tint.copy(alpha = 0.3f) else if (selected) c.accent else tint)
        }
    }
}

/** Desktop's `.primary`: ink background, surface text. */
@Composable
fun InkButton(text: String, onClick: () -> Unit, modifier: Modifier = Modifier, enabled: Boolean = true, icon: ImageVector? = null, color: Color? = null) {
    val c = Jape.colors
    val bg = color ?: c.ink
    Row(
        modifier
            .heightIn(min = 44.dp)
            .clip(RoundedCornerShape(10.dp))
            .background(if (enabled) bg else bg.copy(alpha = 0.35f))
            .clickable(enabled = enabled, role = Role.Button, onClick = onClick)
            .padding(horizontal = 18.dp, vertical = 10.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.Center,
    ) {
        if (icon != null) {
            JIcon(icon, null, tint = c.onInk, size = 18.dp)
            Spacer(Modifier.width(8.dp))
        }
        Text(text, color = c.onInk, style = MaterialTheme.typography.labelLarge, maxLines = 1)
    }
}

/** Desktop's `.secondary`: quiet, bordered. */
@Composable
fun QuietButton(text: String, onClick: () -> Unit, modifier: Modifier = Modifier, enabled: Boolean = true, icon: ImageVector? = null, textColor: Color? = null) {
    val c = Jape.colors
    Row(
        modifier
            .heightIn(min = 44.dp)
            .clip(RoundedCornerShape(10.dp))
            .background(c.surface)
            .border(1.dp, c.border, RoundedCornerShape(10.dp))
            .clickable(enabled = enabled, role = Role.Button, onClick = onClick)
            .padding(horizontal = 16.dp, vertical = 10.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.Center,
    ) {
        val tc = textColor ?: c.text
        if (icon != null) {
            JIcon(icon, null, tint = tc, size = 18.dp)
            Spacer(Modifier.width(8.dp))
        }
        Text(text, color = if (enabled) tc else tc.copy(alpha = 0.4f), style = MaterialTheme.typography.labelLarge, maxLines = 1)
    }
}

@Composable
fun TextAction(text: String, onClick: () -> Unit, modifier: Modifier = Modifier, color: Color = Jape.colors.text, enabled: Boolean = true) {
    Text(
        text,
        modifier
            .clip(RoundedCornerShape(8.dp))
            .clickable(enabled = enabled, role = Role.Button, onClick = onClick)
            .padding(horizontal = 12.dp, vertical = 10.dp),
        color = if (enabled) color else color.copy(alpha = 0.4f),
        style = MaterialTheme.typography.labelLarge,
    )
}

@Composable
fun JSwitch(checked: Boolean, onCheckedChange: ((Boolean) -> Unit)?, enabled: Boolean = true) {
    val c = Jape.colors
    Switch(
        checked = checked,
        onCheckedChange = onCheckedChange,
        enabled = enabled,
        colors = SwitchDefaults.colors(
            checkedThumbColor = Color.White,
            checkedTrackColor = c.accent,
            checkedBorderColor = c.accent,
            uncheckedThumbColor = c.muted,
            uncheckedTrackColor = c.surface2,
            uncheckedBorderColor = c.border,
        ),
    )
}

/** A full-screen page over the browser: title bar with Back, then content. */
@Composable
fun ScreenScaffold(
    title: String,
    onBack: () -> Unit,
    actions: @Composable RowScope.() -> Unit = {},
    content: @Composable ColumnScope.() -> Unit,
) {
    val c = Jape.colors
    Column(
        Modifier
            .fillMaxSize()
            .background(c.chrome)
            .statusBarsPadding(),
    ) {
        Row(
            Modifier.fillMaxWidth().height(56.dp).padding(horizontal = 4.dp),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            IconBtn(JapeIcons.Back, "Back", onBack)
            Text(
                title,
                Modifier.weight(1f).padding(start = 4.dp),
                style = MaterialTheme.typography.titleMedium,
                color = c.text,
                maxLines = 1,
                overflow = TextOverflow.Ellipsis,
            )
            actions()
        }
        Column(Modifier.fillMaxSize().navigationBarsPadding(), content = content)
    }
}

@Composable
fun SectionLabel(text: String, modifier: Modifier = Modifier) {
    Text(
        text.uppercase(),
        modifier.padding(start = 20.dp, end = 20.dp, top = 20.dp, bottom = 6.dp),
        color = Jape.colors.muted,
        fontSize = 12.sp,
        fontWeight = FontWeight.SemiBold,
        letterSpacing = 0.4.sp,
    )
}

/** A rounded group of rows, like desktop's settings cards. */
@Composable
fun Group(modifier: Modifier = Modifier, content: @Composable ColumnScope.() -> Unit) {
    val c = Jape.colors
    Column(
        modifier
            .padding(horizontal = 12.dp)
            .fillMaxWidth()
            .clip(RoundedCornerShape(12.dp))
            .background(c.surface)
            .border(1.dp, c.border, RoundedCornerShape(12.dp)),
        content = content,
    )
}

@Composable
fun SettingRow(
    title: String,
    modifier: Modifier = Modifier,
    subtitle: String? = null,
    icon: ImageVector? = null,
    iconTint: Color? = null,
    titleColor: Color? = null,
    onClick: (() -> Unit)? = null,
    trailing: (@Composable () -> Unit)? = null,
) {
    val c = Jape.colors
    Row(
        modifier
            .fillMaxWidth()
            .heightIn(min = 52.dp)
            .then(if (onClick != null) Modifier.clickable(onClick = onClick) else Modifier)
            .padding(horizontal = 16.dp, vertical = 10.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        if (icon != null) {
            JIcon(icon, null, tint = iconTint ?: c.muted)
            Spacer(Modifier.width(14.dp))
        }
        Column(Modifier.weight(1f)) {
            Text(title, color = titleColor ?: c.text, style = MaterialTheme.typography.bodyMedium)
            if (subtitle != null) Text(subtitle, color = c.muted, style = MaterialTheme.typography.bodySmall)
        }
        if (trailing != null) {
            Spacer(Modifier.width(12.dp))
            trailing()
        }
    }
}

@Composable
fun SwitchRow(title: String, checked: Boolean, onChange: (Boolean) -> Unit, subtitle: String? = null, icon: ImageVector? = null) {
    SettingRow(title, subtitle = subtitle, icon = icon, onClick = { onChange(!checked) }) {
        JSwitch(checked, onCheckedChange = onChange)
    }
}

@Composable
fun RowDivider(inset: Dp = 16.dp) {
    Box(Modifier.padding(start = inset).fillMaxWidth().height(1.dp).background(Jape.colors.border))
}

/** A site's favicon, or its first letter on the accent tint (desktop's `.site-icon.letter`). */
@Composable
fun SiteIcon(favicon: ImageBitmap?, label: String, url: String, size: Dp = 20.dp) {
    val c = Jape.colors
    if (favicon != null) {
        Image(favicon, null, Modifier.size(size).clip(RoundedCornerShape(size / 5)))
        return
    }
    val letter = (label.trim().ifEmpty { UrlParts.displayHost(url) }.ifEmpty { "•" }).first().uppercaseChar().toString()
    Box(
        Modifier.size(size).clip(RoundedCornerShape(size / 4)).background(c.accentSoft),
        contentAlignment = Alignment.Center,
    ) {
        Text(letter, color = c.accent, fontSize = (size.value * 0.5f).sp, fontWeight = FontWeight.Bold, maxLines = 1)
    }
}

/** Search field for lists (history, bookmarks). */
@Composable
fun FilterField(value: String, onChange: (String) -> Unit, placeholder: String, modifier: Modifier = Modifier) {
    val c = Jape.colors
    Row(
        modifier
            .padding(horizontal = 12.dp, vertical = 6.dp)
            .fillMaxWidth()
            .height(44.dp)
            .clip(RoundedCornerShape(10.dp))
            .background(c.surface)
            .border(1.dp, c.border, RoundedCornerShape(10.dp))
            .padding(horizontal = 12.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        JIcon(JapeIcons.Search, null, tint = c.muted, size = 18.dp)
        Spacer(Modifier.width(10.dp))
        Box(Modifier.weight(1f)) {
            if (value.isEmpty()) Text(placeholder, color = c.muted, style = MaterialTheme.typography.bodyMedium)
            BasicTextField(
                value = value,
                onValueChange = onChange,
                singleLine = true,
                textStyle = MaterialTheme.typography.bodyMedium.copy(color = c.text),
                cursorBrush = SolidColor(c.accent),
                keyboardOptions = KeyboardOptions(imeAction = ImeAction.Search),
                modifier = Modifier.fillMaxWidth(),
            )
        }
        if (value.isNotEmpty()) {
            Box(Modifier.size(28.dp).clip(CircleShape).clickable { onChange("") }, contentAlignment = Alignment.Center) {
                JIcon(JapeIcons.Close, "Clear", tint = c.muted, size = 16.dp)
            }
        }
    }
}

@Composable
fun EmptyState(icon: ImageVector, title: String, text: String, modifier: Modifier = Modifier) {
    val c = Jape.colors
    Column(
        modifier.fillMaxWidth().padding(horizontal = 32.dp, vertical = 48.dp),
        horizontalAlignment = Alignment.CenterHorizontally,
    ) {
        Box(Modifier.size(48.dp).clip(RoundedCornerShape(12.dp)).background(c.surface2), contentAlignment = Alignment.Center) {
            JIcon(icon, null, tint = c.muted, size = 24.dp)
        }
        Spacer(Modifier.height(14.dp))
        Text(title, color = c.text, style = MaterialTheme.typography.titleSmall)
        Spacer(Modifier.height(4.dp))
        Text(text, color = c.muted, style = MaterialTheme.typography.bodySmall, textAlign = androidx.compose.ui.text.style.TextAlign.Center)
    }
}

/** The Jape mark: the brand gradient tile with the "j" (src/ui/logo.svg). */
@Composable
fun JapeMark(size: Dp = 44.dp) {
    Box(
        Modifier
            .size(size)
            .clip(RoundedCornerShape(size * 0.23f))
            .background(Brush.linearGradient(listOf(Color(0xFFFF8A4C), Color(0xFFFF3D7F), Color(0xFF7C4DFF)))),
        contentAlignment = Alignment.Center,
    ) {
        Icon(JapeLogoGlyph, null, Modifier.size(size), tint = Color.White)
    }
}

private val JapeLogoGlyph: ImageVector = ImageVector.Builder(
    name = "jape-j", defaultWidth = 100.dp, defaultHeight = 100.dp, viewportWidth = 100f, viewportHeight = 100f,
).apply {
    addPath(
        pathData = androidx.compose.ui.graphics.vector.PathParser().parsePathString("M63 42v20a14 14 0 0 1-28 0").toNodes(),
        stroke = SolidColor(Color.White),
        strokeLineWidth = 11f,
        strokeLineCap = androidx.compose.ui.graphics.StrokeCap.Round,
    )
    addPath(
        pathData = androidx.compose.ui.graphics.vector.PathParser().parsePathString("M56 26a7 7 0 1 0 14 0a7 7 0 1 0-14 0z").toNodes(),
        fill = SolidColor(Color.White),
    )
}.build()

val ContentPadding = PaddingValues(bottom = 24.dp)
