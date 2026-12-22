package com.bismancatholic.cathedralknights.widgets

import android.content.Context
import androidx.compose.ui.unit.dp
import androidx.glance.GlanceId
import androidx.glance.GlanceModifier
import androidx.glance.appwidget.GlanceAppWidget
import androidx.glance.appwidget.GlanceAppWidgetReceiver
import androidx.glance.appwidget.provideContent
import androidx.glance.layout.Column
import androidx.glance.layout.Row
import androidx.glance.layout.Spacer
import androidx.glance.layout.fillMaxWidth
import androidx.glance.layout.height
import androidx.glance.layout.width
import androidx.glance.text.Text
import com.bismancatholic.cathedralknights.core.AppLink
import com.bismancatholic.cathedralknights.core.Formats
import com.bismancatholic.cathedralknights.core.WidgetSchedule
import java.time.Instant

// The four home screen widgets, matching the iPhone app's: Next Event, Council Message, Member Card and Overview.
// Each reads the snapshot the app saves (WidgetStore), so it works offline and never holds the sign-in token.

/** The next council event, with its day and time. Opens the calendar. */
class NextEventWidget : GlanceAppWidget() {
    override suspend fun provideGlance(context: Context, id: GlanceId) {
        val snap = WidgetStore.load(context)
        provideContent {
            val now = Instant.now()
            val next = WidgetSchedule.upcoming(snap.events, now).firstOrNull()
            WidgetFrame(open(context, AppLink.Calendar)) {
                Column {
                    WidgetHeader("Next up")
                    Spacer(GlanceModifier.height(8.dp))
                    if (next == null) {
                        EmptyText("No upcoming events. Open the app to refresh.")
                    } else {
                        Text(next.title, style = style(16, bold = true), maxLines = 3)
                        Spacer(GlanceModifier.height(4.dp))
                        Text(next.whenText(now), style = style(13, WidgetColors.gold), maxLines = 1)
                        if (next.location.isNotEmpty()) Text(next.location, style = style(12, WidgetColors.faded), maxLines = 1)
                    }
                }
            }
        }
    }
}

/** The newest message from the Grand Knight and officers. Opens it in Messages. */
class CouncilMessageWidget : GlanceAppWidget() {
    override suspend fun provideGlance(context: Context, id: GlanceId) {
        val snap = WidgetStore.load(context)
        provideContent {
            val message = snap.liveMessages().firstOrNull()
            WidgetFrame(open(context, AppLink.Messages(message?.id))) {
                Column {
                    WidgetHeader("From the Council")
                    Spacer(GlanceModifier.height(8.dp))
                    if (message == null) {
                        EmptyText("No messages yet.")
                    } else {
                        Text(message.title, style = style(15, bold = true), maxLines = 2)
                        Spacer(GlanceModifier.height(4.dp))
                        Text(message.body, style = style(13, WidgetColors.faded), maxLines = 4)
                        Spacer(GlanceModifier.height(4.dp))
                        Text(
                            listOfNotNull(message.author, Formats.relative(message.postedAt)).joinToString(" · "),
                            style = style(11, WidgetColors.gold), maxLines = 1,
                        )
                    }
                }
            }
        }
    }
}

/** The member's name, number and dues, for a quick look. Opens the Card tab. */
class MemberCardWidget : GlanceAppWidget() {
    override suspend fun provideGlance(context: Context, id: GlanceId) {
        val snap = WidgetStore.load(context)
        provideContent {
            val member = snap.member
            WidgetFrame(open(context, AppLink.Card)) {
                Column {
                    WidgetHeader("Council ${snap.council}")
                    Spacer(GlanceModifier.height(8.dp))
                    if (member == null) {
                        EmptyText("Sign in on the Card tab to see your membership card here.")
                    } else {
                        Text(member.name, style = style(16, bold = true), maxLines = 2)
                        // A member who's behind gets no card until he pays or taps "I just paid my dues" in the app.
                        if (member.duesCurrent) Text("No. ${member.memberNumber}", style = style(13, WidgetColors.faded), maxLines = 1)
                        Spacer(GlanceModifier.height(6.dp))
                        val dues = when {
                            !member.duesCurrent -> "Card on hold: dues paid through ${member.duesPaidThrough}"
                            member.nextRecurringPayment != null -> "Paid through ${member.duesPaidThrough} · renews Jan 1"
                            else -> "Paid through ${member.duesPaidThrough}"
                        }
                        Text(dues, style = style(12, if (member.duesCurrent) WidgetColors.gold else WidgetColors.red, bold = true), maxLines = 2)
                    }
                }
            }
        }
    }
}

/** A larger widget: the next council meeting, the week ahead and the newest message. */
class OverviewWidget : GlanceAppWidget() {
    override suspend fun provideGlance(context: Context, id: GlanceId) {
        val snap = WidgetStore.load(context)
        provideContent {
            val now = Instant.now()
            val meeting = WidgetSchedule.nextMeeting(snap.events, now)
            val week = WidgetSchedule.week(snap.events, now).filter { it.id != meeting?.id }.take(3)
            val message = snap.liveMessages().firstOrNull()
            WidgetFrame(openApp(context)) {
                Column(modifier = GlanceModifier.fillMaxWidth()) {
                    WidgetHeader("Cathedral Knights · Council ${snap.council}")
                    Spacer(GlanceModifier.height(10.dp))
                    if (meeting != null) {
                        Text("NEXT COUNCIL MEETING", style = style(10, WidgetColors.gold, bold = true))
                        EventLine(meeting, now)
                        Spacer(GlanceModifier.height(10.dp))
                    }
                    Text("THIS WEEK", style = style(10, WidgetColors.gold, bold = true))
                    if (week.isEmpty()) EmptyText("Nothing else this week.")
                    week.forEach { e ->
                        Row {
                            Text(e.weekdayBadge, style = style(11, WidgetColors.gold, bold = true))
                            Spacer(GlanceModifier.width(8.dp))
                            EventLine(e, now)
                        }
                        Spacer(GlanceModifier.height(4.dp))
                    }
                    if (message != null) {
                        Spacer(GlanceModifier.height(6.dp))
                        Text("FROM THE COUNCIL", style = style(10, WidgetColors.gold, bold = true))
                        Text(message.title, style = style(13, bold = true), maxLines = 1)
                        Text(message.body, style = style(12, WidgetColors.faded), maxLines = 2)
                    }
                }
            }
        }
    }
}

class NextEventWidgetReceiver : GlanceAppWidgetReceiver() {
    override val glanceAppWidget: GlanceAppWidget = NextEventWidget()
}

class CouncilMessageWidgetReceiver : GlanceAppWidgetReceiver() {
    override val glanceAppWidget: GlanceAppWidget = CouncilMessageWidget()
}

class MemberCardWidgetReceiver : GlanceAppWidgetReceiver() {
    override val glanceAppWidget: GlanceAppWidget = MemberCardWidget()
}

class OverviewWidgetReceiver : GlanceAppWidgetReceiver() {
    override val glanceAppWidget: GlanceAppWidget = OverviewWidget()
}
