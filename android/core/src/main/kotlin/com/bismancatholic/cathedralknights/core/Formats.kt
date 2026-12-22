package com.bismancatholic.cathedralknights.core

import java.time.Instant
import java.time.LocalDate
import java.time.format.DateTimeFormatter
import java.util.Locale

/** Dates and times as the app shows them, always in the council's time zone. */
object Formats {
    private fun pattern(p: String) = DateTimeFormatter.ofPattern(p, Locale.getDefault()).withZone(CouncilZone)

    /** "8:30 PM" */
    fun time(instant: Instant): String = pattern("h:mm a").format(instant)

    /** "Thu, Dec 24" */
    fun shortDate(instant: Instant): String = pattern("EEE, MMM d").format(instant)

    /** "Wed, Dec 16 · 8:30 PM", or "Wed, Dec 16" for all-day events. */
    fun eventString(instant: Instant, allDay: Boolean = false): String =
        if (allDay) shortDate(instant) else "${shortDate(instant)} · ${time(instant)}"

    /** "Wednesday, December 16, 2026" */
    fun longDay(day: LocalDate): String = DateTimeFormatter.ofPattern("EEEE, MMMM d, yyyy", Locale.getDefault()).format(day)

    /** "Dec 16, 2026" */
    fun mediumDate(instant: Instant): String = pattern("MMM d, yyyy").format(instant)

    /** "December 2026", for the News tab's month headings. */
    fun monthYear(instant: Instant): String = pattern("MMMM yyyy").format(instant)

    /** The council day an instant falls on. */
    fun day(instant: Instant): LocalDate = instant.atZone(CouncilZone).toLocalDate()

    /** "Today", "Tomorrow" or "Wednesday, December 16, 2026". */
    fun dayTitle(day: LocalDate, now: Instant = Instant.now()): String {
        val today = day(now)
        return when (day) {
            today -> "Today"
            today.plusDays(1) -> "Tomorrow"
            else -> longDay(day)
        }
    }

    /** "5 minutes ago", "2 days ago", like the iOS relative date. */
    fun relative(instant: Instant, now: Instant = Instant.now()): String {
        val seconds = (now.epochSecond - instant.epochSecond).coerceAtLeast(0)
        fun plural(n: Long, unit: String) = "$n $unit${if (n == 1L) "" else "s"} ago"
        return when {
            seconds < 60 -> "now"
            seconds < 3_600 -> plural(seconds / 60, "minute")
            seconds < 86_400 -> plural(seconds / 3_600, "hour")
            seconds < 2 * 86_400 -> "yesterday"
            seconds < 30 * 86_400 -> plural(seconds / 86_400, "day")
            else -> mediumDate(instant)
        }
    }
}
