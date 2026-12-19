package com.bismancatholic.cathedralknights.ui

import android.annotation.SuppressLint
import android.graphics.Bitmap
import android.webkit.CookieManager
import android.webkit.WebResourceError
import android.webkit.WebResourceRequest
import android.webkit.WebStorage
import android.webkit.WebView
import android.webkit.WebViewClient
import androidx.activity.compose.BackHandler
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.padding
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.filled.ArrowBack
import androidx.compose.material.icons.filled.Refresh
import androidx.compose.material3.Button
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Scaffold
import androidx.compose.material3.Text
import androidx.compose.material3.TopAppBar
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import androidx.compose.ui.viewinterop.AndroidView
import com.bismancatholic.cathedralknights.AppState
import com.bismancatholic.cathedralknights.core.ResourcesLinkPolicy

private const val DEFAULT_RESOURCES = "https://cathedralknights.church/resources"

/**
 * Catholic Resources tab: the council website's resources page, shown in a web view because most of it is feeds and
 * players embedded from other sites. Links within the council's site stay in the tab (with Back); links to other
 * sites open in a browser tab over it, and mail or phone links go to their apps. Nothing is kept between launches.
 */
@OptIn(ExperimentalMaterial3Api::class)
@SuppressLint("SetJavaScriptEnabled")
@Composable
fun ResourcesScreen(state: AppState) {
    val context = LocalContext.current
    // The server can point the tab somewhere else; older servers don't send it.
    val home = state.config?.links?.resources ?: DEFAULT_RESOURCES
    var loaded by remember(home) { mutableStateOf(false) }
    var error by remember(home) { mutableStateOf<String?>(null) }
    var canGoBack by remember(home) { mutableStateOf(false) }

    val webView = remember(home) {
        WebView(context).apply {
            settings.javaScriptEnabled = true
            settings.domStorageEnabled = true
            settings.mediaPlaybackRequiresUserGesture = true
            webViewClient = object : WebViewClient() {
                override fun shouldOverrideUrlLoading(view: WebView, request: WebResourceRequest): Boolean {
                    val url = request.url.toString()
                    return when (val action = ResourcesLinkPolicy.action(url, home, request.isForMainFrame, request.hasGesture())) {
                        ResourcesLinkPolicy.Action.Load -> false
                        ResourcesLinkPolicy.Action.Ignore -> true
                        is ResourcesLinkPolicy.Action.OpenInBrowser -> { context.openInApp(action.url); true }
                        is ResourcesLinkPolicy.Action.OpenOutside -> { context.openOutside(action.url); true }
                    }
                }

                override fun onPageStarted(view: WebView, url: String?, favicon: Bitmap?) {
                    canGoBack = view.canGoBack()
                }

                override fun onPageFinished(view: WebView, url: String?) {
                    loaded = true
                    canGoBack = view.canGoBack()
                }

                override fun onReceivedError(view: WebView, request: WebResourceRequest, err: WebResourceError) {
                    if (request.isForMainFrame) error = "Check your connection and try again."
                }
            }
            loadUrl(home)
        }
    }

    DisposableEffect(webView) {
        onDispose {
            webView.destroy()
            CookieManager.getInstance().removeAllCookies(null)
            WebStorage.getInstance().deleteAllData()
        }
    }

    BackHandler(enabled = canGoBack) { webView.goBack() }

    Scaffold(
        topBar = {
            TopAppBar(
                title = { Text("Catholic Resources") },
                navigationIcon = {
                    if (canGoBack) IconButton(onClick = { webView.goBack() }) {
                        Icon(Icons.AutoMirrored.Filled.ArrowBack, contentDescription = "Back")
                    }
                },
                actions = {
                    IconButton(onClick = { error = null; webView.reload() }) { Icon(Icons.Filled.Refresh, contentDescription = "Reload") }
                },
            )
        },
    ) { padding ->
        Box(Modifier.padding(padding).fillMaxSize()) {
            AndroidView(factory = { webView }, modifier = Modifier.fillMaxSize())
            val message = error
            if (message != null) {
                Column(
                    Modifier.fillMaxSize().background(MaterialTheme.colorScheme.background).padding(32.dp),
                    horizontalAlignment = Alignment.CenterHorizontally,
                    verticalArrangement = Arrangement.spacedBy(12.dp, Alignment.CenterVertically),
                ) {
                    Text("Couldn't Load Catholic Resources", style = MaterialTheme.typography.titleMedium, textAlign = TextAlign.Center)
                    Text(message, color = MaterialTheme.colorScheme.onSurfaceVariant, textAlign = TextAlign.Center)
                    Button(onClick = { error = null; if (webView.url == null) webView.loadUrl(home) else webView.reload() }) { Text("Try Again") }
                }
            } else if (!loaded) {
                Box(Modifier.fillMaxSize().background(MaterialTheme.colorScheme.background), contentAlignment = Alignment.Center) {
                    CircularProgressIndicator()
                }
            }
        }
    }
}
