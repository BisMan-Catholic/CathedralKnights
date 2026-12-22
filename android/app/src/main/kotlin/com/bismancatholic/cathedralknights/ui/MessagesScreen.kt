package com.bismancatholic.cathedralknights.ui

import androidx.compose.foundation.ExperimentalFoundationApi
import androidx.compose.foundation.background
import androidx.compose.foundation.combinedClickable
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.aspectRatio
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.CalendarMonth
import androidx.compose.material.icons.filled.PushPin
import androidx.compose.material3.DropdownMenu
import androidx.compose.material3.Icon
import androidx.compose.material3.DropdownMenuItem
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Scaffold
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.material3.TopAppBar
import androidx.compose.material3.pulltorefresh.PullToRefreshBox
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.semantics.stateDescription
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import com.bismancatholic.cathedralknights.AppModel
import com.bismancatholic.cathedralknights.AppState
import com.bismancatholic.cathedralknights.core.Formats
import com.bismancatholic.cathedralknights.core.MessageLinks
import kotlinx.coroutines.launch

/**
 * Officers' messages to the council, the pinned one first, then newest first. A dot marks the ones he hasn't read on this
 * phone: opening a message reads it, and a long press marks one read or unread. News from the website has its own tab.
 */
@OptIn(ExperimentalMaterial3Api::class, ExperimentalFoundationApi::class)
@Composable
fun MessagesScreen(state: AppState, model: AppModel) {
    val context = LocalContext.current
    val scope = rememberCoroutineScope()
    var expanded by remember { mutableStateOf(setOf<Int>()) }
    var menuFor by remember { mutableStateOf<Int?>(null) }
    val list = rememberLazyListState()

    LaunchedEffect(state.focusedMessageId, state.messages) {
        val id = state.focusedMessageId ?: return@LaunchedEffect
        val index = state.messages.indexOfFirst { it.id == id }
        if (index < 0) return@LaunchedEffect
        model.opened(state.messages[index])
        expanded = expanded + id
        list.animateScrollToItem(index)
        model.clearFocusedMessage()
    }

    Scaffold(
        topBar = {
            TopAppBar(
                title = { Text("Messages") },
                actions = {
                    if (state.unreadMessages > 0) TextButton(onClick = { model.markAllMessagesRead() }) { Text("Mark All as Read") }
                },
            )
        },
    ) { padding ->
        PullToRefreshBox(
            isRefreshing = state.isRefreshing,
            onRefresh = { scope.launch { model.refreshAll() } },
            modifier = Modifier.padding(padding).fillMaxSize(),
        ) {
            LazyColumn(state = list, contentPadding = PaddingValues(16.dp), modifier = Modifier.fillMaxSize()) {
                if (state.messages.isEmpty()) {
                    item { Empty("No messages yet", "Announcements from the Grand Knight and officers show up here.") }
                }
                items(state.messages, key = { it.id }) { m ->
                    val open = m.id in expanded
                    val read = state.isRead(m)
                    Box {
                        Row(
                            Modifier
                                .fillMaxWidth()
                                .combinedClickable(
                                    onClick = {
                                        expanded = if (open) expanded - m.id else expanded + m.id
                                        model.opened(m)
                                    },
                                    onLongClick = { menuFor = m.id },
                                    onLongClickLabel = if (read) "Mark as unread" else "Mark as read",
                                )
                                .semantics { if (!read) stateDescription = "Unread" }
                                .padding(vertical = 10.dp),
                            verticalAlignment = Alignment.Top,
                        ) {
                            Box(
                                Modifier
                                    .padding(top = 6.dp, end = 8.dp)
                                    .size(9.dp)
                                    .clip(CircleShape)
                                    .background(if (read) Color.Transparent else MaterialTheme.colorScheme.primary)
                            )
                            Column(Modifier.weight(1f)) {
                                Row(verticalAlignment = Alignment.Top) {
                                    if (m.pinned) {
                                        Icon(
                                            Icons.Filled.PushPin,
                                            contentDescription = "Pinned",
                                            tint = MaterialTheme.colorScheme.tertiary,
                                            modifier = Modifier.padding(end = 4.dp).size(16.dp),
                                        )
                                    }
                                    Text(m.title, style = MaterialTheme.typography.titleSmall, fontWeight = FontWeight.SemiBold, modifier = Modifier.weight(1f))
                                    Text(Formats.relative(m.postedAt), style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
                                }
                                m.imageUrl?.let { RemoteImage(it, Modifier.padding(vertical = 6.dp).fillMaxWidth().aspectRatio(16f / 9f)) }
                                Text(m.body, style = MaterialTheme.typography.bodyMedium, maxLines = if (open) Int.MAX_VALUE else 4)
                                m.event?.let { event ->
                                    Row(Modifier.padding(top = 4.dp), verticalAlignment = Alignment.CenterVertically) {
                                        Icon(Icons.Filled.CalendarMonth, contentDescription = null, tint = MaterialTheme.colorScheme.onSurfaceVariant, modifier = Modifier.size(14.dp))
                                        Text(
                                            "${event.title}, ${Formats.eventString(event.start)}",
                                            style = MaterialTheme.typography.bodySmall,
                                            color = MaterialTheme.colorScheme.onSurfaceVariant,
                                            modifier = Modifier.padding(start = 4.dp),
                                        )
                                    }
                                }
                                Row(verticalAlignment = Alignment.CenterVertically) {
                                    m.author?.let { Text("— $it", style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant) }
                                    Spacer(Modifier.weight(1f))
                                    m.link?.let { link ->
                                        TextButton(onClick = {
                                            model.opened(m)
                                            // A mailto: or tel: link opens the email or phone app; a web page opens in the app.
                                            if (MessageLinks.isWebPage(link)) context.openInApp(link) else context.openOutside(link)
                                        }) { Text(MessageLinks.title(link)) }
                                    }
                                }
                            }
                        }
                        DropdownMenu(expanded = menuFor == m.id, onDismissRequest = { menuFor = null }) {
                            DropdownMenuItem(
                                text = { Text(if (read) "Mark as Unread" else "Mark as Read") },
                                onClick = {
                                    if (read) model.markUnread(m) else model.markRead(m)
                                    menuFor = null
                                },
                            )
                        }
                    }
                    HorizontalDivider()
                }
            }
        }
    }
}

@Composable
fun Empty(title: String, detail: String) {
    Column(Modifier.fillMaxWidth().padding(top = 48.dp), horizontalAlignment = Alignment.CenterHorizontally) {
        Text(title, style = MaterialTheme.typography.titleMedium)
        Text(detail, color = MaterialTheme.colorScheme.onSurfaceVariant, style = MaterialTheme.typography.bodyMedium)
    }
}
