package com.bismancatholic.cathedralknights.ui

import android.content.Intent
import android.provider.Settings
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.NotificationsOff
import androidx.compose.material3.DropdownMenu
import androidx.compose.material3.DropdownMenuItem
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.Icon
import androidx.compose.material3.ListItem
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Scaffold
import androidx.compose.material3.Switch
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.material3.TopAppBar
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.unit.dp
import androidx.core.app.NotificationManagerCompat
import com.bismancatholic.cathedralknights.AppModel
import com.bismancatholic.cathedralknights.AppState
import com.bismancatholic.cathedralknights.core.EventCategory
import com.bismancatholic.cathedralknights.core.ReminderPreferences

@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun ReminderSettingsScreen(state: AppState, model: AppModel, onDone: () -> Unit) {
    val context = LocalContext.current
    val prefs = state.reminderPrefs
    val allowed = NotificationManagerCompat.from(context).areNotificationsEnabled()
    var leadMenu by remember { mutableStateOf(false) }
    fun set(p: ReminderPreferences) = model.setReminderPrefs(p)

    Scaffold(
        topBar = {
            TopAppBar(title = { Text("Reminders") }, actions = { TextButton(onClick = onDone) { Text("Done") } })
        },
    ) { padding ->
        LazyColumn(Modifier.padding(padding).fillMaxSize()) {
            if (!allowed) {
                item {
                    ListItem(
                        headlineContent = { Text("Notifications are off for Cathedral Knights.") },
                        leadingContent = { Icon(Icons.Filled.NotificationsOff, contentDescription = null) },
                        trailingContent = {
                            TextButton(onClick = {
                                context.startActivity(
                                    Intent(Settings.ACTION_APP_NOTIFICATION_SETTINGS).putExtra(Settings.EXTRA_APP_PACKAGE, context.packageName)
                                )
                            }) { Text("Open Settings") }
                        },
                    )
                }
            }
            item {
                ListItem(
                    headlineContent = { Text("Event reminders") },
                    trailingContent = { Switch(prefs.enabled, onCheckedChange = { set(prefs.copy(enabled = it)) }) },
                )
            }
            item {
                Box {
                    ListItem(
                        headlineContent = { Text("Remind me") },
                        trailingContent = {
                            TextButton(onClick = { leadMenu = true }, enabled = prefs.enabled) {
                                Text(ReminderPreferences.leadLabel(prefs.leadMinutes))
                            }
                        },
                    )
                    DropdownMenu(expanded = leadMenu, onDismissRequest = { leadMenu = false }) {
                        ReminderPreferences.leadOptions.forEach { m ->
                            DropdownMenuItem(text = { Text(ReminderPreferences.leadLabel(m)) }, onClick = {
                                set(prefs.copy(leadMinutes = m)); leadMenu = false
                            })
                        }
                    }
                }
            }
            item {
                ListItem(
                    headlineContent = { Text("Also the evening before") },
                    supportingContent = { Text("Council messages from officers always arrive as notifications.") },
                    trailingContent = { Switch(prefs.dayBefore, enabled = prefs.enabled, onCheckedChange = { set(prefs.copy(dayBefore = it)) }) },
                )
            }
            item {
                Text(
                    "Remind me about",
                    style = MaterialTheme.typography.titleSmall,
                    color = MaterialTheme.colorScheme.primary,
                    modifier = Modifier.padding(start = 16.dp, top = 16.dp, bottom = 4.dp),
                )
            }
            items(EventCategory.entries) { cat ->
                ListItem(
                    headlineContent = { Text(cat.title) },
                    leadingContent = { Icon(cat.icon, contentDescription = null) },
                    trailingContent = {
                        Switch(
                            cat in prefs.categories,
                            enabled = prefs.enabled,
                            onCheckedChange = { on -> set(prefs.copy(categories = if (on) prefs.categories + cat else prefs.categories - cat)) },
                        )
                    },
                )
            }
            if (prefs.pinnedEventUids.isNotEmpty()) {
                item {
                    TextButton(onClick = { set(prefs.copy(pinnedEventUids = emptySet())) }, modifier = Modifier.padding(16.dp)) {
                        val n = prefs.pinnedEventUids.size
                        Text("Clear $n individual event reminder${if (n == 1) "" else "s"}", color = Brand.red)
                    }
                }
            }
        }
    }
}
