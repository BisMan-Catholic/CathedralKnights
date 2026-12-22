package com.bismancatholic.cathedralknights.core

import java.time.Instant
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFalse
import kotlin.test.assertNull
import kotlin.test.assertTrue

class ModelsTest {
    private val json = ApiClient.json

    @Test
    fun decodesEventsWithFractionalAndPlainDates() {
        val text = """
            {"generatedAt":"2026-12-14T05:00:00.123Z","timeZone":"America/Chicago","events":[
              {"id":"a","uid":"u1","title":"Council Meeting","start":"2026-12-16T02:30:00Z","end":"2026-12-16T04:00:00.000Z",
               "allDay":false,"location":"Cathedral","description":"","url":null,"meetingUrl":"https://meet.example/x",
               "category":"meeting","recurring":true,"source":"council"},
              {"id":"b","uid":"u2","title":"Parish Picnic","start":"2026-12-20T18:00:00Z","end":"2026-12-20T20:00:00Z",
               "allDay":false,"location":"","description":"","category":"social","recurring":false,"source":"parish"},
              {"id":"c","uid":"u3","title":"Something new","start":"2026-12-21T18:00:00Z","end":"2026-12-21T20:00:00Z",
               "allDay":false,"location":"","description":"","category":"brandNewCategory","recurring":false}
            ]}
        """.trimIndent()
        val events = json.decodeFromString<EventsResponse>(text).events
        assertEquals(EventCategory.MEETING, events[0].category)
        assertEquals(Instant.parse("2026-12-16T04:00:00Z"), events[0].end)
        assertEquals(EventCategory.PARISH, events[1].category, "parish events always use the Parish category")
        assertEquals(EventCategory.OTHER, events[2].category, "unknown categories become Other")
        assertEquals(EventSource.COUNCIL, events[2].source, "a missing source counts as the council's")
    }

    @Test
    fun decodesMemberFromOlderServer() {
        val text = """{"memberNumber":"1234567","name":"J. Smith","firstName":"John","lastName":"Smith","degree":3,
            "councilNumber":"6540","assemblyNumber":null,"duesPaidThrough":2026,"validUntil":"2026-12-31T23:59:59.000Z",
            "duesCurrent":true,"passes":["council"]}"""
        val m = json.decodeFromString<MemberProfile>(text)
        assertFalse(m.paysRecurringDues)
        assertNull(m.verifyUrl)
        assertFalse(m.isFourthDegree)
        assertEquals("Third", m.degreeTitle)
        assertNull(m.nextRecurringPayment)
        assertFalse(m.isOfficer)
        assertNull(m.officerTitle)
    }

    @Test
    fun decodesOfficer() {
        val text = """{"memberNumber":"1234567","name":"J. Smith","firstName":"John","lastName":"Smith","degree":3,
            "councilNumber":"6540","assemblyNumber":null,"duesPaidThrough":2026,"validUntil":"2026-12-31T23:59:59.000Z",
            "duesCurrent":true,"passes":["council"],"guest":false,"officer":true,"officerTitle":"Grand Knight, Trustee",
            "officerTitles":["Grand Knight","Trustee"]}"""
        val m = json.decodeFromString<MemberProfile>(text)
        assertTrue(m.isOfficer)
        assertEquals("Grand Knight, Trustee", m.officerTitle)
    }

    @Test
    fun assemblyOfficesShowOnlyOnTheAssemblyCard() {
        val base = """"memberNumber":"1000002","name":"P. Smith","firstName":"Peter","lastName":"Smith","degree":4,
            "councilNumber":"6540","assemblyNumber":"1234","duesPaidThrough":2026,"validUntil":"2026-12-31T23:59:59.000Z",
            "duesCurrent":true,"passes":["council","assembly"]"""
        val old = json.decodeFromString<MemberProfile>("{$base}")
        assertEquals("MEMBER", old.cardLabel(PassKind.ASSEMBLY))
        val one = json.decodeFromString<MemberProfile>("""{$base,"assemblyOfficerTitles":["Faithful Navigator"]}""")
        assertEquals("FAITHFUL NAVIGATOR", one.cardLabel(PassKind.ASSEMBLY))
        assertEquals("MEMBER", one.cardLabel(PassKind.COUNCIL))
        val two = json.decodeFromString<MemberProfile>("""{$base,"assemblyOfficerTitles":["Faithful Navigator","Faithful Scribe"]}""")
        // Too long for the line above his name, so only his highest office shows there.
        assertEquals("FAITHFUL NAVIGATOR", two.cardLabel(PassKind.ASSEMBLY))
    }

    @Test
    fun tapToJoinWindow() {
        val start = Instant.parse("2026-12-16T02:30:00Z")
        val e = event(start = start, end = start.plusSeconds(5400), meetingUrl = "https://meet.example/x")
        assertFalse(e.isJoinable(start.minusSeconds(16 * 60)))
        assertTrue(e.isJoinable(start.minusSeconds(15 * 60)))
        assertTrue(e.isJoinable(start.plusSeconds(5400)))
        assertFalse(e.isJoinable(start.plusSeconds(5401)))
        assertFalse(e.copy(meetingUrl = null).isJoinable(start))
    }

