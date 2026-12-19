package com.bismancatholic.cathedralknights.ui

import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.Apps
import androidx.compose.material.icons.filled.Badge
import androidx.compose.material.icons.filled.CalendarMonth
import androidx.compose.material.icons.filled.CreditCard
import androidx.compose.material.icons.filled.Error
import androidx.compose.material.icons.filled.Favorite
import androidx.compose.material.icons.filled.Groups
import androidx.compose.material.icons.filled.Mail
import androidx.compose.material.icons.filled.PanTool
import androidx.compose.material.icons.filled.PrivacyTip
import androidx.compose.material.icons.filled.SelfImprovement
import androidx.compose.material.icons.filled.WifiOff
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.material3.pulltorefresh.PullToRefreshBox
import androidx.compose.runtime.Composable
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import com.bismancatholic.cathedralknights.AppModel
import com.bismancatholic.cathedralknights.AppState
import com.bismancatholic.cathedralknights.BuildConfig
import com.bismancatholic.cathedralknights.core.AppTab
import com.bismancatholic.cathedralknights.core.CalendarEvent
import com.bismancatholic.cathedralknights.core.MemberProfile
import kotlinx.coroutines.launch

@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun HomeScreen(state: AppState, model: AppModel, onEvent: (CalendarEvent) -> Unit) {
    val context = LocalContext.current
    val scope = rememberCoroutineScope()
    val links = state.config?.links

    PullToRefreshBox(isRefreshing = state.isRefreshing, onRefresh = { scope.launch { model.refreshAll() } }, modifier = Modifier.fillMaxSize()) {
        Column(
            Modifier.fillMaxSize().verticalScroll(rememberScrollState()).padding(16.dp),
            verticalArrangement = Arrangement.spacedBy(18.dp),
        ) {
            val greeting = state.member?.takeIf { state.signedIn }?.let { "Vivat Jesus, ${it.firstName}!" } ?: "Cathedral Knights"
            CouncilBanner(greeting, "Knights of Columbus · Council ${state.config?.council?.number ?: "6540"}")

            state.joinableMeeting?.let { meeting ->
                meeting.meetingUrl?.let { url -> TapToJoinCard(meeting) { context.openOutside(url) } }
            }

            val member = state.member
            if (member != null && state.signedIn && (!member.duesCurrent || state.duesMessage != null)) {
                DuesReminderCard(member, state.duesMessage) { links?.dues?.let(context::openInApp) }
            }

            state.nextEvent?.let { next ->
                Section("Next up") { EventRow(next, showDate = true, remind = state.reminderPrefs.wants(next)) { onEvent(next) } }
            }

            state.messages.firstOrNull()?.let { message ->
                Section("From the Council") {
                    Column(Modifier.fillMaxWidth().clickable { model.focusMessage(message.id) }) {
                        Text(message.title, style = MaterialTheme.typography.titleSmall, fontWeight = FontWeight.SemiBold)
                        Text(message.body, style = MaterialTheme.typography.bodyMedium, color = MaterialTheme.colorScheme.onSurfaceVariant, maxLines = 3)
                    }
                }
            }

            Section("Quick links") {
                val items: List<Triple<String, ImageVector, () -> Unit>> = listOf(
                    Triple("My Card", Icons.Filled.Badge) { model.select(AppTab.CARD) },
                    Triple("Pay Dues", Icons.Filled.CreditCard) { links?.dues?.let(context::openInApp) },
                    Triple("Subscribe to Calendar", Icons.Filled.CalendarMonth) {
                        links?.calendarSubscribe?.let { context.openOutside(calendarSubscribeUrl(it)) }
                    },
                    Triple("Volunteer", Icons.Filled.PanTool) { links?.volunteer?.let(context::openInApp) },
                    Triple("Prayer Requests", Icons.Filled.SelfImprovement) { links?.prayerRequests?.let(context::openInApp) },
                    Triple("Men's Groups", Icons.Filled.Groups) { links?.groups?.let(context::openInApp) },
                    Triple("Donate", Icons.Filled.Favorite) { links?.donate?.let(context::openInApp) },
                    Triple("Contact Us", Icons.Filled.Mail) { links?.contact?.let(context::openInApp) },
                    Triple("Arrange Tabs", Icons.Filled.Apps) { model.showTabEditor(true) },
                    Triple("Privacy Policy", Icons.Filled.PrivacyTip) {
                        context.openInApp(links?.privacy ?: BuildConfig.API_BASE_URL.trimEnd('/') + "/privacy")
                    },
                )
                Column(verticalArrangement = Arrangement.spacedBy(10.dp)) {
                    items.chunked(2).forEach { pair ->
                        Row(horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                            pair.forEach { (title, icon, action) -> LinkTile(title, icon, Modifier.weight(1f), action) }
                            if (pair.size == 1) Spacer(Modifier.weight(1f))
                        }
                    }
                }
            }

            state.lastError?.let { error ->
                Row(verticalAlignment = Alignment.CenterVertically) {
                    Icon(Icons.Filled.WifiOff, contentDescription = null, tint = MaterialTheme.colorScheme.onSurfaceVariant)
                    Spacer(Modifier.width(6.dp))
                    Text(error, style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
                }
            }
        }
    }
}

@Composable
fun DuesReminderCard(member: MemberProfile, message: String?, onPay: () -> Unit) {
    Column(
        Modifier.fillMaxWidth().clip(RoundedCornerShape(14.dp)).background(Brand.red.copy(alpha = 0.08f)).padding(14.dp),
        verticalArrangement = Arrangement.spacedBy(8.dp),
    ) {
        Row(verticalAlignment = Alignment.CenterVertically) {
            Icon(Icons.Filled.Error, contentDescription = null, tint = Brand.red)
            Spacer(Modifier.width(6.dp))
            Text("Dues reminder", style = MaterialTheme.typography.titleSmall, fontWeight = FontWeight.Bold, color = Brand.red)
        }
        Text(message ?: "Your card shows dues paid through ${member.duesPaidThrough}.", style = MaterialTheme.typography.bodyMedium)
        Button(onClick = onPay, colors = ButtonDefaults.buttonColors(containerColor = Brand.navy)) { Text("Pay Dues Online") }
    }
}
