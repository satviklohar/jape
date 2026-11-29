package com.jape.browser.ui.theme

import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.graphics.StrokeCap
import androidx.compose.ui.graphics.StrokeJoin
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.graphics.vector.PathParser
import androidx.compose.ui.unit.dp

/**
 * Jape's line icons: the same 24-unit, 1.9-stroke, round-capped drawings as desktop Jape
 * (ICON_PATHS in src/ui/util.js and the inline SVGs in src/ui/index.html), plus a few for mobile.
 */
object JapeIcons {
    private fun c(cx: Float, cy: Float, r: Float) = "M${cx - r},${cy}a$r,$r 0 1,0 ${2 * r},0a$r,$r 0 1,0 ${-2 * r},0"
    private fun rect(x: Float, y: Float, w: Float, h: Float, rx: Float): String {
        val iw = w - 2 * rx
        val ih = h - 2 * rx
        return "M${x + rx},${y}h${iw}a$rx,$rx 0 0 1 $rx,$rx" + "v${ih}a$rx,$rx 0 0 1 ${-rx},$rx" +
            "h${-iw}a$rx,$rx 0 0 1 ${-rx},${-rx}" + "v${-ih}a$rx,$rx 0 0 1 $rx,${-rx}z"
    }

    private fun icon(name: String, vararg paths: String, filled: List<String> = emptyList(), stroke: Float = 1.9f): ImageVector {
        val b = ImageVector.Builder(name = name, defaultWidth = 24.dp, defaultHeight = 24.dp, viewportWidth = 24f, viewportHeight = 24f)
        for (d in paths) {
            b.addPath(
                pathData = PathParser().parsePathString(d).toNodes(),
                fill = null,
                stroke = SolidColor(Color.Black),
                strokeLineWidth = stroke,
                strokeLineCap = StrokeCap.Round,
                strokeLineJoin = StrokeJoin.Round,
            )
        }
        for (d in filled) {
            b.addPath(pathData = PathParser().parsePathString(d).toNodes(), fill = SolidColor(Color.Black))
        }
        return b.build()
    }