    @Test
    fun configWithoutNewerLinks() {
        val text = """{"council":{"name":"Cathedral Knights","number":"6540","parish":"Cathedral","address":"Somewhere",
            "website":"https://cathedralknights.church","supremeKnight":"Someone","timeZone":"America/Chicago"},
            "links":{"dues":"https://x/d","donate":"https://x/do","prayerRequests":"https://x/p","contact":"https://x/c",
            "groups":"https://x/g","insurance":"https://x/i","volunteer":"https://x/v","join":"https://x/j",
            "website":"https://x","calendarSubscribe":"webcal://x/cal.ics"},"walletEnabled":true,"currentDuesYear":2026}"""
        val c = json.decodeFromString<CouncilConfig>(text)
        assertNull(c.links.resources)
        assertNull(c.links.managePayments)
        assertFalse(c.googleWalletEnabled)
        assertEquals("6540", c.council.number)
    }

    @Test
    fun messageLinksNameEmailAndPhone() {
        assertEquals("Email", MessageLinks.title("mailto:gk@example.test"))
        assertEquals("Call", MessageLinks.title("tel:+17015550100"))
        assertEquals("Open link", MessageLinks.title("https://example.test/x"))
        assertFalse(MessageLinks.isWebPage("mailto:gk@example.test"))
        assertTrue(MessageLinks.isWebPage("HTTPS://example.test"))
    }

    @Test
    fun messagesCarryTheirExpiryAndReadsCarryOver() {
        val text = """
            {"messages":[
              {"id":3,"title":"Fish Fry","body":"Friday at 5","postedAt":"2026-12-12T14:00:00.000Z","expiresAt":"2026-12-19T06:00:00.000Z"},
              {"id":2,"title":"Rosary","body":"Tonight","postedAt":"2026-12-05T14:00:00Z"},
              {"id":1,"title":"Welcome","body":"Hello","postedAt":"2026-12-01T14:00:00Z","expiresAt":null}
            ]}
        """.trimIndent()
        val messages = json.decodeFromString<MessagesResponse>(text).messages
        assertEquals(Instant.parse("2026-12-19T06:00:00Z"), messages[0].expiresAt)
        assertNull(messages[1].expiresAt)
        assertTrue(messages[0].isLive(Instant.parse("2026-12-18T12:00:00Z")))
        assertFalse(messages[0].isLive(Instant.parse("2026-12-19T06:00:00Z")))
        assertTrue(messages[2].isLive(Instant.parse("2030-01-01T00:00:00Z")))

        // Up to 1.5 the newest message seen (2) marked everything up to it read; a message no longer showing is forgotten.
        assertEquals(setOf(1, 2), MessageReads.settle(setOf(99), messages, legacySeen = 2))
        assertEquals(setOf(3), MessageReads.settle(setOf(3, 99), messages, legacySeen = 0))
        assertEquals(2, MessageReads.unread(setOf(3), messages))

        val snapshot = WidgetSnapshot().withMessages(messages.map { WidgetMessage(it) }, Instant.parse("2026-12-18T12:00:00Z"))
        assertEquals(listOf(3, 2, 1), snapshot.messages.map { it.id })
        assertEquals(listOf(2, 1), snapshot.liveMessages(Instant.parse("2026-12-20T00:00:00Z")).map { it.id })
        val decoded = json.decodeFromString<WidgetSnapshot>(json.encodeToString(WidgetSnapshot.serializer(), snapshot))
        assertEquals(Instant.parse("2026-12-19T06:00:00Z"), decoded.messages.first().expiresAt)
    }

    @Test
    fun pinnedMessagesComeFirstAndOnesForSomeMembersGoOnSignOut() {
        val text = """
            {"messages":[
              {"id":3,"title":"Sir Knights","body":"Meet early","postedAt":"2026-12-10T14:00:00.000Z","pinned":true,"limited":true,
               "imageUrl":"https://example.test/api/display/pictures/4?v=1","event":{"title":"Monthly Council Meeting","start":"2026-12-18T01:00:00.000Z"}},
              {"id":5,"title":"Everyone","body":"Hello","postedAt":"2026-12-12T14:00:00.000Z","pinned":false,"limited":false,"imageUrl":null,"event":null}
            ]}
        """.trimIndent()
        val messages = json.decodeFromString<MessagesResponse>(text).messages
        assertTrue(messages[0].pinned)
        assertEquals(MessageEvent("Monthly Council Meeting", Instant.parse("2026-12-18T01:00:00Z")), messages[0].event)
        assertEquals("https://example.test/api/display/pictures/4?v=1", messages[0].imageUrl)
        assertFalse(messages[1].pinned)
        assertNull(messages[1].event)

        val snapshot = WidgetSnapshot().withMessages(messages.reversed().map { WidgetMessage(it) }, Instant.parse("2026-12-12T15:00:00Z"))
        assertEquals(listOf(3, 5), snapshot.messages.map { it.id })
        assertEquals(listOf(5), snapshot.withoutLimitedMessages().messages.map { it.id })
    }
}

internal fun event(
    id: String = "e1",
    uid: String = "u1",
    title: String = "Event",
    start: Instant,
    end: Instant = start.plusSeconds(3600),
    allDay: Boolean = false,
    location: String = "",
    meetingUrl: String? = null,
    category: EventCategory = EventCategory.MEETING,
): CalendarEvent = ApiClient.json.decodeFromString(
    """{"id":"$id","uid":"$uid","title":"$title","start":"$start","end":"$end","allDay":$allDay,"location":"$location",
        "description":"","meetingUrl":${meetingUrl?.let { "\"$it\"" } ?: "null"},"category":"${category.raw}","recurring":false
}"""
)
