package com.bismancatholic.cathedralknights.core

import kotlinx.serialization.Serializable
import java.time.Instant
import java.time.format.DateTimeFormatter
import java.time.temporal.ChronoUnit
import java.util.Locale

// What the app shares with its home screen widgets. The app saves a snapshot whenever it refreshes or the
// member signs in or out; the widgets read it. Only the member's own card details go in, never the sign-in token.

@Serializable
data class WidgetEvent(
    val id: String,
    val title: String,
    @Serializable(with = InstantSerializer::class) val start: Instant,
    @Serializable(with = InstantSerializer::class) val end: Instant,
    val allDay: Boolean,
    val location: String = "",
    val category: EventCategory,
    val source: EventSource = EventSource.COUNCIL,
) {
    constructor(e: CalendarEvent) : this(e.id, e.title, e.start, e.end, e.allDay, e.location, e.category, e.source)

    val isCouncilMeeting: Boolean get() = category == EventCategory.MEETING && source == EventSource.COUNCIL
    fun isHappening(at: Instant): Boolean = !allDay && !start.isAfter(at) && at.isBefore(end)

    /** "7:00 PM", or "All day". */
    val timeText: String get() = if (allDay) "All day" else Formats.time(start)

    /** "Today · 7:00 PM", or "Now · until 8:00 PM" while it's on. */
    fun whenText(at: Instant): String =
        if (isHappening(at)) "Now · until ${Formats.time(end)}" else "${WidgetSchedule.dayLabel(start, at)} · $timeText"

    /** "WED", for the date badge. */
    val weekdayBadge: String get() = DateTimeFormatter.ofPattern("EEE", Locale.getDefault()).withZone(CouncilZone).format(start).uppercase()

    /** "16", for the date badge. */
    val dayBadge: String get() = DateTimeFormatter.ofPattern("d").withZone(CouncilZone).format(start)
}

@Serializable
data class WidgetMessage(
    val id: Int,
    val title: String,
    val body: String,
    val author: String? = null,
    @Serializable(with = InstantSerializer::class) val postedAt: Instant,
    /** When officers set it to stop showing. Missing from snapshots saved before 1.6. */
    @Serializable(with = InstantSerializer::class) val expiresAt: Instant? = null,
    /** Kept at the top until it expires. Missing from snapshots saved before 1.6. */
    val pinned: Boolean = false,
    /** Meant for some members only, so it goes once he signs out. Missing from snapshots saved before 1.6. */
    val limited: Boolean = false,
) {
    constructor(m: CouncilMessage) : this(m.id, m.title, m.body, m.author, m.postedAt, m.expiresAt, m.pinned, m.limited)

    fun isLive(at: Instant = Instant.now()): Boolean = expiresAt?.isAfter(at) ?: true
}

@Serializable
data class WidgetMember(
    val name: String,
    val memberNumber: String,
    val degree: Int,
    val councilNumber: String,
    val duesPaidThrough: Int,
    val duesCurrent: Boolean,
    val recurringDues: Boolean,
) {
    constructor(m: MemberProfile) : this(m.name, m.memberNumber, m.degree, m.councilNumber, m.duesPaidThrough, m.duesCurrent, m.paysRecurringDues)

    val degreeTitle: String get() = listOf("", "First", "Second", "Third", "Fourth").getOrElse(degree) { "" }
    val nextRecurringPayment: Int? get() = if (recurringDues && duesCurrent) duesPaidThrough + 1 else null
}

@Serializable
data class WidgetSnapshot(
    val councilNumber: String? = null,
    val events: List<WidgetEvent> = emptyList(),
    val messages: List<WidgetMessage> = emptyList(),
    val member: WidgetMember? = null,
    @Serializable(with = InstantSerializer::class) val contentUpdated: Instant? = null,
) {
    companion object {
        /** About two months of events (enough for the next monthly meeting) and the newest messages. */
        const val EVENT_DAYS = 60L
        const val MAX_EVENTS = 60
        const val MAX_MESSAGES = 3
    }

    fun withEvents(events: List<WidgetEvent>, at: Instant): WidgetSnapshot {
        val horizon = at.plus(EVENT_DAYS, ChronoUnit.DAYS)
        return copy(
            events = events.filter { it.end.isAfter(at) && it.start.isBefore(horizon) }.sortedBy { it.start }.take(MAX_EVENTS),
            contentUpdated = at,
        )
    }

    /** The messages to show, the pinned one first, then newest first. */
    fun withMessages(messages: List<WidgetMessage>, at: Instant = Instant.now()): WidgetSnapshot =
        copy(messages = messages.filter { it.isLive(at) }.sortedWith(compareByDescending<WidgetMessage> { it.pinned }.thenByDescending { it.postedAt }).take(MAX_MESSAGES))

    /** After signing out: messages meant for some members go. */
    fun withoutLimitedMessages(): WidgetSnapshot = copy(messages = messages.filterNot { it.limited })

    /** The saved messages still showing: one can expire before the next refresh. */
    fun liveMessages(at: Instant = Instant.now()): List<WidgetMessage> = messages.filter { it.isLive(at) }

    val council: String get() = councilNumber ?: member?.councilNumber ?: "6540"
}

/** Which events the widgets show. All days are the council's days (Central). */
object WidgetSchedule {
    /**
     * Events that haven't ended, soonest first. Multi-day events that started before today (like a drive)
     * are left out so they don't hold the "next event" spot for weeks.
     */
    fun upcoming(events: List<WidgetEvent>, at: Instant): List<WidgetEvent> {
        val today = Formats.day(at).atStartOfDay(CouncilZone).toInstant()
        return events.filter { it.end.isAfter(at) && !it.start.isBefore(today) }.sortedBy { it.start }
    }

    /** Upcoming events from today through the next six days. */
    fun week(events: List<WidgetEvent>, at: Instant): List<WidgetEvent> {
        val weekEnd = Formats.day(at).plusDays(7).atStartOfDay(CouncilZone).toInstant()
        return upcoming(events, at).filter { it.start.isBefore(weekEnd) }
    }

    fun nextMeeting(events: List<WidgetEvent>, at: Instant): WidgetEvent? =
        upcoming(events, at).firstOrNull { it.isCouncilMeeting }

    /** "Today", "Tomorrow", a weekday this week, or "Wed, Dec 16". */
    fun dayLabel(day: Instant, relativeTo: Instant): String {
        val offset = ChronoUnit.DAYS.between(Formats.day(relativeTo), Formats.day(day))
        return when (offset) {
            0L -> "Today"
            1L -> "Tomorrow"
            in 2..6 -> DateTimeFormatter.ofPattern("EEEE", Locale.getDefault()).withZone(CouncilZone).format(day)
            else -> Formats.shortDate(day)
        }
    }
}
