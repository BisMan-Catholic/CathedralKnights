package com.bismancatholic.cathedralknights.reminders

import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent

/** An event reminder's alarm went off. */
class ReminderReceiver : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent) {
        val id = intent.getStringExtra(EXTRA_ID) ?: return
        ReminderScheduler.show(
            context,
            id = id,
            title = intent.getStringExtra(EXTRA_TITLE).orEmpty(),
            body = intent.getStringExtra(EXTRA_BODY).orEmpty(),
            meetingUrl = intent.getStringExtra(EXTRA_MEETING),
        )
    }

    companion object {
        const val EXTRA_ID = "id"
        const val EXTRA_TITLE = "title"
        const val EXTRA_BODY = "body"
        const val EXTRA_MEETING = "meetingUrl"
    }
}
