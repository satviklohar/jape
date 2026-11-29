package com.jape.browser

import android.app.Activity
import android.app.role.RoleManager
import android.content.ActivityNotFoundException
import android.content.Intent
import android.content.pm.PackageManager
import android.content.res.Configuration
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.provider.Settings
import android.view.WindowManager
import androidx.activity.ComponentActivity
import androidx.activity.SystemBarStyle
import androidx.activity.compose.setContent
import androidx.activity.enableEdgeToEdge
import androidx.activity.result.ActivityResultLauncher
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.core.net.toUri
import androidx.core.view.WindowCompat
import androidx.core.view.WindowInsetsCompat
import androidx.core.view.WindowInsetsControllerCompat
import com.jape.browser.browser.BrowserController
import com.jape.browser.browser.FilePicker
import com.jape.browser.ui.BrowserApp
import com.jape.browser.ui.theme.JapeTheme

/** Jape's only activity. Handles its own configuration changes so open pages survive rotation. */
class MainActivity : ComponentActivity() {
    lateinit var browser: BrowserController
        private set

    var isDefaultBrowser by mutableStateOf(false)
        private set

    private var permissionCallback: ((Map<String, Boolean>) -> Unit)? = null
    private var fileCallback: ((Array<Uri>?) -> Unit)? = null

    private lateinit var permissionLauncher: ActivityResultLauncher<Array<String>>
    private lateinit var fileLauncher: ActivityResultLauncher<Intent>
    private lateinit var roleLauncher: ActivityResultLauncher<Intent>

    override fun onCreate(savedInstanceState: Bundle?) {
        enableEdgeToEdge(
            statusBarStyle = SystemBarStyle.auto(android.graphics.Color.TRANSPARENT, android.graphics.Color.TRANSPARENT),
            navigationBarStyle = SystemBarStyle.auto(android.graphics.Color.TRANSPARENT, android.graphics.Color.TRANSPARENT),
        )
        super.onCreate(savedInstanceState)

        permissionLauncher = registerForActivityResult(ActivityResultContracts.RequestMultiplePermissions()) { result ->
            permissionCallback?.invoke(result)
            permissionCallback = null
        }
        fileLauncher = registerForActivityResult(ActivityResultContracts.StartActivityForResult()) { result ->
            fileCallback?.invoke(if (result.resultCode == Activity.RESULT_OK) FilePicker.parseResult(result.data) else null)
            fileCallback = null
        }
        roleLauncher = registerForActivityResult(ActivityResultContracts.StartActivityForResult()) { result ->
            refreshDefaultBrowser()
            // Some phones don't show the role dialog (or the user dismissed it before): offer Settings.
            if (result.resultCode != Activity.RESULT_OK && !isDefaultBrowser) openDefaultAppsSettings()
        }

        browser = BrowserController(this)
        browser.loadPermissionCache()
        browser.start(if (savedInstanceState == null) intent else null)

        setContent {
            JapeTheme {
                BrowserApp(browser)
            }
        }
    }

    override fun onConfigurationChanged(newConfig: Configuration) {
        super.onConfigurationChanged(newConfig)
        // Light/dark switched without recreating the activity: update the system bar icons.
        enableEdgeToEdge(
            statusBarStyle = SystemBarStyle.auto(android.graphics.Color.TRANSPARENT, android.graphics.Color.TRANSPARENT),
            navigationBarStyle = SystemBarStyle.auto(android.graphics.Color.TRANSPARENT, android.graphics.Color.TRANSPARENT),
        )
    }

    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        browser.onNewIntent(intent)
    }

    override fun onStart() {
        super.onStart()
        browser.onStart()
    }

    override fun onResume() {
        super.onResume()
        refreshDefaultBrowser()
    }

    override fun onStop() {
        browser.onStop()
        super.onStop()
    }

    override fun onDestroy() {
        browser.onDestroy()
        super.onDestroy()
    }

    fun isDarkTheme(): Boolean =
        (resources.configuration.uiMode and Configuration.UI_MODE_NIGHT_MASK) == Configuration.UI_MODE_NIGHT_YES

    // ------------------------------------------------------------ helpers used by the browser

    fun requestAndroidPermissions(permissions: List<String>, onResult: (Map<String, Boolean>) -> Unit) {
        permissionCallback?.invoke(emptyMap())
        permissionCallback = onResult
        permissionLauncher.launch(permissions.toTypedArray())
    }

    /** Opens the system file picker; false when no app can pick files. */
    fun pickFiles(intent: Intent, onResult: (Array<Uri>?) -> Unit): Boolean {
        fileCallback?.invoke(null)
        fileCallback = onResult
        return try {
            fileLauncher.launch(intent)
            true
        } catch (e: ActivityNotFoundException) {
            fileCallback = null
            false
        }
    }

    fun openAppSettings() {
        startSafely(Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS, Uri.fromParts("package", packageName, null)))
    }

    /** Hides the status and navigation bars for fullscreen video. */
    fun setFullscreenMode(on: Boolean) {
        val controller = WindowCompat.getInsetsController(window, window.decorView)
        if (on) {
            controller.systemBarsBehavior = WindowInsetsControllerCompat.BEHAVIOR_SHOW_TRANSIENT_BARS_BY_SWIPE
            controller.hide(WindowInsetsCompat.Type.systemBars())
            window.addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
        } else {
            controller.show(WindowInsetsCompat.Type.systemBars())
            window.clearFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
        }
    }

    /** Keeps private tabs out of screenshots, screen recordings and the recent-apps preview. */
    fun setSecure(secure: Boolean) {
        if (secure) window.addFlags(WindowManager.LayoutParams.FLAG_SECURE) else window.clearFlags(WindowManager.LayoutParams.FLAG_SECURE)
    }

    fun refreshDefaultBrowser() {
        isDefaultBrowser = checkDefaultBrowser()
    }

    private fun checkDefaultBrowser(): Boolean {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
            val rm = getSystemService(RoleManager::class.java)
            if (rm != null && rm.isRoleAvailable(RoleManager.ROLE_BROWSER)) return rm.isRoleHeld(RoleManager.ROLE_BROWSER)
        }
        val info = packageManager.resolveActivity(Intent(Intent.ACTION_VIEW, "https://example.com".toUri()), PackageManager.MATCH_DEFAULT_ONLY)
        return info?.activityInfo?.packageName == packageName
    }

    /** Asks Android to make Jape the default browser (the system "default browser app" prompt). */
    fun requestDefaultBrowser() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
            val rm = getSystemService(RoleManager::class.java)
            if (rm != null && rm.isRoleAvailable(RoleManager.ROLE_BROWSER) && !rm.isRoleHeld(RoleManager.ROLE_BROWSER)) {
                try {
                    roleLauncher.launch(rm.createRequestRoleIntent(RoleManager.ROLE_BROWSER))
                    return
                } catch (e: ActivityNotFoundException) {
                    // Fall through to Settings.
                }
            }
        }
        openDefaultAppsSettings()
    }

    private fun openDefaultAppsSettings() {
        if (!startSafely(Intent(Settings.ACTION_MANAGE_DEFAULT_APPS_SETTINGS))) startSafely(Intent(Settings.ACTION_SETTINGS))
    }

    fun startSafely(intent: Intent): Boolean = try {
        startActivity(intent)
        true
    } catch (e: ActivityNotFoundException) {
        false
    }
}
