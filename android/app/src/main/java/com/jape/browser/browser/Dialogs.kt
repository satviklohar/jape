package com.jape.browser.browser

import android.content.Intent

/** Dialogs and sheets the browser can show; at most one at a time. */
sealed interface BrowserDialog {
    /** A site asks for camera, microphone, location or protected media. */
    data class Permission(
        val origin: String,
        val kinds: List<PermissionKind>,
        val isPrivate: Boolean,
        val token: Any,
        val onDecision: (allow: Boolean, remember: Boolean) -> Unit,
    ) : BrowserDialog

    /** A link wants to open another app (tel:, mailto:, intent://, market://…). */
    data class ExternalApp(
        val tab: BrowserTab,
        val description: String,
        val intent: Intent,
        val fallbackUrl: String?,
    ) : BrowserDialog

    data class Download(val request: DownloadRequest) : BrowserDialog

    /** Long-press on a link or image. */
    data class LinkMenu(val tab: BrowserTab, val linkUrl: String?, val imageUrl: String?, val linkText: String?) : BrowserDialog

    data class ConfirmCloseAll(val private: Boolean) : BrowserDialog

    /** Tab groups: move a tab, start a new group, rename or ungroup one. */
    data class MoveToGroup(val tab: BrowserTab) : BrowserDialog
    data object NewGroup : BrowserDialog
    data class EditGroup(val name: String) : BrowserDialog

    data object ClearData : BrowserDialog

    data object SiteInfo : BrowserDialog

    data object Menu : BrowserDialog
}

/** Full-screen pages opened over the browser. */
sealed interface Screen {
    data object Bookmarks : Screen
    data object History : Screen
    data object Downloads : Screen
    data object Settings : Screen
    data object SearchEngine : Screen
    data object Shortcuts : Screen
    data object SitePermissions : Screen
    data object BlockingExceptions : Screen
    data object About : Screen
    data object Licences : Screen
    data object PrivacyPolicy : Screen
}

data class DownloadRequest(
    val url: String,
    val userAgent: String,
    val contentDisposition: String?,
    val mimeType: String?,
    val contentLength: Long,
    val fileName: String,
    val isPrivate: Boolean,
    val pageUrl: String,
)

data class FindState(val query: String = "", val active: Int = 0, val total: Int = 0, val done: Boolean = true)
