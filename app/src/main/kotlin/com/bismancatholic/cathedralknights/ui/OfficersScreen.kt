package com.bismancatholic.cathedralknights.ui

import android.annotation.SuppressLint
import android.graphics.Bitmap
import android.net.Uri
import android.webkit.CookieManager
import android.webkit.WebChromeClient
import android.webkit.WebResourceError
import android.webkit.WebResourceRequest
import android.webkit.WebView
import android.webkit.WebViewClient
import androidx.activity.compose.BackHandler
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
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
import androidx.compose.material3.SnackbarHost
import androidx.compose.material3.SnackbarHostState
import androidx.compose.material3.Text
import androidx.compose.material3.TopAppBar
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import androidx.compose.ui.viewinterop.AndroidView
import androidx.webkit.WebSettingsCompat
import androidx.webkit.WebViewCompat
import androidx.webkit.WebViewFeature
import com.bismancatholic.cathedralknights.BuildConfig
import com.bismancatholic.cathedralknights.core.ApiClient
import com.bismancatholic.cathedralknights.core.OfficersLinkPolicy
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import okhttp3.Request

/**
 * The web view's own profile, so its cookies are kept apart from the Resources tab's, which are cleared each time
 * the member leaves that tab. Never renamed, or officers would be signed out once.
 */
private const val OFFICERS_PROFILE = "officers"

/** A file the dashboard sent to save, like Download CSV or a backup, waiting for the officer to pick where. */
private class PendingDownload(val name: String, val bytes: ByteArray)

/**
 * Officers tab: the council's officer pages on the server (/admin), shown only to members the roster marks as
 * officers.
 *
 * Being an officer on the roster only shows the tab. The page still asks for his own officer account, with its
 * passkey or code, exactly as in a browser; the app's member sign-in grants nothing there. It remembers him like a
 * browser would until the server signs him out after being left idle.
 */
