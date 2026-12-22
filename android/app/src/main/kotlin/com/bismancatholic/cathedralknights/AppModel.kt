package com.bismancatholic.cathedralknights

import android.content.Context
import com.bismancatholic.cathedralknights.core.ApiClient
import com.bismancatholic.cathedralknights.core.ApiException
import com.bismancatholic.cathedralknights.core.AppLink
import com.bismancatholic.cathedralknights.core.AppTab
import com.bismancatholic.cathedralknights.core.CalendarEvent
import com.bismancatholic.cathedralknights.core.CouncilConfig
import com.bismancatholic.cathedralknights.core.CouncilMessage
import com.bismancatholic.cathedralknights.core.EventCategory
import com.bismancatholic.cathedralknights.core.MemberProfile
import com.bismancatholic.cathedralknights.core.MessageReads
import com.bismancatholic.cathedralknights.core.NewsItem
import com.bismancatholic.cathedralknights.core.ReminderPreferences
import com.bismancatholic.cathedralknights.core.WidgetMember
import com.bismancatholic.cathedralknights.data.LocalStore
import com.bismancatholic.cathedralknights.data.SecureStore
import com.bismancatholic.cathedralknights.push.PushService
import com.bismancatholic.cathedralknights.reminders.ReminderScheduler
import com.bismancatholic.cathedralknights.widgets.WidgetStore
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.async
import kotlinx.coroutines.coroutineScope
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import java.time.Instant
import java.time.LocalDate
import java.time.ZoneId

/** Everything the screens show. */
data class AppState(
    val config: CouncilConfig? = null,
    val events: List<CalendarEvent> = emptyList(),
    val news: List<NewsItem> = emptyList(),
    val messages: List<CouncilMessage> = emptyList(),
    val lastError: String? = null,
    val isRefreshing: Boolean = false,
    val member: MemberProfile? = null,
    val signedIn: Boolean = false,
    val duesMessage: String? = null,
    val selectedTab: AppTab = AppTab.HOME,
    val tabOrder: List<AppTab> = AppTab.defaultOrder,
    val showTabEditor: Boolean = false,
    val focusedMessageId: Int? = null,
    val reminderPrefs: ReminderPreferences = ReminderPreferences(),
    val readMessageIds: Set<Int> = emptySet(),
) {
    val upcomingEvents: List<CalendarEvent> get() = events.filter { !it.end.isBefore(Instant.now()) }
    val nextEvent: CalendarEvent? get() = upcomingEvents.firstOrNull()
    val joinableMeeting: CalendarEvent? get() = events.firstOrNull { it.isJoinable() }
    val unreadMessages: Int get() = MessageReads.unread(readMessageIds, messages)
    fun isRead(message: CouncilMessage): Boolean = message.id in readMessageIds
    /** Signed in, and marked on the roster as a council officer. */
    val isOfficer: Boolean get() = signedIn && member?.isOfficer == true
    /** The tabs he sees, in his order: Officers only for officers. */
    val visibleTabs: List<AppTab> get() = AppTab.visible(tabOrder, isOfficer)
}

