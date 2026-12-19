package com.bismancatholic.cathedralknights.reminders

import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import com.bismancatholic.cathedralknights.work.RefreshWorker

/** Android clears alarms when the phone restarts or the app updates; this puts the reminders back. */
class RestartReceiver : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent) {
        when (intent.action) {
            Intent.ACTION_BOOT_COMPLETED, Intent.ACTION_MY_PACKAGE_REPLACED -> {
                ReminderScheduler.restore(context)
                RefreshWorker.schedule(context)
            }
        }
    }
}
