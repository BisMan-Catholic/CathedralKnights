package com.bismancatholic.cathedralknights.reminders

import android.Manifest
import android.app.AlarmManager
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.os.Build
import android.net.Uri
import androidx.core.app.NotificationCompat
import androidx.core.app.NotificationManagerCompat
import androidx.core.content.ContextCompat
import com.bismancatholic.cathedralknights.MainActivity
import com.bismancatholic.cathedralknights.R
import com.bismancatholic.cathedralknights.core.ApiClient
import com.bismancatholic.cathedralknights.core.AppLink
import com.bismancatholic.cathedralknights.core.CalendarEvent
import com.bismancatholic.cathedralknights.core.ReminderPlanner
import com.bismancatholic.cathedralknights.core.ReminderPreferences
import kotlinx.serialization.Serializable
import kotlinx.serialization.builtins.ListSerializer

/** A reminder as it's kept on the phone, so it can be put back after a restart without the network. */
@Serializable
data class SavedReminder(
    val id: String,
    val fireAtMillis: Long,
    val title: String,
    val body: String,
    val meetingUrl: String? = null,
)

/**
 * Event reminders as Android alarms: the planner (shared, tested in :core) picks what to remind about, and this
 * sets one alarm per reminder. The Android counterpart of the iOS local notifications.
 */
object ReminderScheduler {
    const val CHANNEL_REMINDERS = "reminders"
    const val CHANNEL_MESSAGES = "messages"
    private const val PREFS = "reminders"
    private const val KEY_PLAN = "plan"
    private val planSerializer = ListSerializer(SavedReminder.serializer())

    fun createChannels(context: Context) {
        val nm = context.getSystemService(NotificationManager::class.java)
        nm.createNotificationChannel(
            NotificationChannel(CHANNEL_REMINDERS, context.getString(R.string.channel_reminders), NotificationManager.IMPORTANCE_DEFAULT).apply {
                description = context.getString(R.string.channel_reminders_description)
            }
        )
        nm.createNotificationChannel(
            NotificationChannel(CHANNEL_MESSAGES, context.getString(R.string.channel_messages), NotificationManager.IMPORTANCE_HIGH).apply {
                description = context.getString(R.string.channel_messages_description)
            }
        )
    }

    fun reschedule(context: Context, events: List<CalendarEvent>, prefs: ReminderPreferences) {
        val plan = ReminderPlanner.plan(events, prefs).map {
            SavedReminder(it.id, it.fireAt.toEpochMilli(), it.title, it.body, it.meetingUrl)
        }
        val store = context.getSharedPreferences(PREFS, Context.MODE_PRIVATE)
        val old = load(context)
        old.filter { o -> plan.none { it.id == o.id } }.forEach { cancel(context, it) }
        plan.forEach { arm(context, it) }
        store.edit().putString(KEY_PLAN, ApiClient.json.encodeToString(planSerializer, plan)).apply()
    }

    /** Puts the saved alarms back, after the phone restarts or the app updates. */
    fun restore(context: Context) {
        val now = System.currentTimeMillis()
        load(context).filter { it.fireAtMillis > now }.forEach { arm(context, it) }
    }

    private fun load(context: Context): List<SavedReminder> =
        context.getSharedPreferences(PREFS, Context.MODE_PRIVATE).getString(KEY_PLAN, null)
            ?.let { runCatching { ApiClient.json.decodeFromString(planSerializer, it) }.getOrNull() }
            .orEmpty()

    private fun arm(context: Context, r: SavedReminder) {
        val am = context.getSystemService(AlarmManager::class.java)
        // Not exact to the second, but allowed through Doze, and no special alarm permission is needed.
        am.setAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, r.fireAtMillis, pending(context, r))
    }

    private fun cancel(context: Context, r: SavedReminder) {
        context.getSystemService(AlarmManager::class.java).cancel(pending(context, r))
    }

    private fun pending(context: Context, r: SavedReminder): PendingIntent {
        val intent = Intent(context, ReminderReceiver::class.java)
            .setData(Uri.parse("cathedralknights-reminder://${Uri.encode(r.id)}"))
            .putExtra(ReminderReceiver.EXTRA_ID, r.id)
            .putExtra(ReminderReceiver.EXTRA_TITLE, r.title)
            .putExtra(ReminderReceiver.EXTRA_BODY, r.body)
            .putExtra(ReminderReceiver.EXTRA_MEETING, r.meetingUrl)
        return PendingIntent.getBroadcast(context, r.id.hashCode(), intent, PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE)
    }

    /** Shows one reminder. Tapping it opens the calendar, or the online meeting when there is one. */
    fun show(context: Context, id: String, title: String, body: String, meetingUrl: String?) {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU &&
            ContextCompat.checkSelfPermission(context, Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED
        ) return
        if (!NotificationManagerCompat.from(context).areNotificationsEnabled()) return
        val open = if (meetingUrl != null) Intent(Intent.ACTION_VIEW, Uri.parse(meetingUrl))
        else Intent(Intent.ACTION_VIEW, Uri.parse(AppLink.Calendar.toUri()), context, MainActivity::class.java)
        val tap = PendingIntent.getActivity(context, id.hashCode(), open, PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE)
        val notification = NotificationCompat.Builder(context, CHANNEL_REMINDERS)
            .setSmallIcon(R.drawable.ic_notification)
            .setColor(context.getColor(R.color.navy))
            .setContentTitle(title)
            .setContentText(body)
            .setStyle(NotificationCompat.BigTextStyle().bigText(body))
            .setContentIntent(tap)
            .setAutoCancel(true)
            .setCategory(NotificationCompat.CATEGORY_REMINDER)
            .build()
        try {
            NotificationManagerCompat.from(context).notify(id, 0, notification)
        } catch (_: SecurityException) {
            // Notifications were turned off between the check and the post.
        }
    }
}
