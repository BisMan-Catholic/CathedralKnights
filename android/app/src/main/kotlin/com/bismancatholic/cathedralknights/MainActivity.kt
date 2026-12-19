package com.bismancatholic.cathedralknights

import android.Manifest
import android.content.Intent
import android.content.pm.PackageManager
import android.os.Build
import android.os.Bundle
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import androidx.activity.enableEdgeToEdge
import androidx.activity.result.contract.ActivityResultContracts
import androidx.core.content.ContextCompat
import androidx.lifecycle.lifecycleScope
import com.bismancatholic.cathedralknights.core.AppLink
import com.bismancatholic.cathedralknights.ui.AppScreen
import com.bismancatholic.cathedralknights.ui.CathedralKnightsTheme
import kotlinx.coroutines.launch

class MainActivity : ComponentActivity() {
    private val askNotifications = registerForActivityResult(ActivityResultContracts.RequestPermission()) { }
    private var storeScreenshotMode = false

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        enableEdgeToEdge()
        val model = appModel
        storeScreenshotMode = BuildConfig.DEBUG && intent.getBooleanExtra(EXTRA_STORE_SCREENSHOTS, false)
        if (storeScreenshotMode) model.loadStoreScreenshotData()
        handle(intent)
        setContent { CathedralKnightsTheme { AppScreen(model) } }

        // Reminders and council messages are notifications; Android 13 and later ask first.
        if (!storeScreenshotMode && Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU &&
            ContextCompat.checkSelfPermission(this, Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED
        ) {
            askNotifications.launch(Manifest.permission.POST_NOTIFICATIONS)
        }
    }

    override fun onStart() {
        super.onStart()
        if (!storeScreenshotMode) lifecycleScope.launch { appModel.refreshAll() }
    }

    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        handle(intent)
    }

    /** Opens the tab a widget, notification or council web page link points to. */
    private fun handle(intent: Intent?) {
        if (intent?.action != Intent.ACTION_VIEW) return
        AppLink.parse(intent.dataString)?.let(appModel::open)
    }

    companion object {
        const val EXTRA_STORE_SCREENSHOTS = "com.bismancatholic.cathedralknights.STORE_SCREENSHOTS"
    }
}