    val Back = icon("back", "M19 12H5", "M11 6l-6 6 6 6")
    val Forward = icon("forward", "M5 12h14", "M13 6l6 6-6 6")
    val Reload = icon("reload", "M19.5 12a7.5 7.5 0 1 1-2.2-5.3", "M19.5 4.5v4h-4")
    val Close = icon("close", "M18 6L6 18M6 6l12 12")
    val Plus = icon("plus", "M12 5v14M5 12h14")
    val Search = icon("search", c(11f, 11f, 6.5f), "M20 20l-4.2-4.2")
    val Globe = icon("globe", c(12f, 12f, 8.5f), "M3.5 12h17M12 3.5c2.5 2.5 3.5 5.5 3.5 8.5s-1 6-3.5 8.5c-2.5-2.5-3.5-5.5-3.5-8.5s1-6 3.5-8.5z")
    val Clock = icon("clock", c(12f, 12f, 8.5f), "M12 7.5V12l3 2")
    val Bookmark = icon("bookmark", "M6.5 3.5h11v17l-5.5-3.8-5.5 3.8z")
    val BookmarkFilled = icon("bookmark-filled", "M6.5 3.5h11v17l-5.5-3.8-5.5 3.8z", filled = listOf("M6.5 3.5h11v17l-5.5-3.8-5.5 3.8z"))
    val Bolt = icon("bolt", "M13 3L5 13.5h6L10 21l8-10.5h-6z")
    val Private = icon("private", c(6.5f, 14.5f, 3.5f), c(17.5f, 14.5f, 3.5f), "M10 14.5h4M3 13l2.5-6h3M21 13l-2.5-6h-3")
    val Check = icon("check", "M5 12.5l4.5 4.5L19 7.5")
    val Download = icon("download", "M12 4v11", "M7.5 10.5L12 15l4.5-4.5", "M5 19.5h14")
    val Settings = icon("settings", "M4 7h10M18 7h2M4 17h4M12 17h8", c(16f, 7f, 2f), c(10f, 17f, 2f))
    val Shield = icon("shield", "M12 3.5L5 6.5v5c0 4.4 3 7.6 7 9 4-1.4 7-4.6 7-9v-5z", "M9 12l2 2 4-4")
    val ShieldOff = icon("shield-off", "M12 3.5L5 6.5v5c0 4.4 3 7.6 7 9 4-1.4 7-4.6 7-9v-5z", "M9.5 9.5l5 5M14.5 9.5l-5 5")
    val Lock = icon("lock", rect(5.5f, 10.5f, 13f, 10f, 2.5f), "M8.5 10.5V8a3.5 3.5 0 0 1 7 0v2.5")
    val Warning = icon("warning", "M12 4L3 19.5h18z", "M12 10v4.5", "M12 17.2v.1")
    val Info = icon("info", c(12f, 12f, 8.5f), "M12 11v5.5", "M12 8v.1")
    val Share = icon("share", "M12 15V4", "M7.5 8.5L12 4l4.5 4.5", "M5.5 12.5v6a1.5 1.5 0 0 0 1.5 1.5h10a1.5 1.5 0 0 0 1.5-1.5v-6")
    val More = icon("more", c(12f, 5.5f, 0.6f), c(12f, 12f, 0.6f), c(12f, 18.5f, 0.6f), stroke = 2.6f)
    val Tabs = icon("tabs", rect(3.5f, 5f, 17f, 14f, 2.5f), "M3.5 9.5h17")
    val Find = icon("find", "M6 3.5h8l4 4v4", "M14 3.5v4h4", "M6 3.5v17h5", c(16f, 16.5f, 3f), "M18.2 18.7l2.3 2.3")
    val Desktop = icon("desktop", rect(3.5f, 4.5f, 17f, 11.5f, 2f), "M9 20h6M12 16v4")
    val TextSize = icon("text-size", "M4 18l4.5-11h1L14 18", "M5.7 14h6.6", "M15 18l2.7-6.5h.6L21 18", "M16 16h4")
    val Moon = icon("moon", "M20 13.2A8 8 0 1 1 10.8 4a6.2 6.2 0 0 0 9.2 9.2z")
    val Trash = icon("trash", "M4.5 7h15", "M9.5 7V4.5h5V7", "M6.5 7l1 13h9l1-13", "M10 11v5.5M14 11v5.5")
    val External = icon("external", "M14 4.5h5.5V10", "M19.5 4.5L11 13", "M18 14v4.5a1.5 1.5 0 0 1-1.5 1.5h-11A1.5 1.5 0 0 1 4 18.5v-11A1.5 1.5 0 0 1 5.5 6H10")
    val Copy = icon("copy", rect(8.5f, 8.5f, 11.5f, 11.5f, 2f), "M15.5 8.5V6a1.5 1.5 0 0 0-1.5-1.5H6A1.5 1.5 0 0 0 4.5 6v8A1.5 1.5 0 0 0 6 15.5h2.5")
    val ChevronRight = icon("chevron-right", "M9.5 6l6 6-6 6")
    val ChevronUp = icon("chevron-up", "M6 15l6-6 6 6")
    val ChevronDown = icon("chevron-down", "M6 9l6 6 6-6")
    val ArrowFill = icon("arrow-fill", "M7 17L17 7", "M8.5 7H17v8.5")
    val Home = icon("home", "M4 11l8-6.5 8 6.5", "M6 9.5v10h12v-10")
    val Camera = icon("camera", "M4 8.5a2 2 0 0 1 2-2h2l1.5-2h5L16 6.5h2a2 2 0 0 1 2 2V17a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2z", c(12f, 12.5f, 3.5f))
    val Mic = icon("mic", rect(9f, 3.5f, 6f, 11f, 3f), "M5.5 11.5a6.5 6.5 0 0 0 13 0", "M12 18v2.5")
    val Location = icon("location", "M12 21s6.5-5.6 6.5-11a6.5 6.5 0 0 0-13 0c0 5.4 6.5 11 6.5 11z", c(12f, 10f, 2.4f))
    val Film = icon("film", rect(3.5f, 5f, 17f, 14f, 2.5f), "M8 5v14M16 5v14M3.5 9.5H8M3.5 14.5H8M16 9.5h4.5M16 14.5h4.5")
    val File = icon("file", "M6 3.5h8l4 4v13H6z", "M14 3.5v4h4")
    val Folder = icon("folder", "M3.5 7a2 2 0 0 1 2-2h4l2 2.5h7a2 2 0 0 1 2 2V17a2 2 0 0 1-2 2h-13a2 2 0 0 1-2-2z")
    val Edit = icon("edit", "M4.5 19.5l1-4L15.5 5.5l3 3-10 10z", "M13.5 7.5l3 3")
    val Image = icon("image", rect(3.5f, 4.5f, 17f, 15f, 2.5f), c(9f, 9.5f, 1.6f), "M20.5 15.5l-5-5-9 9")
    val Link = icon("link", "M10 14a4 4 0 0 0 5.7 0l3-3a4 4 0 0 0-5.7-5.7l-1 1", "M14 10a4 4 0 0 0-5.7 0l-3 3a4 4 0 0 0 5.7 5.7l1-1")
    val Grid = icon("grid", rect(4f, 4f, 7f, 7f, 1.5f), rect(13f, 4f, 7f, 7f, 1.5f), rect(4f, 13f, 7f, 7f, 1.5f), rect(13f, 13f, 7f, 7f, 1.5f))
    val ListView = icon("list", "M8.5 6.5h11M8.5 12h11M8.5 17.5h11", "M4.5 6.5h.1M4.5 12h.1M4.5 17.5h.1")
    val User = icon("user", c(12f, 8.5f, 3.8f), "M4.5 20a7.5 7.5 0 0 1 15 0")
    val Browser = icon("browser", rect(3.5f, 4.5f, 17f, 15f, 2.5f), "M3.5 9h17", "M7 6.8h.1M9.5 6.8h.1")
}
