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
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Scaffold
import androidx.compose.material3.Text
import androidx.compose.material3.TopAppBar
import androidx.compose.material3.pulltorefresh.PullToRefreshBox
import androidx.compose.runtime.Composable
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import com.bismancatholic.cathedralknights.AppModel
import com.bismancatholic.cathedralknights.AppState
import com.bismancatholic.cathedralknights.core.Formats
import kotlinx.coroutines.launch

/** The past year of news posts from the council's website, by month, newest first. A post opens on the website. */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun NewsScreen(state: AppState, model: AppModel) {
    val context = LocalContext.current
    val scope = rememberCoroutineScope()
    val months = state.news.sortedByDescending { it.published }.groupBy { Formats.monthYear(it.published) }

    Scaffold(topBar = { TopAppBar(title = { Text("News") }) }) { padding ->
        PullToRefreshBox(
            isRefreshing = state.isRefreshing,
            onRefresh = { scope.launch { model.refreshAll() } },
            modifier = Modifier.padding(padding).fillMaxSize(),
        ) {
            LazyColumn(contentPadding = PaddingValues(16.dp), modifier = Modifier.fillMaxSize()) {
                if (state.news.isEmpty()) {
                    item { Empty("No news", "News from cathedralknights.church shows up here.") }
                }
                months.forEach { (month, posts) ->
                    item(key = "month-$month") {
                        Text(
                            month,
                            style = MaterialTheme.typography.labelLarge,
                            color = MaterialTheme.colorScheme.primary,
                            modifier = Modifier.padding(top = 12.dp, bottom = 4.dp),
                        )
                    }
                    items(posts, key = { it.id }) { item ->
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
