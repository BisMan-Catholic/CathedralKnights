package com.bismancatholic.cathedralknights.ui

import androidx.activity.compose.BackHandler
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.itemsIndexed
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.Badge
import androidx.compose.material.icons.filled.CalendarMonth
import androidx.compose.material.icons.filled.CreditCard
import androidx.compose.material.icons.filled.Forum
import androidx.compose.material.icons.filled.Home
import androidx.compose.material.icons.filled.Info
import androidx.compose.material.icons.filled.KeyboardArrowDown
import androidx.compose.material.icons.filled.KeyboardArrowUp
import androidx.compose.material.icons.filled.LocalLibrary
import androidx.compose.material.icons.filled.MoreHoriz
import androidx.compose.material.icons.filled.Newspaper
import androidx.compose.material.icons.filled.PersonAdd
import androidx.compose.material.icons.filled.Shield
import androidx.compose.material.icons.filled.Church
import androidx.compose.material3.Badge
import androidx.compose.material3.BadgedBox
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.ListItem
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.NavigationBar
import androidx.compose.material3.NavigationBarItem
import androidx.compose.material3.Scaffold
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.material3.TopAppBar
import androidx.compose.runtime.Composable
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.unit.dp
import com.bismancatholic.cathedralknights.AppModel
import com.bismancatholic.cathedralknights.AppState
import com.bismancatholic.cathedralknights.core.AppTab
import com.bismancatholic.cathedralknights.core.CalendarEvent

val AppTab.icon: ImageVector
    get() = when (this) {
        AppTab.HOME -> Icons.Filled.Home
        AppTab.CALENDAR -> Icons.Filled.CalendarMonth
        AppTab.MESSAGES -> Icons.Filled.Forum
        AppTab.CARD -> Icons.Filled.Badge
        AppTab.NEWS -> Icons.Filled.Newspaper
        AppTab.DUES -> Icons.Filled.CreditCard
        AppTab.MCGIVNEY -> Icons.Filled.Church
        AppTab.RESOURCES -> Icons.Filled.LocalLibrary
        AppTab.JOIN -> Icons.Filled.PersonAdd
        AppTab.OFFICERS -> Icons.Filled.Shield
        AppTab.ABOUT -> Icons.Filled.Info
    }

/** The whole app: the tab bar (the first four tabs in the member's order, then More), and pages over it. */
@Composable
fun AppScreen(model: AppModel) {
    val state by model.state.collectAsState()
    var event by remember { mutableStateOf<CalendarEvent?>(null) }
    var reminders by rememberSaveable { mutableStateOf(false) }
    var showMore by rememberSaveable { mutableStateOf(false) }

    // Pages over the tabs, in the order Back closes them.
    when {
        state.showTabEditor -> {
            BackHandler { model.showTabEditor(false) }
            TabOrderEditor(state, model) { model.showTabEditor(false) }
            return
        }
        reminders -> {
            BackHandler { reminders = false }
            ReminderSettingsScreen(state, model) { reminders = false }
            return
        }
        event != null -> {
            BackHandler { event = null }
            EventDetailScreen(event!!, state, model) { event = null }
            return
        }
    }

    val tabs = state.visibleTabs
    val bar = tabs.take(AppTab.BAR_SLOTS)
    val more = tabs.drop(AppTab.BAR_SLOTS)
    // Officers goes away when he signs out or the roster stops marking him an officer.
    val selected = state.selectedTab.takeIf { it in tabs } ?: AppTab.HOME
    val inMore = selected !in bar

    BackHandler(enabled = selected != AppTab.HOME || showMore) {
        if (showMore) showMore = false else model.select(AppTab.HOME)
    }

    Scaffold(
        bottomBar = {
            NavigationBar {
                bar.forEach { tab ->
                    NavigationBarItem(
                        selected = selected == tab && !showMore,
                        onClick = { showMore = false; model.select(tab) },
                        icon = { TabIcon(tab, state) },
                        label = { Text(tab.title) },
                    )
                }
                if (more.isNotEmpty()) {
                    NavigationBarItem(
                        selected = inMore || showMore,
                        onClick = { showMore = true },
                        icon = { Icon(Icons.Filled.MoreHoriz, contentDescription = null) },
                        label = { Text("More") },
                    )
                }
            }
        },
    ) { padding ->
        Box(Modifier.padding(padding).fillMaxSize()) {
            if (showMore) {
                MoreScreen(more, state, model) { tab -> model.select(tab); showMore = false }
            } else {
                when (selected) {
                    AppTab.HOME -> HomeScreen(state, model) { event = it }
                    AppTab.CALENDAR -> CalendarScreen(state, model, onEvent = { event = it }, onReminders = { reminders = true })
                    AppTab.MESSAGES -> MessagesScreen(state, model)
                    AppTab.CARD -> CardScreen(state, model)
                    AppTab.NEWS -> NewsScreen(state, model)
                    AppTab.DUES -> DuesScreen(state, model)
                    AppTab.MCGIVNEY -> McGivneyScreen()
                    AppTab.RESOURCES -> ResourcesScreen(state)
                    AppTab.JOIN -> JoinScreen(state)
                    AppTab.OFFICERS -> OfficersScreen()
                    AppTab.ABOUT -> AboutScreen(state)
                }
            }
        }
    }
}

