package com.bismancatholic.cathedralknights.ui

import android.content.Intent
import android.net.Uri
import android.provider.CalendarContract
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.filled.ArrowBack
import androidx.compose.material.icons.filled.CalendarMonth
import androidx.compose.material.icons.filled.EditCalendar
import androidx.compose.material.icons.filled.FilterList
import androidx.compose.material.icons.filled.Language
import androidx.compose.material.icons.filled.Map
import androidx.compose.material.icons.filled.NotificationsActive
import androidx.compose.material.icons.filled.Share
import androidx.compose.material.icons.filled.Videocam
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.DropdownMenu
import androidx.compose.material3.DropdownMenuItem
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.ListItem
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.Scaffold
import androidx.compose.material3.Switch
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.material3.TopAppBar
import androidx.compose.material3.pulltorefresh.PullToRefreshBox
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import com.bismancatholic.cathedralknights.AppModel
import com.bismancatholic.cathedralknights.AppState
import com.bismancatholic.cathedralknights.core.CalendarEvent
import com.bismancatholic.cathedralknights.core.EventCategory
import com.bismancatholic.cathedralknights.core.EventSource
import com.bismancatholic.cathedralknights.core.Formats
import kotlinx.coroutines.launch
import java.time.Instant

@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun CalendarScreen(state: AppState, model: AppModel, onEvent: (CalendarEvent) -> Unit, onReminders: () -> Unit) {
    val context = LocalContext.current
    val scope = rememberCoroutineScope()
    var filter by rememberSaveable { mutableStateOf<EventCategory?>(null) }
    var filterMenu by remember { mutableStateOf(false) }

    Scaffold(
        topBar = {
            TopAppBar(
                title = { Text("Calendar") },
                actions = {
                    Box {
                        IconButton(onClick = { filterMenu = true }) { Icon(Icons.Filled.FilterList, contentDescription = "Filter") }
                        DropdownMenu(expanded = filterMenu, onDismissRequest = { filterMenu = false }) {
                            DropdownMenuItem(text = { Text("All events") }, onClick = { filter = null; filterMenu = false })
                            EventCategory.entries.forEach { cat ->
                                DropdownMenuItem(
                                    text = { Text(cat.title) },
                                    leadingIcon = { Icon(cat.icon, contentDescription = null) },
                                    onClick = { filter = cat; filterMenu = false },
                                )
                            }
                        }
                    }
                    IconButton(onClick = onReminders) { Icon(Icons.Filled.NotificationsActive, contentDescription = "Reminders") }
                    state.config?.links?.calendarSubscribe?.let { feed ->
                        IconButton(onClick = { context.openOutside(calendarSubscribeUrl(feed)) }) {
                            Icon(Icons.Filled.CalendarMonth, contentDescription = "Subscribe")
                        }
                    }
                },
            )
        },
    ) { padding ->
        PullToRefreshBox(
            isRefreshing = state.isRefreshing,
            onRefresh = { scope.launch { model.refreshAll() } },
            modifier = Modifier.padding(padding).fillMaxSize(),
        ) {
            val items = state.upcomingEvents.filter { filter == null || it.category == filter }
            // Ongoing multi-day events are listed under Today rather than the day they started.
            val today = Formats.day(Instant.now())
            val groups = items.groupBy { e -> Formats.day(e.start).let { if (it.isBefore(today)) today else it } }.toSortedMap()
            LazyColumn(Modifier.fillMaxSize(), contentPadding = PaddingValues(16.dp)) {
                if (state.events.isEmpty()) {
                    item {
                        Column(Modifier.fillMaxWidth().padding(top = 48.dp), horizontalAlignment = Alignment.CenterHorizontally) {
                            Text(if (state.isRefreshing) "Loading events…" else "No upcoming events", style = MaterialTheme.typography.titleMedium)
                            Text(state.lastError ?: "Pull to refresh.", color = MaterialTheme.colorScheme.onSurfaceVariant)
                        }
                    }
                }
                groups.forEach { (day, events) ->
                    item(key = day.toString()) {
                        Text(
                            Formats.dayTitle(day),
                            style = MaterialTheme.typography.titleSmall,
                            color = MaterialTheme.colorScheme.primary,
                            modifier = Modifier.padding(top = 16.dp, bottom = 4.dp),
                        )
                    }
                    items(events.sortedBy { it.start }, key = { "${day}-${it.id}" }) { e ->
                        EventRow(e, showDate = false, remind = state.reminderPrefs.wants(e)) { onEvent(e) }
                        HorizontalDivider()
                    }
                }
            }
        }
    }
}

