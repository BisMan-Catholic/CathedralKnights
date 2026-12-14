package com.bismancatholic.cathedralknights.widgets

import android.content.Context
import androidx.glance.appwidget.updateAll
import com.bismancatholic.cathedralknights.core.ApiClient
import com.bismancatholic.cathedralknights.core.CalendarEvent
import com.bismancatholic.cathedralknights.core.CouncilConfig
import com.bismancatholic.cathedralknights.core.CouncilMessage
import com.bismancatholic.cathedralknights.core.WidgetEvent
import com.bismancatholic.cathedralknights.core.WidgetMessage
import com.bismancatholic.cathedralknights.core.WidgetSnapshot
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.launch
import java.time.Instant

/**
 * What the app shares with its home screen widgets: upcoming events, the newest council messages and the
 * member's card details (never the sign-in token). Saved on the phone so the widgets work offline.
 */
object WidgetStore {
    private const val PREFS = "widgets"
    private const val KEY = "snapshot"
    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.Default)

    fun load(context: Context): WidgetSnapshot =
        context.getSharedPreferences(PREFS, Context.MODE_PRIVATE).getString(KEY, null)
            ?.let { runCatching { ApiClient.json.decodeFromString<WidgetSnapshot>(it) }.getOrNull() }
            ?: WidgetSnapshot()

    @Synchronized
    fun update(context: Context, transform: (WidgetSnapshot) -> WidgetSnapshot) {
        val old = load(context)
        val new = transform(old)
        if (new == old) return
        context.getSharedPreferences(PREFS, Context.MODE_PRIVATE).edit()
            .putString(KEY, ApiClient.json.encodeToString(WidgetSnapshot.serializer(), new)).apply()
        reloadAll(context)
    }

    /** Saves whatever the last refresh brought back; anything that failed (null) keeps its old value. */
    fun publish(context: Context, config: CouncilConfig?, events: List<CalendarEvent>?, messages: List<CouncilMessage>?) =
        update(context) { snap ->
            var s = snap
            if (config != null) s = s.copy(councilNumber = config.council.number)
            if (events != null) s = s.withEvents(events.map { WidgetEvent(it) }, Instant.now())
            if (messages != null) s = s.withMessages(messages.map { WidgetMessage(it) })
            s
        }

    fun reloadAll(context: Context) {
        val app = context.applicationContext
        scope.launch {
            runCatching {
                NextEventWidget().updateAll(app)
                CouncilMessageWidget().updateAll(app)
                MemberCardWidget().updateAll(app)
                OverviewWidget().updateAll(app)
            }
        }
    }
}
