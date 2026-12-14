package com.bismancatholic.cathedralknights.data

import android.content.Context
import com.bismancatholic.cathedralknights.core.ApiClient
import com.bismancatholic.cathedralknights.core.AppTab
import com.bismancatholic.cathedralknights.core.MemberProfile
import com.bismancatholic.cathedralknights.core.ReminderPreferences

/** Small settings kept on the phone: tab order, reminder choices, the last message seen and the cached member card. */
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

    var lastSeenMessageId: Int
        get() = prefs.getInt("lastSeenMessageId", 0)
        set(value) = prefs.edit().putInt("lastSeenMessageId", value).apply()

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