@OptIn(ExperimentalMaterial3Api::class)
@SuppressLint("SetJavaScriptEnabled")
@Composable
fun OfficersScreen() {
    val context = LocalContext.current
    val scope = rememberCoroutineScope()
    val snackbar = remember { SnackbarHostState() }
    val home = BuildConfig.API_BASE_URL.trimEnd('/') + "/admin"
    var loaded by remember { mutableStateOf(false) }
    var error by remember { mutableStateOf<String?>(null) }
    var canGoBack by remember { mutableStateOf(false) }
    var pending by remember { mutableStateOf<PendingDownload?>(null) }

    // Download CSV and backups: he picks where to save the file, as with Save to Files on iPhone.
    val save = rememberLauncherForActivityResult(ActivityResultContracts.CreateDocument("text/csv")) { uri: Uri? ->
        val file = pending ?: return@rememberLauncherForActivityResult
        pending = null
        if (uri == null) return@rememberLauncherForActivityResult
        scope.launch {
            val saved = withContext(Dispatchers.IO) {
                runCatching { context.contentResolver.openOutputStream(uri)?.use { it.write(file.bytes) } != null }.getOrDefault(false)
            }
            snackbar.showSnackbar(if (saved) "Saved ${file.name}" else "Couldn't save ${file.name}")
        }
    }

    val webView = remember {
        WebView(context).apply {
            // Must come before anything else is done with the web view. Without it (a WebView older than 2024),
            // leaving Resources also signs him out here.
            if (WebViewFeature.isFeatureSupported(WebViewFeature.MULTI_PROFILE)) {
                WebViewCompat.setProfile(this, OFFICERS_PROFILE)
            }
            settings.javaScriptEnabled = true
            settings.domStorageEnabled = true
            // Passkeys, on Android 14 and later with a current WebView. The server's assetlinks.json links the app
            // to the council's site so the phone offers his passkey and saved password here.
            if (WebViewFeature.isFeatureSupported(WebViewFeature.WEB_AUTHENTICATION)) {
                WebSettingsCompat.setWebAuthenticationSupport(settings, WebSettingsCompat.WEB_AUTHENTICATION_SUPPORT_FOR_APP)
            }
            // The page asks before some changes ("Mark him inactive?"). A web view without a chrome client answers no
            // without showing the question.
            webChromeClient = WebChromeClient()
            webViewClient = object : WebViewClient() {
                override fun shouldOverrideUrlLoading(view: WebView, request: WebResourceRequest): Boolean {
                    val url = request.url.toString()
                    return when (val action = OfficersLinkPolicy.action(url, home, request.hasGesture())) {
                        OfficersLinkPolicy.Action.Load -> false
                        OfficersLinkPolicy.Action.Ignore -> true
                        is OfficersLinkPolicy.Action.OpenOutside -> { context.openOutside(action.url); true }
                    }
                }

                override fun onPageStarted(view: WebView, url: String?, favicon: Bitmap?) {
                    canGoBack = view.canGoBack()
                }

                override fun onPageFinished(view: WebView, url: String?) {
                    loaded = true
                    error = null
                    canGoBack = view.canGoBack()
                }

                override fun onReceivedError(view: WebView, request: WebResourceRequest, err: WebResourceError) {
                    if (request.isForMainFrame && !loaded) error = "Check your connection and try again."
                }
            }
            // The roster file and backups are fetched here, with his sign-in, rather than in a browser, where he
            // isn't signed in.
            setDownloadListener { url, userAgent, contentDisposition, _, _ ->
                val name = OfficersLinkPolicy.fileName(contentDisposition, url)
                if (!OfficersLinkPolicy.staysInTab(url, home) || !url.startsWith("https://")) {
                    scope.launch { snackbar.showSnackbar("Couldn't download $name") }
                    return@setDownloadListener
                }
                val cookies = cookieManager(this).getCookie(url)
                scope.launch {
                    val bytes = withContext(Dispatchers.IO) { fetch(url, cookies, userAgent) }
                    if (bytes == null) {
                        snackbar.showSnackbar("Couldn't download $name")
                    } else {
                        pending = PendingDownload(name, bytes)
                        save.launch(name)
                    }
                }
            }
            loadUrl(home)
        }
    }

    DisposableEffect(webView) {
        onDispose {
            // Keeps the sign-in on disk for next time, as a browser does.
            cookieManager(webView).flush()
            webView.destroy()
        }
    }

    BackHandler(enabled = canGoBack) { webView.goBack() }

    Scaffold(
        topBar = {
            TopAppBar(
                title = { Text("Officers") },
                navigationIcon = {
                    if (canGoBack) IconButton(onClick = { webView.goBack() }) {
                        Icon(Icons.AutoMirrored.Filled.ArrowBack, contentDescription = "Back")
                    }
                },
                actions = {
                    IconButton(onClick = { error = null; if (webView.url == null) webView.loadUrl(home) else webView.reload() }) {
                        Icon(Icons.Filled.Refresh, contentDescription = "Reload")
                    }
                },
            )
        },
        snackbarHost = { SnackbarHost(snackbar) },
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
                    Text("Couldn't Open the Officers Page", style = MaterialTheme.typography.titleMedium, textAlign = TextAlign.Center)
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

/** The cookies of the tab's own profile, or the app's shared ones on a WebView without profiles. */
private fun cookieManager(webView: WebView): CookieManager =
    if (WebViewFeature.isFeatureSupported(WebViewFeature.MULTI_PROFILE)) {
        WebViewCompat.getProfile(webView).cookieManager
    } else {
        CookieManager.getInstance()
    }

/** Downloads a file of the council's server with the officer's sign-in. Null when it fails. */
private fun fetch(url: String, cookies: String?, userAgent: String?): ByteArray? = runCatching {
    val request = Request.Builder().url(url).apply {
        cookies?.let { header("Cookie", it) }
        userAgent?.let { header("User-Agent", it) }
    }.build()
    ApiClient.defaultHttp.newCall(request).execute().use { response ->
        if (response.isSuccessful) response.body.bytes() else null
    }
}.getOrNull()