@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun EventDetailScreen(event: CalendarEvent, state: AppState, model: AppModel, onBack: () -> Unit) {
    val context = LocalContext.current
    val prefs = state.reminderPrefs
    val pinned = event.uid in prefs.pinnedEventUids
    val byCategory = event.category in prefs.categories
    val whenText = if (event.allDay) {
        val first = Formats.eventString(event.start, true)
        val last = Formats.eventString(event.lastDay, true)
        if (first == last) first else "$first – $last"
    } else "${Formats.eventString(event.start)} – ${Formats.time(event.end)}"

    Scaffold(
        topBar = {
            TopAppBar(
                title = { Text(event.title, maxLines = 1) },
                navigationIcon = { IconButton(onClick = onBack) { Icon(Icons.AutoMirrored.Filled.ArrowBack, contentDescription = "Back") } },
            )
        },
    ) { padding ->
        Column(
            Modifier.padding(padding).fillMaxSize().verticalScroll(rememberScrollState()).padding(16.dp),
            verticalArrangement = Arrangement.spacedBy(12.dp),
        ) {
            Row(verticalAlignment = Alignment.CenterVertically) {
                Icon(event.category.icon, contentDescription = null, tint = Brand.red)
                Spacer(Modifier.width(6.dp))
                Text(event.category.title, color = Brand.red, style = MaterialTheme.typography.labelLarge)
            }
            Text(event.title, style = MaterialTheme.typography.headlineSmall, fontWeight = FontWeight.Bold)
            Text(whenText, color = MaterialTheme.colorScheme.onSurfaceVariant)
            if (event.recurring) Text("Repeats", style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant)

            event.meetingUrl?.let { url ->
                val joinable = event.isJoinable()
                Button(
                    onClick = { context.openOutside(url) },
                    colors = ButtonDefaults.buttonColors(containerColor = if (joinable) Brand.red else Brand.navy),
                    modifier = Modifier.fillMaxWidth(),
                ) {
                    Icon(Icons.Filled.Videocam, contentDescription = null)
                    Spacer(Modifier.width(8.dp))
                    Text(if (joinable) "Tap to Join" else "Join online")
                }
            }

            if (event.location.isNotEmpty()) {
                ListItem(
                    headlineContent = { Text(event.location) },
                    overlineContent = { Text("Where") },
                    leadingContent = { Icon(Icons.Filled.Map, contentDescription = null) },
                    modifier = Modifier.clickable { context.openOutside("geo:0,0?q=" + Uri.encode("${event.location}, Bismarck, ND")) },
                )
            }

            if (event.description.isNotEmpty()) {
                Section("Details") { Text(event.description, style = MaterialTheme.typography.bodyMedium) }
            }

            ListItem(
                headlineContent = { Text("Remind me") },
                supportingContent = if (byCategory && !pinned) {
                    { Text("You get reminders for all ${event.category.title.lowercase()}. Change this in Calendar › Reminders.") }
                } else null,
                trailingContent = {
                    Switch(checked = pinned || byCategory, enabled = !(byCategory && !pinned), onCheckedChange = { model.togglePinned(event) })
                },
            )

            OutlinedButton(onClick = { addToCalendar(context, event) }, modifier = Modifier.fillMaxWidth()) {
                Icon(Icons.Filled.EditCalendar, contentDescription = null)
                Spacer(Modifier.width(8.dp))
                Text("Add to my calendar")
            }
            OutlinedButton(
                onClick = {
                    val link = event.meetingUrl ?: event.url ?: state.config?.council?.website ?: "https://cathedralknights.church"
                    context.share("${event.title} — $whenText\n$link", subject = event.title)
                },
                modifier = Modifier.fillMaxWidth(),
            ) {
                Icon(Icons.Filled.Share, contentDescription = null)
                Spacer(Modifier.width(8.dp))
                Text("Share")
            }
            event.url?.let { url ->
                TextButton(onClick = { context.openInApp(url) }, modifier = Modifier.fillMaxWidth()) {
                    Icon(Icons.Filled.Language, contentDescription = null)
                    Spacer(Modifier.width(8.dp))
                    Text(if (event.source == EventSource.PARISH) "View on parish website" else "View on website", textAlign = TextAlign.Center)
                }
            }
        }
    }
}

/** Opens the phone's calendar app with the event filled in, for the member to save. */
private fun addToCalendar(context: android.content.Context, event: CalendarEvent) {
    val intent = Intent(Intent.ACTION_INSERT, CalendarContract.Events.CONTENT_URI)
        .putExtra(CalendarContract.Events.TITLE, event.title)
        .putExtra(CalendarContract.Events.EVENT_LOCATION, event.location)
        .putExtra(CalendarContract.Events.DESCRIPTION, listOfNotNull(event.description.ifEmpty { null }, event.meetingUrl).joinToString("\n\n"))
        .putExtra(CalendarContract.EXTRA_EVENT_BEGIN_TIME, event.start.toEpochMilli())
        .putExtra(CalendarContract.EXTRA_EVENT_END_TIME, event.end.toEpochMilli())
        .putExtra(CalendarContract.EXTRA_EVENT_ALL_DAY, event.allDay)
    runCatching { context.startActivity(intent) }
}
