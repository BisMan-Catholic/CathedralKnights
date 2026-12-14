package com.bismancatholic.cathedralknights.core

import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertNull

class NavigationTest {
    @Test
    fun normalizesSavedTabOrder() {
        val order = AppTab.normalized(listOf("DUES", "HOME", "DUES", "GONE"))
        assertEquals(listOf(AppTab.DUES, AppTab.HOME), order.take(2))
        assertEquals(AppTab.entries.size, order.size)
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
