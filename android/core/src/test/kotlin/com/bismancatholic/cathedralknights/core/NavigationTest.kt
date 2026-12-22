package com.bismancatholic.cathedralknights.core

import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFalse
import kotlin.test.assertNull

class NavigationTest {
    @Test
    fun newsHasItsOwnTabAfterTheFirstFour() {
        assertEquals(listOf(AppTab.HOME, AppTab.CALENDAR, AppTab.MESSAGES, AppTab.CARD, AppTab.NEWS), AppTab.defaultOrder.take(5))
    }

    @Test
    fun normalizesSavedTabOrder() {
        val order = AppTab.normalized(listOf("DUES", "HOME", "DUES", "GONE"))
        assertEquals(listOf(AppTab.DUES, AppTab.HOME), order.take(2))
        assertEquals(AppTab.entries.size, order.size)
    }

    @Test
    fun officersTabOnlyForOfficers() {
        val order = AppTab.normalized(listOf("OFFICERS", "HOME"))
        assertEquals(listOf(AppTab.OFFICERS, AppTab.HOME), order.take(2))
        assertEquals(AppTab.HOME, AppTab.visible(order, isOfficer = false).first())
        assertFalse(AppTab.OFFICERS in AppTab.visible(order, isOfficer = false))
        assertEquals(order, AppTab.visible(order, isOfficer = true))
        // A saved order from before Officers existed puts it at the end, just before About.
        assertEquals(listOf(AppTab.OFFICERS, AppTab.ABOUT), AppTab.normalized(listOf("HOME", "JOIN")).takeLast(2))
    }

    @Test
    fun aboutIsTheLastTabAndJoinsAnOlderSavedOrder() {
        assertEquals(AppTab.ABOUT, AppTab.defaultOrder.last())
        assertEquals("About", AppTab.ABOUT.title)
        // A member who arranged his tabs before About existed gets it last, under More, for members and officers alike.
        val order = AppTab.normalized(listOf("CARD", "HOME", "OFFICERS"))
        assertEquals(AppTab.ABOUT, order.last())
        assertEquals(AppTab.ABOUT, AppTab.visible(order, isOfficer = false).last())
    }

    @Test
    fun officersLinkPolicy() {
        val home = "https://cathedralknights.app/admin"
        val p = OfficersLinkPolicy
        assertEquals(OfficersLinkPolicy.Action.Load, p.action("https://cathedralknights.app/admin/roster", home, tapped = true))
        assertEquals(OfficersLinkPolicy.Action.Load, p.action("https://CathedralKnights.app/v/abc", home, tapped = false))
        assertEquals(OfficersLinkPolicy.Action.Load, p.action("about:blank", home, tapped = false))
        assertEquals(OfficersLinkPolicy.Action.OpenOutside("https://example.com/a"), p.action("https://example.com/a", home, tapped = true))
        assertEquals(OfficersLinkPolicy.Action.Ignore, p.action("https://example.com/a", home, tapped = false))
        assertEquals(OfficersLinkPolicy.Action.Ignore, p.action("http://cathedralknights.app/admin", home, tapped = false))
        assertEquals(OfficersLinkPolicy.Action.OpenOutside("mailto:gk@example.com"), p.action("mailto:gk@example.com", home, tapped = true))
        assertEquals(OfficersLinkPolicy.Action.Ignore, p.action(null, home, tapped = true))
    }

    @Test
    fun officersDownloadNames() {
        val p = OfficersLinkPolicy
        assertEquals("roster-shown-2026-12-17.csv", p.fileName("attachment; filename=\"roster-shown-2026-12-17.csv\"", "https://x/admin/roster.csv"))
        assertEquals("pending.csv", p.fileName("attachment; filename=pending.csv", "https://x/a"))
        assertEquals("Mitglieder.csv", p.fileName("attachment; filename*=UTF-8''Mitglieder.csv", "https://x/a"))
        assertEquals("roster.csv", p.fileName(null, "https://x/admin/roster.csv?only=1"))
        assertEquals("evil.csv", p.fileName("attachment; filename=\"../../evil.csv\"", "https://x/a"))
        assertEquals("download", p.fileName(null, "https://x/"))
    }

    @Test
    fun parsesAppLinks() {
        assertEquals(AppLink.Calendar, AppLink.parse("cathedralknights://calendar"))
        assertEquals(AppLink.Messages(12), AppLink.parse("cathedralknights://messages?id=12"))
        assertEquals(AppLink.Messages(null), AppLink.parse("https://app.cathedralknights.church/messages"))
        assertEquals(AppLink.Calendar, AppLink.parse("https://cathedralknights.app/events/abc"))
        assertEquals(AppLink.Card, AppLink.parse("https://app.cathedralknights.church/card"))
        assertEquals(AppLink.Card, AppLink.parse("cathedralknights://wallet"))
        assertEquals(AppLink.Join, AppLink.parse("https://app.cathedralknights.church/join?src=qr"))
        assertNull(AppLink.parse("https://app.cathedralknights.church/privacy"))
        assertNull(AppLink.parse(null))
        assertEquals(AppLink.Messages(7), AppLink.parse(AppLink.Messages(7).toUri()))
    }

    @Test
    fun resourcesLinkPolicy() {
        val home = "https://cathedralknights.church/resources"
        val p = ResourcesLinkPolicy
        assertEquals(ResourcesLinkPolicy.Action.Load, p.action("https://www.cathedralknights.church/other", home, isMainFrame = true, tapped = true))
        assertEquals(ResourcesLinkPolicy.Action.OpenInBrowser("https://example.com/a"), p.action("https://example.com/a", home, isMainFrame = true, tapped = true))
        assertEquals(ResourcesLinkPolicy.Action.Load, p.action("https://example.com/player", home, isMainFrame = false, tapped = true))
        assertEquals(ResourcesLinkPolicy.Action.Load, p.action("https://example.com/redirect", home, isMainFrame = true, tapped = false))
        assertEquals(ResourcesLinkPolicy.Action.OpenOutside("mailto:a@example.com"), p.action("mailto:a@example.com", home, isMainFrame = true, tapped = true))
        assertEquals(ResourcesLinkPolicy.Action.Ignore, p.action("tel:5551234", home, isMainFrame = true, tapped = false))
        assertEquals(ResourcesLinkPolicy.Action.Ignore, p.action("about:blank", home, isMainFrame = true, tapped = false))
        assertEquals(ResourcesLinkPolicy.Action.Load, p.action("about:blank", home, isMainFrame = false, tapped = false))
    }
}