@Composable
private fun TabIcon(tab: AppTab, state: AppState) {
    if (tab == AppTab.MESSAGES && state.unreadMessages > 0) {
        BadgedBox(badge = { Badge { Text(state.unreadMessages.toString()) } }) { Icon(tab.icon, contentDescription = null) }
    } else {
        Icon(tab.icon, contentDescription = null)
    }
}

@OptIn(ExperimentalMaterial3Api::class)
@Composable
private fun MoreScreen(tabs: List<AppTab>, state: AppState, model: AppModel, onOpen: (AppTab) -> Unit) {
    Scaffold(topBar = { TopAppBar(title = { Text("More") }) }) { padding ->
        LazyColumn(Modifier.padding(padding)) {
            itemsIndexed(tabs) { _, tab ->
                ListItem(
                    headlineContent = { Text(tab.title) },
                    leadingContent = { TabIcon(tab, state) },
                    modifier = Modifier.clickable { onOpen(tab) },
                )
                HorizontalDivider()
            }
            item {
                TextButton(onClick = { model.showTabEditor(true) }, modifier = Modifier.padding(16.dp)) { Text("Arrange Tabs") }
            }
        }
    }
}

/** Arrange Tabs: the member picks which four tabs sit in the bar, the rest go under More. */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun TabOrderEditor(state: AppState, model: AppModel, onDone: () -> Unit) {
    // Only the tabs he can see; Officers stays out of a non-officer's list.
    val order = state.visibleTabs
    fun move(from: Int, to: Int) {
        if (to !in order.indices) return
        model.setTabOrder(order.toMutableList().apply { add(to, removeAt(from)) })
    }
    Scaffold(
        topBar = {
            TopAppBar(
                title = { Text("Arrange Tabs") },
                actions = {
                    TextButton(onClick = { model.setTabOrder(AppTab.defaultOrder) }) { Text("Reset") }
                    TextButton(onClick = onDone) { Text("Done") }
                },
            )
        },
    ) { padding ->
        LazyColumn(Modifier.padding(padding)) {
            itemsIndexed(order, key = { _, t -> t.name }) { index, tab ->
                if (index == 0 || index == AppTab.BAR_SLOTS) {
                    Text(
                        if (index == 0) "In the tab bar" else "Under More",
                        style = MaterialTheme.typography.titleSmall,
                        color = MaterialTheme.colorScheme.primary,
                        modifier = Modifier.padding(start = 16.dp, top = 16.dp, bottom = 4.dp),
                    )
                }
                ListItem(
                    headlineContent = { Text(tab.title) },
                    leadingContent = { Icon(tab.icon, contentDescription = null) },
                    trailingContent = {
                        androidx.compose.foundation.layout.Row {
                            IconButton(onClick = { move(index, index - 1) }, enabled = index > 0) {
                                Icon(Icons.Filled.KeyboardArrowUp, contentDescription = "Move ${tab.title} up")
                            }
                            IconButton(onClick = { move(index, index + 1) }, enabled = index < order.lastIndex) {
                                Icon(Icons.Filled.KeyboardArrowDown, contentDescription = "Move ${tab.title} down")
                            }
                        }
                    },
                )
                HorizontalDivider()
            }
            item {
                Note("The first four tabs sit in the tab bar. The rest are under More.")
            }
        }
    }
}
