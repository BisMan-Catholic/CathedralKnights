package com.bismancatholic.cathedralknights

import android.app.Application
import com.bismancatholic.cathedralknights.reminders.ReminderScheduler
import com.bismancatholic.cathedralknights.work.RefreshWorker

class CathedralKnightsApplication : Application() {
    /** The app's one model, shared by the activity, the reminder receivers, the refresh worker and the widgets. */
    val model: AppModel by lazy { AppModel(this) }

    override fun onCreate() {
        super.onCreate()
        ReminderScheduler.createChannels(this)
        RefreshWorker.schedule(this)
    }
}

/** The shared model from any context. */
val android.content.Context.appModel: AppModel
    get() = (applicationContext as CathedralKnightsApplication).model