/** The app's state and the things a member can do. Mirrors AppModel in the iOS app. */
class AppModel(private val context: Context) {
    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.Main.immediate)
    private val secure = SecureStore(context)
    private val local = LocalStore(context)

    private val _state = MutableStateFlow(
        AppState(
            member = local.member,
            signedIn = secure.get(TOKEN) != null && local.member != null,
            tabOrder = local.tabOrder,
            reminderPrefs = local.reminderPrefs,
            readMessageIds = local.readMessageIds,
        )
    )
    val state: StateFlow<AppState> = _state.asStateFlow()

    private val token: String? get() = secure.get(TOKEN)
    val api: ApiClient get() = ApiClient(BuildConfig.API_BASE_URL, token)

    init {
        // Members signed in before the widgets existed get their card on the widgets right away, even offline.
        WidgetStore.update(context) { it.copy(member = if (_state.value.signedIn) _state.value.member?.let(::widgetMember) else null) }
    }

    // Content

    fun loadStoreScreenshotData() {
        check(BuildConfig.DEBUG) { "Screenshot demo data is only available in debug builds." }

        val zone = ZoneId.of("America/Chicago")
        val today = LocalDate.now(zone)
        val now = Instant.now()
        val meetingStart = today.plusDays(1).atTime(19, 0).atZone(zone).toInstant()
        val serviceStart = today.plusDays(2).atTime(9, 0).atZone(zone).toInstant()
        val website = "https://cathedralknights.church"
        val member = MemberProfile(
            memberNumber = "000000",
            name = "Brother Demo",
            firstName = "Brother",
            lastName = "Demo",
            degree = 3,
            councilNumber = "6540",
            duesPaidThrough = today.year,
            validUntil = today.plusYears(1).atStartOfDay(zone).toInstant(),
            duesCurrent = true,
        )

        _state.update {
            it.copy(
                config = CouncilConfig(
                    council = CouncilConfig.Council(
                        name = "Cathedral Knights",
                        number = "6540",
                        parish = "Cathedral of the Holy Spirit",
                        address = "Bismarck, North Dakota",
                        website = website,
                        supremeKnight = "Demo Officer",
                        timeZone = zone.id,
                    ),
                    links = CouncilConfig.Links(
                        dues = "$website/dues",
                        donate = "$website/donate",
                        prayerRequests = "$website/prayer-requests",
                        contact = "$website/contact",
                        groups = "$website/groups",
                        insurance = "$website/insurance",
                        volunteer = "$website/volunteer",
                        join = "$website/join",
                        website = website,
                        calendarSubscribe = "$website/calendar.ics",
                    ),
                ),
                events = listOf(
                    CalendarEvent(
                        "demo-meeting",
                        "demo-meeting",
                        "Council Meeting",
                        meetingStart,
                        meetingStart.plusSeconds(3_600),
                        location = "Cathedral Parish Center",
                        description = "A sample council gathering.",
                        rawCategory = EventCategory.MEETING,
                    ),
                    CalendarEvent(
                        "demo-service",
                        "demo-service",
                        "Community Service Project",
                        serviceStart,
                        serviceStart.plusSeconds(7_200),
                        location = "Bismarck, North Dakota",
                        description = "A sample service opportunity.",
                        rawCategory = EventCategory.SERVICE,
                    ),
                ),
                news = listOf(
                    NewsItem(
                        id = "demo-news",
                        title = "Council Community Update",
                        link = "$website/news",
                        published = now.minusSeconds(3_600),
                        summary = "News and announcements from the council.",
                    ),
                ),
                messages = listOf(
                    CouncilMessage(
                        id = 42,
                        title = "Council Meeting This Week",
                        body = "Join fellow members for an evening of fellowship, updates, and planning.",
                        author = "Council Officers",
                        postedAt = now.minusSeconds(1_800),
                    ),
                    CouncilMessage(
                        id = 41,
                        title = "Volunteer at the Community Pantry",
                        body = "Members are invited to help with this month's community service project.",
                        author = "Council Officers",
                        postedAt = now.minusSeconds(86_400),
                    ),
                ),
                lastError = null,
                isRefreshing = false,
                member = member,
                signedIn = true,
                duesMessage = null,
                selectedTab = AppTab.HOME,
                tabOrder = AppTab.defaultOrder,
                readMessageIds = emptySet(),
            )
        }
    }

    suspend fun refreshAll() {
        _state.update { it.copy(isRefreshing = true) }
        registerPush()
        val client = api
        coroutineScope {
            val c = async { runCatching { client.config() }.getOrNull() }
            val e = async { runCatching { client.events() }.getOrNull()?.events }
            val n = async { runCatching { client.news() }.getOrNull() }
            val m = async { runCatching { client.messages() }.getOrNull() }
            val cfg = c.await()
            val events = e.await()
            val news = n.await()
            val messages = m.await()?.filter { it.isLive() }
            _state.update {
                it.copy(
                    config = cfg ?: it.config,
                    events = events ?: it.events,
                    news = news ?: it.news,
                    messages = messages ?: it.messages,
                    lastError = if (events == null && messages == null) ApiException.Offline().message else null,
                    isRefreshing = false,
                )
            }
            if (messages != null) settleReadMessages()
            WidgetStore.publish(context, config = cfg, events = events, messages = messages)
            if (events != null) ReminderScheduler.reschedule(context, events, _state.value.reminderPrefs)
        }
        if (token != null) refreshMember()
    }

    /** Background refresh keeps reminders and widgets current even if the app isn't opened. */
    suspend fun refreshInBackground() {
        val client = api
        val events = runCatching { client.events() }.getOrNull()?.events
        val messages = runCatching { client.messages() }.getOrNull()?.filter { it.isLive() }
        if (events != null) _state.update { it.copy(events = events) }
        if (messages != null) {
            _state.update { it.copy(messages = messages) }
            settleReadMessages()
        }
        WidgetStore.publish(context, config = null, events = events, messages = messages)
        if (events != null) ReminderScheduler.reschedule(context, events, _state.value.reminderPrefs)
        if (token != null) refreshMember()
    }

    fun refresh() {
        scope.launch { refreshAll() }
    }

    /** A quiet refresh, for when a council message arrives while the app is closed. */
    fun refreshSoon() {
        scope.launch { refreshInBackground() }
    }

    // Notifications from officers

    /**
     * Sends this phone's notification token to the council server, with the member number when signed in.
     * Runs each time the app opens and after signing in, so a new token or a new member is always known.
     */
    fun registerPush(token: String? = null) {
        scope.launch {
            val fcmToken = token ?: PushService.currentToken(context) ?: return@launch
            runCatching { api.registerDevice(fcmToken) }
        }
    }

    // Navigation

    fun select(tab: AppTab) = _state.update { it.copy(selectedTab = tab) }

    fun open(link: AppLink) {
        _state.update {
            it.copy(
                selectedTab = link.tab,
                focusedMessageId = (link as? AppLink.Messages)?.id ?: it.focusedMessageId,
            )
        }
    }

    fun focusMessage(id: Int) = _state.update { it.copy(selectedTab = AppTab.MESSAGES, focusedMessageId = id) }
    fun clearFocusedMessage() = _state.update { it.copy(focusedMessageId = null) }

    fun showTabEditor(show: Boolean) = _state.update { it.copy(showTabEditor = show) }

    fun setTabOrder(order: List<AppTab>) {
        // A member who isn't an officer arranges a list without Officers; it's kept, at the end, for if he becomes one.
        val full = AppTab.normalized(order.map { it.name })
        local.tabOrder = full
        _state.update { it.copy(tabOrder = full) }
    }

    // Read and unread messages (kept on this phone only)

    fun markRead(message: CouncilMessage) = setRead(_state.value.readMessageIds + message.id)

    /**
     * He opened a message (tapped it, its link, a notification or a widget): it's read, and the server counts the open
     * once, with this phone's reader code, so officers see how many phones opened it.
     */
    fun opened(message: CouncilMessage) {
        markRead(message)
        val reported = local.reportedMessageIds
        if (message.id in reported) return
        local.reportedMessageIds = reported + message.id
        val client = api
        val reader = local.messageReader
        scope.launch { runCatching { client.reportRead(message.id, reader) } }
    }

    fun markUnread(message: CouncilMessage) = setRead(_state.value.readMessageIds - message.id)
    fun markAllMessagesRead() = setRead(_state.value.readMessageIds + _state.value.messages.map { it.id })

    private fun setRead(ids: Set<Int>) {
        if (ids == _state.value.readMessageIds) return
        local.readMessageIds = ids
        _state.update { it.copy(readMessageIds = ids) }
    }

    /** After a refresh: carries over what 1.5 and earlier counted as read, once, and forgets messages no longer showing. */
    private fun settleReadMessages() {
        setRead(MessageReads.settle(_state.value.readMessageIds, _state.value.messages, local.lastSeenMessageId))
        local.lastSeenMessageId = 0
        val ids = _state.value.messages.map { it.id }.toSet()
        val reported = local.reportedMessageIds
        if (!ids.containsAll(reported)) local.reportedMessageIds = reported intersect ids
    }

    // Reminders

    fun setReminderPrefs(prefs: ReminderPreferences) {
        local.reminderPrefs = prefs
        _state.update { it.copy(reminderPrefs = prefs) }
        scope.launch { ReminderScheduler.reschedule(context, _state.value.events, prefs) }
    }

    fun togglePinned(event: CalendarEvent) = setReminderPrefs(_state.value.reminderPrefs.togglePinned(event))

    // Member

    /** Throws [ApiException] for the sign-in screen to show. */
    suspend fun signIn(memberNumber: String, lastName: String) {
        val res = ApiClient(BuildConfig.API_BASE_URL).verify(memberNumber.filter(Char::isDigit), lastName.trim())
        store(res.token, res.member)
        _state.update { it.copy(duesMessage = res.duesMessage) }
        registerPush()
        // Messages meant for some members (officers, say) come once he's signed in.
        runCatching { api.messages() }.getOrNull()?.filter { it.isLive() }?.let { messages ->
            _state.update { it.copy(messages = messages) }
            settleReadMessages()
            WidgetStore.publish(context, config = null, events = null, messages = messages)
        }
    }

    /** "I just paid my dues": the card is good for the grace period while the payment is recorded. Throws [ApiException]. */
    suspend fun claimDuesPaid() {
        val res = api.claimDuesPaid()
        store(token, res.member)
        _state.update { it.copy(duesMessage = res.duesMessage) }
    }

    suspend fun refreshMember() {
        try {
            val me = api.me()
            store(token, me.member)
            _state.update { it.copy(duesMessage = me.duesMessage) }
        } catch (e: ApiException) {
            if (e.isUnauthorized) signOutLocally()
            // Offline: keep the cached card so it still shows.
        }
    }

    suspend fun signOut() {
        api.signOut()
        signOutLocally()
    }

    private fun signOutLocally() {
        store(null, null)
        _state.update { state -> state.copy(duesMessage = null, messages = state.messages.filterNot { it.limited }) }
        WidgetStore.update(context) { it.withoutLimitedMessages() }
    }

    private fun store(token: String?, member: MemberProfile?) {
        secure.set(TOKEN, token)
        local.member = member
        _state.update {
            val updated = it.copy(member = member, signedIn = token != null && member != null)
            // Signing out, or no longer being marked an officer, takes the Officers tab away.
            if (updated.selectedTab in updated.visibleTabs) updated else updated.copy(selectedTab = AppTab.HOME)
        }
        WidgetStore.update(context) { it.copy(member = member?.let(::widgetMember)) }
    }

    private fun widgetMember(m: MemberProfile) = WidgetMember(m)

    private companion object {
        const val TOKEN = "session"
    }
}
