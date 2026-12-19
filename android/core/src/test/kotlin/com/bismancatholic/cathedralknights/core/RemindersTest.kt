package com.bismancatholic.cathedralknights.core

import java.time.Instant
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertTrue

class RemindersTest {
    private val now = Instant.parse("2026-12-14T12:00:00Z")

    @Test
    fun remindsAnHourBeforeByDefault() {
        val start = Instant.parse("2026-12-16T02:30:00Z") // Tue Dec 15, 8:30 PM Central
        val plan = ReminderPlanner.plan(listOf(event(start = start, location = "Cathedral")), ReminderPreferences(), now)
        assertEquals(1, plan.size)
        assertEquals(start.minusSeconds(3600), plan[0].fireAt)
        assertTrue(plan[0].body.startsWith("Starts at "))
        assertTrue(plan[0].body.endsWith(" · Cathedral"))
    }

    @Test
    fun skipsCategoriesTurnedOffUnlessPinned() {
        val e = event(start = Instant.parse("2026-12-16T02:30:00Z"), category = EventCategory.MENS_GROUP)
        assertEquals(0, ReminderPlanner.plan(listOf(e), ReminderPreferences(), now).size)
        val pinned = ReminderPreferences().togglePinned(e)
        assertEquals(1, ReminderPlanner.plan(listOf(e), pinned, now).size)
    }

    @Test
    fun allDayEventsRemindAtSevenAndEveningBefore() {
        val start = Instant.parse("2026-12-20T06:00:00Z") // midnight Central
        val plan = ReminderPlanner.plan(
            listOf(event(start = start, end = start.plusSeconds(86_400), allDay = true)),
            ReminderPreferences(dayBefore = true), now,
        )
        assertEquals(2, plan.size)
        assertEquals(Instant.parse("2026-12-20T00:00:00Z"), plan[0].fireAt, "6 PM Central the evening before")
        assertEquals(Instant.parse("2026-12-20T13:00:00Z"), plan[1].fireAt, "7 AM Central on the day")
    }

    @Test
    fun nothingWhenDisabledOrPastOrBeyondHorizon() {
        val soon = event(start = Instant.parse("2026-12-16T02:30:00Z"))
        assertEquals(0, ReminderPlanner.plan(listOf(soon), ReminderPreferences(enabled = false), now).size)
        assertEquals(0, ReminderPlanner.plan(listOf(event(start = now.minusSeconds(60))), ReminderPreferences(), now).size)
        assertEquals(0, ReminderPlanner.plan(listOf(event(start = now.plusSeconds(40L * 86_400))), ReminderPreferences(), now).size)
    }

    @Test
    fun capsPendingReminders() {
        val events = (1..100).map { event(id = "e$it", uid = "u$it", start = now.plusSeconds(it * 3600L * 5)) }
        assertEquals(ReminderPlanner.MAX_PENDING, ReminderPlanner.plan(events, ReminderPreferences(), now).size)
    }

    @Test
    fun leadLabels() {
        assertEquals("At start time", ReminderPreferences.leadLabel(0))
        assertEquals("1 hour before", ReminderPreferences.leadLabel(60))
        assertEquals("2 hours before", ReminderPreferences.leadLabel(120))
        assertEquals("1 day before", ReminderPreferences.leadLabel(1440))
        assertEquals("15 minutes before", ReminderPreferences.leadLabel(15))
    }
}
