package com.bismancatholic.cathedralknights.data

import android.content.Context
import com.bismancatholic.cathedralknights.core.ApiClient
import com.bismancatholic.cathedralknights.core.AppTab
import com.bismancatholic.cathedralknights.core.MemberProfile
import com.bismancatholic.cathedralknights.core.ReminderPreferences

/** Small settings kept on the phone: tab order, reminder choices, the messages read and the cached member card. */
class LocalStore(context: Context) {
    private val prefs = context.getSharedPreferences("settings", Context.MODE_PRIVATE)
    private val json = ApiClient.json

    var tabOrder: List<AppTab>
        get() = AppTab.normalized(prefs.getString("tabOrder", null)?.split(',').orEmpty())
        set(value) = prefs.edit().putString("tabOrder", value.joinToString(",") { it.name }).apply()

    var reminderPrefs: ReminderPreferences
        get() = prefs.getString("reminderPreferences", null)
            ?.let { runCatching { json.decodeFromString<ReminderPreferences>(it) }.getOrNull() } ?: ReminderPreferences()
        set(value) = prefs.edit().putString("reminderPreferences", json.encodeToString(ReminderPreferences.serializer(), value)).apply()

    /** The newest message seen, from versions up to 1.5, which counted everything up to it as read. 0 once carried over. */
    var lastSeenMessageId: Int
        get() = prefs.getInt("lastSeenMessageId", 0)
        set(value) = prefs.edit().apply { if (value == 0) remove("lastSeenMessageId") else putInt("lastSeenMessageId", value) }.apply()

    /** The council messages he has read on this phone. */
    var readMessageIds: Set<Int>
        get() = prefs.getStringSet("readMessageIds", emptySet()).orEmpty().mapNotNull { it.toIntOrNull() }.toSet()
        set(value) = prefs.edit().putStringSet("readMessageIds", value.map { it.toString() }.toSet()).apply()

    /** The messages whose open was sent to the council's server, so each is sent once. */
    var reportedMessageIds: Set<Int>
        get() = prefs.getStringSet("reportedMessageIds", emptySet()).orEmpty().mapNotNull { it.toIntOrNull() }.toSet()
        set(value) = prefs.edit().putStringSet("reportedMessageIds", value.map { it.toString() }.toSet()).apply()

    /** A random code made once on this phone for the message open counts: not the member number, and not tied to him. */
    val messageReader: String
        get() = prefs.getString("messageReaderId", null) ?: java.util.UUID.randomUUID().toString().also {
            prefs.edit().putString("messageReaderId", it).apply()
        }

    /** The member's card, so it still shows offline. Not secret, but only the member's own details. */
    var member: MemberProfile?
        get() = prefs.getString("member", null)?.let { runCatching { json.decodeFromString<MemberProfile>(it) }.getOrNull() }
        set(value) = prefs.edit().apply {
            if (value == null) remove("member") else putString("member", json.encodeToString(MemberProfile.serializer(), value))
        }.apply()

    /** Reminder alarms currently set, so they can be cancelled when the plan changes. */
    var scheduledReminderIds: Set<String>
        get() = prefs.getStringSet("scheduledReminders", emptySet()).orEmpty()
        set(value) = prefs.edit().putStringSet("scheduledReminders", value).apply()
}
