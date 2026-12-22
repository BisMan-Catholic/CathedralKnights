package com.bismancatholic.cathedralknights.ui

import android.net.Uri
import android.os.Build
import androidx.compose.foundation.Image
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.text.selection.SelectionContainer
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.filled.HelpOutline
import androidx.compose.material.icons.filled.AutoAwesome
import androidx.compose.material.icons.filled.BugReport
import androidx.compose.material.icons.filled.Code
import androidx.compose.material.icons.filled.PrivacyTip
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import com.bismancatholic.cathedralknights.AppState
import com.bismancatholic.cathedralknights.BuildConfig
import com.bismancatholic.cathedralknights.R

private const val REPO = "https://github.com/BisMan-Catholic/CathedralKnights"

/**
 * About tab: the installed version and build, help links and the privacy policy, like the iPhone app's About tab
 * and the About screens in the council's family apps.
 */
@Composable
fun AboutScreen(state: AppState) {
    val context = LocalContext.current
    val version = BuildConfig.VERSION_NAME
    val build = BuildConfig.VERSION_CODE.toString()
    val system = "Android ${Build.VERSION.RELEASE}"
    val server = Uri.parse(BuildConfig.API_BASE_URL).host ?: BuildConfig.API_BASE_URL
    val privacy = state.config?.links?.privacy ?: (BuildConfig.API_BASE_URL.trimEnd('/') + "/privacy")
    // Prefills a GitHub issue with the version, so reports say which build they're about.
    val feedback = "$REPO/issues/new?body=" + Uri.encode("\n\n---\nCathedral Knights $version ($build), $system")

    Column(
        Modifier.fillMaxSize().verticalScroll(rememberScrollState()).padding(16.dp),
        verticalArrangement = Arrangement.spacedBy(18.dp),
    ) {
        Column(Modifier.fillMaxWidth().padding(vertical = 8.dp), horizontalAlignment = Alignment.CenterHorizontally) {
            Image(painterResource(R.drawable.emblem_council), contentDescription = null, modifier = Modifier.size(88.dp))
            Text("Cathedral Knights", style = MaterialTheme.typography.titleLarge, fontWeight = FontWeight.Bold)
            SelectionContainer {
                Text("Version $version ($build)", style = MaterialTheme.typography.bodyMedium, color = MaterialTheme.colorScheme.onSurfaceVariant)
            }
            Text(
                "The Knights of Columbus Council 6540 app.",
                style = MaterialTheme.typography.bodySmall,
                color = MaterialTheme.colorScheme.onSurfaceVariant,
                textAlign = TextAlign.Center,
            )
        }

        Section("This Device") {
            Column(verticalArrangement = Arrangement.spacedBy(10.dp)) {
                Fact("Version", version)
                Fact("Build", build)
                Fact("Member", if (state.signedIn) "Signed in" else "Not signed in")
                Fact("Server", server)
                Fact("System", system)
            }
        }

        Section("Help & Feedback") {
            Column(verticalArrangement = Arrangement.spacedBy(10.dp)) {
                LinkTile("How to Use Cathedral Knights", Icons.AutoMirrored.Filled.HelpOutline, Modifier.fillMaxWidth()) {
                    context.openInApp("$REPO#getting-started")
                }
                LinkTile("What's New", Icons.Filled.AutoAwesome, Modifier.fillMaxWidth()) { context.openInApp("$REPO/releases") }
                LinkTile("Report a Problem or Suggest an Idea", Icons.Filled.BugReport, Modifier.fillMaxWidth()) {
                    context.openInApp(feedback)
                }
                Note("Problem reports are public, so please leave out member numbers and other personal details.")
            }
        }

        Section("Privacy") {
            Column(verticalArrangement = Arrangement.spacedBy(10.dp)) {
                LinkTile("Privacy Policy", Icons.Filled.PrivacyTip, Modifier.fillMaxWidth()) { context.openInApp(privacy) }
                LinkTile("Source Code", Icons.Filled.Code, Modifier.fillMaxWidth()) { context.openInApp(REPO) }
                Note("Cathedral Knights has no ads, analytics or tracking. Your membership card and dues come from the council's own server, and event reminders stay on this phone.")
            }
        }

        Section("About the App") {
            Text(
                "Cathedral Knights brings the council's calendar, officers' messages, news, membership cards and dues together for Brother Knights, their families and men thinking about joining.",
                style = MaterialTheme.typography.bodyMedium,
            )
        }

        Note("Made for Knights of Columbus Council 6540 · Free, with no in-app purchases")
    }
}

@Composable
private fun Fact(label: String, value: String) {
    Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween) {
        Text(label, style = MaterialTheme.typography.bodyMedium, color = MaterialTheme.colorScheme.onSurfaceVariant)
        Text(value, style = MaterialTheme.typography.bodyMedium, textAlign = TextAlign.End, modifier = Modifier.padding(start = 12.dp))
    }
}
