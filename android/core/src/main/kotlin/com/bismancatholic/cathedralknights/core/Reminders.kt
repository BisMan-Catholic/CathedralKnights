package com.bismancatholic.cathedralknights.core

import kotlinx.serialization.Serializable
import java.time.Instant
import java.time.LocalTime
import java.time.temporal.ChronoUnit

/** What the member wants reminders for. */
@Serializable
data class ReminderPreferences(
    val enabled: Boolean = true,
    /** Minutes before the event; 0 = at start. */
    val leadMinutes: Int = 60,
    /** Also remind at 6 PM the day before. */
    val dayBefore: Boolean = false,
    val categories: Set<EventCategory> = EventCategory.defaultReminders,
    /** Individual events the member tapped "Remind me" on, by uid (covers every occurrence). */
    val pinnedEventUids: Set<String> = emptySet(),
) {
    fun wants(event: CalendarEvent): Boolean =
        enabled && (event.uid in pinnedEventUids || event.category in categories)

    fun togglePinned(event: CalendarEvent): ReminderPreferences =
        copy(pinnedEventUids = if (event.uid in pinnedEventUids) pinnedEventUids - event.uid else pinnedEventUids + event.uid)

    companion object {
        val leadOptions = listOf(0, 15, 30, 60, 120, 1440)

        fun leadLabel(minutes: Int): String = when {
            minutes == 0 -> "At start time"
            minutes == 1440 -> "1 day before"
            minutes >= 60 -> "${minutes / 60} hour${if (minutes >= 120) "s" else ""} before"
            else -> "$minutes minutes before"
        }
    }
}

/** One planned reminder notification. */
data class PlannedReminder(
    val id: String,
    val fireAt: Instant,
    val title: String,
    val body: String,
    val eventId: String,
    val meetingUrl: String?,
)

/** Plans local notifications for upcoming events. Pure, so it can be tested; the app schedules the result. */
object ReminderPlanner {
    const val ID_PREFIX = "event-"

    /** Keep the number of scheduled alarms small. */
    const val MAX_PENDING = 56

    fun plan(
        events: List<CalendarEvent>,
        prefs: ReminderPreferences,
        now: Instant = Instant.now(),
        horizonDays: Long = 30,
    ): List<PlannedReminder> {
        if (!prefs.enabled) return emptyList()
        val horizon = now.plus(horizonDays, ChronoUnit.DAYS)
        val out = mutableListOf<PlannedReminder>()
        for (e in events) {
            if (!e.start.isAfter(now) || !e.start.isBefore(horizon) || !prefs.wants(e)) continue
            val time = if (e.allDay) "today" else "at ${Formats.time(e.start)}"
            val place = if (e.location.isEmpty()) "" else " · ${e.location}"
            val day = Formats.day(e.start)
            val fire = if (e.allDay) day.atTime(LocalTime.of(7, 0)).atZone(CouncilZone).toInstant()
            else e.start.minusSeconds(prefs.leadMinutes * 60L)
            if (fire.isAfter(now)) {
                val lead = "Starts $time"
                out += PlannedReminder(
                    id = "$ID_PREFIX${e.id}",
                    fireAt = fire,
                    title = e.title,
                    body = if (e.meetingUrl != null) "$lead — tap to join online$place" else "$lead$place",
                    eventId = e.id,
                    meetingUrl = e.meetingUrl,
                )
            }
            if (prefs.dayBefore) {
                val evening = day.minusDays(1).atTime(LocalTime.of(18, 0)).atZone(CouncilZone).toInstant()
                if (evening.isAfter(now)) {
                    out += PlannedReminder(
                        id = "$ID_PREFIX${e.id}-eve",
                        fireAt = evening,
                        title = "Tomorrow: ${e.title}",
                        body = if (e.allDay) "All day$place" else "${Formats.time(e.start)}$place",
                        eventId = e.id,
                        meetingUrl = e.meetingUrl,
                    )
                }
            }
        }
        return out.sortedBy { it.fireAt }.take(MAX_PENDING)
    }
}
