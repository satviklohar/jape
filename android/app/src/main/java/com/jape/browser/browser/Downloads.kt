package com.jape.browser.browser

import android.app.DownloadManager
import android.content.ContentValues
import android.content.Context
import android.net.Uri
import android.os.Build
import android.os.Environment
import android.provider.MediaStore
import android.util.Base64
import android.webkit.CookieManager
import android.webkit.MimeTypeMap
import androidx.core.net.toUri
import java.io.File

/** Downloads go through Android's DownloadManager (http/https) or straight to Downloads (data: URLs). */
object Downloads {
    fun needsStoragePermission() = Build.VERSION.SDK_INT < Build.VERSION_CODES.Q

    fun safeFileName(name: String): String {
        val cleaned = name.replace(Regex("[\\\\/:*?\"<>|\\u0000-\\u001f]"), "_").trim().trimStart('.')
        return cleaned.take(120).ifEmpty { "download" }
    }

    fun dataUrlFileName(url: String): String {
        val mime = url.removePrefix("data:").substringBefore(',').substringBefore(';').ifEmpty { "text/plain" }
        val ext = MimeTypeMap.getSingleton().getExtensionFromMimeType(mime) ?: "bin"
        return "download.$ext"
    }

    fun start(context: Context, r: DownloadRequest, cookies: CookieManager): Result<Long> = try {
        if (r.url.startsWith("data:", ignoreCase = true)) saveDataUrl(context, r) else enqueue(context, r, cookies)
    } catch (e: Exception) {
        Result.failure(Exception("Couldn't start the download: ${e.message ?: "unknown error"}"))
    }

    private fun enqueue(context: Context, r: DownloadRequest, cookies: CookieManager): Result<Long> {
        val dm = context.getSystemService(Context.DOWNLOAD_SERVICE) as DownloadManager
        val req = DownloadManager.Request(r.url.toUri()).apply {
            cookies.getCookie(r.url)?.let { addRequestHeader("Cookie", it) }
            if (r.userAgent.isNotEmpty()) addRequestHeader("User-Agent", r.userAgent)
            if (r.pageUrl.startsWith("https://") && r.url.startsWith("https://")) addRequestHeader("Referer", r.pageUrl)
            r.mimeType?.takeIf { it.isNotBlank() }?.let { setMimeType(it) }
            setTitle(r.fileName)
            setDescription(r.url.toUri().host ?: "")
            setNotificationVisibility(DownloadManager.Request.VISIBILITY_VISIBLE_NOTIFY_COMPLETED)
            setDestinationInExternalPublicDir(Environment.DIRECTORY_DOWNLOADS, r.fileName)
        }
        return Result.success(dm.enqueue(req))
    }

    private fun saveDataUrl(context: Context, r: DownloadRequest): Result<Long> {
        val header = r.url.substringBefore(',')
        val payload = r.url.substringAfter(',', "")
        val bytes = if (header.endsWith(";base64", ignoreCase = true)) Base64.decode(payload, Base64.DEFAULT) else Uri.decode(payload).toByteArray()
        val mime = header.removePrefix("data:").substringBefore(';').ifEmpty { "application/octet-stream" }
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
            val values = ContentValues().apply {
                put(MediaStore.Downloads.DISPLAY_NAME, r.fileName)
                put(MediaStore.Downloads.MIME_TYPE, mime)
                put(MediaStore.Downloads.IS_PENDING, 1)
            }
            val resolver = context.contentResolver
            val uri = resolver.insert(MediaStore.Downloads.EXTERNAL_CONTENT_URI, values) ?: return Result.failure(Exception("Couldn't create the file."))
            resolver.openOutputStream(uri)?.use { it.write(bytes) }
            values.clear()
            values.put(MediaStore.Downloads.IS_PENDING, 0)
            resolver.update(uri, values, null, null)
        } else {
            @Suppress("DEPRECATION")
            val dir = Environment.getExternalStoragePublicDirectory(Environment.DIRECTORY_DOWNLOADS)
            dir.mkdirs()
            var file = File(dir, r.fileName)
            var n = 1
            while (file.exists()) file = File(dir, r.fileName.substringBeforeLast('.') + " (${n++})." + r.fileName.substringAfterLast('.', "bin"))
            file.writeBytes(bytes)
        }
        return Result.success(-1)
    }
}
