package com.bismancatholic.cathedralknights.core

import java.time.Instant
import kotlin.test.Test
import kotlin.test.assertEquals

class WidgetDataTest {
    private val now = Instant.parse("2026-12-14T18:00:00Z") // Mon Dec 14, noon Central

    private fun we(id: String, start: String, end: String, category: EventCategory = EventCategory.SOCIAL, source: EventSource = EventSource.COUNCIL) =
        WidgetEvent(id, id, Instant.parse(start), Instant.parse(end), false, "", category, source)

    @Test
    fun upcomingLeavesOutOngoingMultiDayEvents() {
        val drive = we("drive", "2026-12-10T15:00:00Z", "2026-12-24T23:00:00Z")
        val later = we("later", "2026-12-15T15:00:00Z", "2026-12-15T16:00:00Z")
        assertEquals(listOf("later"), WidgetSchedule.upcoming(listOf(drive, later), now).map { it.id })
    }

    @Test
    fun nextMeetingIsTheCouncils() {
        val parish = we("p", "2026-12-15T15:00:00Z", "2026-12-15T16:00:00Z", EventCategory.MEETING, EventSource.PARISH)
        val council = we("c", "2026-12-16T02:30:00Z", "2026-12-16T04:00:00Z", EventCategory.MEETING)
        assertEquals("c", WidgetSchedule.nextMeeting(listOf(parish, council), now)?.id)
    }

    @Test
    fun weekAndDayLabels() {
        val events = listOf(
            we("today", "2026-12-14T20:00:00Z", "2026-12-14T21:00:00Z"),
            we("tomorrow", "2026-12-15T20:00:00Z", "2026-12-15T21:00:00Z"),
            we("nextWeek", "2026-12-22T20:00:00Z", "2026-12-22T21:00:00Z"),
        )
        assertEquals(listOf("today", "tomorrow"), WidgetSchedule.week(events, now).map { it.id })
        assertEquals("Today", WidgetSchedule.dayLabel(events[0].start, now))
        assertEquals("Tomorrow", WidgetSchedule.dayLabel(events[1].start, now))
    }

    @Test
    fun snapshotKeepsNewestMessages() {
        val msgs = (1..5).map { WidgetMessage(it, "t$it", "b", postedAt = now.minusSeconds(it * 60L)) }
        assertEquals(listOf(1, 2, 3), WidgetSnapshot().withMessages(msgs).messages.map { it.id })
    }
}
