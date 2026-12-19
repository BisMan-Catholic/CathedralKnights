package com.bismancatholic.cathedralknights.ui

import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Scaffold
import androidx.compose.material3.SegmentedButton
import androidx.compose.material3.SegmentedButtonDefaults
import androidx.compose.material3.SingleChoiceSegmentedButtonRow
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
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import com.bismancatholic.cathedralknights.AppModel
import com.bismancatholic.cathedralknights.AppState
import com.bismancatholic.cathedralknights.core.Formats
import kotlinx.coroutines.launch

@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun MessagesScreen(state: AppState, model: AppModel) {
    val context = LocalContext.current
    val scope = rememberCoroutineScope()
    var showNews by rememberSaveable { mutableStateOf(false) }
    var expanded by remember { mutableStateOf(setOf<Int>()) }
    val list = rememberLazyListState()

    LaunchedEffect(state.messages) { model.markMessagesRead() }
    LaunchedEffect(state.focusedMessageId) {
        val id = state.focusedMessageId ?: return@LaunchedEffect
        showNews = false
        expanded = expanded + id
        val index = state.messages.indexOfFirst { it.id == id }
        if (index >= 0) list.animateScrollToItem(index)
        model.clearFocusedMessage()
    }

    Scaffold(topBar = { TopAppBar(title = { Text("Messages") }) }) { padding ->
        PullToRefreshBox(
            isRefreshing = state.isRefreshing,
            onRefresh = { scope.launch { model.refreshAll() } },
            modifier = Modifier.padding(padding).fillMaxSize(),
        ) {
            Column {
                SingleChoiceSegmentedButtonRow(Modifier.fillMaxWidth().padding(horizontal = 16.dp)) {
                    listOf("Council", "News").forEachIndexed { i, label ->
                        SegmentedButton(
                            selected = showNews == (i == 1),
                            onClick = { showNews = i == 1 },
                            shape = SegmentedButtonDefaults.itemShape(i, 2),
                        ) { Text(label) }
                    }
                }
                LazyColumn(state = list, contentPadding = PaddingValues(16.dp), modifier = Modifier.fillMaxSize()) {
                    if (!showNews) {
                        if (state.messages.isEmpty()) {
                            item { Empty("No messages yet", "Announcements from the Grand Knight and officers show up here.") }
                        }
                        items(state.messages, key = { it.id }) { m ->
                            val open = m.id in expanded
                            Column(
                                Modifier.fillMaxWidth().clickable { expanded = if (open) expanded - m.id else expanded + m.id }.padding(vertical = 10.dp)
                            ) {
                                Row(verticalAlignment = Alignment.Top) {
                                    Text(m.title, style = MaterialTheme.typography.titleSmall, fontWeight = FontWeight.SemiBold, modifier = Modifier.weight(1f))
                                    Text(Formats.relative(m.postedAt), style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
                                }
                                Text(m.body, style = MaterialTheme.typography.bodyMedium, maxLines = if (open) Int.MAX_VALUE else 4)
                                Row(verticalAlignment = Alignment.CenterVertically) {
                                    m.author?.let { Text("— $it", style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant) }
                                    Spacer(Modifier.weight(1f))
                                    m.link?.let { link -> TextButton(onClick = { context.openInApp(link) }) { Text("Open link") } }
                                }
                            }
                            HorizontalDivider()
                        }
                    } else {
                        if (state.news.isEmpty()) {
                            item { Empty("No news", "News from cathedralknights.church shows up here.") }
                        }
                        items(state.news, key = { it.id }) { item ->
                            Row(Modifier.fillMaxWidth().clickable { context.openInApp(item.link) }.padding(vertical = 10.dp)) {
                                RemoteImage(item.imageUrl, Modifier.size(72.dp))
                                Spacer(Modifier.width(12.dp))
                                Column(Modifier.weight(1f)) {
                                    Text(item.title, style = MaterialTheme.typography.titleSmall, fontWeight = FontWeight.SemiBold)
                                    Text(item.summary, style = MaterialTheme.typography.bodyMedium, color = MaterialTheme.colorScheme.onSurfaceVariant, maxLines = 2)
                                    Text(Formats.mediumDate(item.published), style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
                                }
                            }
                            HorizontalDivider()
                        }
                    }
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
