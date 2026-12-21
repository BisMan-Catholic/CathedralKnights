package com.bismancatholic.cathedralknights

import android.content.Intent
import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.platform.app.InstrumentationRegistry
import androidx.test.uiautomator.By
import androidx.test.uiautomator.UiDevice
import androidx.test.uiautomator.Until
import com.bismancatholic.cathedralknights.core.AppTab
import java.io.File
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith

@RunWith(AndroidJUnit4::class)
class PlayStoreScreenshotsTest {
    @Test
    fun captureListingScreens() {
        val instrumentation = InstrumentationRegistry.getInstrumentation()
        val context = instrumentation.targetContext
        val device = UiDevice.getInstance(instrumentation)
        val intent = Intent(context, MainActivity::class.java)
            .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_CLEAR_TASK)
            .putExtra(MainActivity.EXTRA_STORE_SCREENSHOTS, true)

        context.startActivity(intent)
        val model = (context.applicationContext as CathedralKnightsApplication).model
        assertTrue(
            "Synthetic home screen did not appear.",
            // The emulator has only just booted, so the first launch can be slow.
            device.wait(Until.hasObject(By.text("Vivat Jesus, Brother!")), 30_000),
        )
        assertTrue(
            "Synthetic screenshot event was not loaded.",
            model.state.value.events.any { it.id == "demo-meeting" },
        )
        capture(device, context, "01-home.png")

        listOf(
            Triple(AppTab.CALENDAR, "02-calendar.png", "Council Meeting"),
            Triple(AppTab.MESSAGES, "03-messages.png", "Council Meeting This Week"),
            Triple(AppTab.CARD, "04-card.png", "Membership Card"),
        ).forEach { (tab, filename, expectedText) ->
            instrumentation.runOnMainSync { model.select(tab) }
            assertTrue(
                "$expectedText screen did not appear.",
                device.wait(Until.hasObject(By.text(expectedText)), 10_000),
            )
            capture(device, context, filename)
        }
    }

    private fun capture(device: UiDevice, context: android.content.Context, filename: String) {
        val directory = File(requireNotNull(context.getExternalFilesDir(null)), "play-store-screenshots")
        assertTrue("Could not create screenshot directory.", directory.mkdirs() || directory.isDirectory)
        val screenshot = File(directory, filename)
        assertTrue("Could not capture $filename.", device.takeScreenshot(screenshot))
        assertTrue("$filename was empty.", screenshot.length() > 0)
    }
}
