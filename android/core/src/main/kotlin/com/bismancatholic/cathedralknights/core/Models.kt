package com.bismancatholic.cathedralknights.core

import kotlinx.serialization.KSerializer
import kotlinx.serialization.SerialName
import kotlinx.serialization.Serializable
import kotlinx.serialization.descriptors.PrimitiveKind
import kotlinx.serialization.descriptors.PrimitiveSerialDescriptor
import kotlinx.serialization.encoding.Decoder
import kotlinx.serialization.encoding.Encoder
import java.time.Instant
import java.time.ZoneId
import java.time.ZonedDateTime

// Mirrors the JSON from the Cathedral Knights server (server/src/routes/api.ts in BisMan-Catholic/CathedralKnights).

/** The council's time zone. Every day boundary (Today, Tomorrow, reminders) uses it. */
val CouncilZone: ZoneId = ZoneId.of("America/Chicago")

/** ISO 8601 dates, with or without fractional seconds. */
object InstantSerializer : KSerializer<Instant> {
    override val descriptor = PrimitiveSerialDescriptor("Instant", PrimitiveKind.STRING)
    override fun deserialize(decoder: Decoder): Instant {
        val s = decoder.decodeString()
        return runCatching { Instant.parse(s) }.getOrElse { ZonedDateTime.parse(s).toInstant() }
    }
    override fun serialize(encoder: Encoder, value: Instant) = encoder.encodeString(value.toString())
}

@Serializable
data class CouncilConfig(
    val council: Council,
    val links: Links,
    val walletEnabled: Boolean = false,
    /** The server can issue Google Wallet cards. */
    val googleWalletEnabled: Boolean = false,
    val currentDuesYear: Int = 0,
) {
    @Serializable
    data class Council(
        val name: String,
        val number: String,
        val parish: String,
        val address: String,
        val website: String,
        val supremeKnight: String,
        val timeZone: String,
    )

    @Serializable
    data class Links(
        val dues: String,
        /** Council website page where members manage a recurring dues payment. Missing from older servers. */
        val managePayments: String? = null,
        val donate: String,
        val prayerRequests: String,
        val contact: String,
        val groups: String,
        val insurance: String,
        val volunteer: String,
        val join: String,
        val website: String,
        val calendarSubscribe: String,
        val privacy: String? = null,
        val joinNew: String? = null,
        val joinTransfer: String? = null,
        val support: String? = null,
        /** The council website's Catholic Resources page, shown in the Resources tab. Missing from older servers. */
        val resources: String? = null,
    )
}

/** Event categories. A category this build doesn't know yet becomes OTHER instead of failing the whole feed. */
@Serializable(with = EventCategorySerializer::class)
enum class EventCategory(val raw: String, val title: String) {
    MEETING("meeting", "Council Meetings"),
    MASS("mass", "Masses"),
    PRAYER("prayer", "Prayer & Rosary"),
    MENS_GROUP("mensGroup", "Men's Groups"),
    SOCIAL("social", "Breakfasts & Socials"),
    SERVICE("service", "Service Projects"),
    FUNDRAISER("fundraiser", "Fundraisers"),
    PARISH("parish", "Parish Events"),
    OTHER("other", "Other Events");

    companion object {
        fun from(raw: String?): EventCategory = entries.firstOrNull { it.raw == raw } ?: OTHER

        /**
         * Categories that remind by default. Weekly men's groups are off so nobody gets 6 pings a week,
         * and parish events are off so members choose whether they want the whole parish calendar.
         */
        val defaultReminders: Set<EventCategory> = setOf(MEETING, MASS, SOCIAL, SERVICE, FUNDRAISER)
    }
}

object EventCategorySerializer : KSerializer<EventCategory> {
    override val descriptor = PrimitiveSerialDescriptor("EventCategory", PrimitiveKind.STRING)
    override fun deserialize(decoder: Decoder) = EventCategory.from(decoder.decodeString())
    override fun serialize(encoder: Encoder, value: EventCategory) = encoder.encodeString(value.raw)
}

/** Which calendar an event came from. Servers before the parish calendar send none; that counts as the council's. */
@Serializable
enum class EventSource {
    @SerialName("council") COUNCIL,
    @SerialName("parish") PARISH,
}

@Serializable
data class CalendarEvent(
    val id: String,
    val uid: String,
    val title: String,
    @Serializable(with = InstantSerializer::class) val start: Instant,
    @Serializable(with = InstantSerializer::class) val end: Instant,
    val allDay: Boolean = false,
    val location: String = "",
    val description: String = "",
    val url: String? = null,
    val meetingUrl: String? = null,
    @SerialName("category") private val rawCategory: EventCategory = EventCategory.OTHER,
    val recurring: Boolean = false,
    @SerialName("source") private val rawSource: String? = null,
) {
    val source: EventSource get() = if (rawSource == "parish") EventSource.PARISH else EventSource.COUNCIL

    /** Parish events (from the Cathedral parish's calendar) always use the Parish category. */
    val category: EventCategory get() = if (source == EventSource.PARISH) EventCategory.PARISH else rawCategory

    /** "Tap to Join" is offered from 15 minutes before a meeting until it ends. */
    fun isJoinable(now: Instant = Instant.now()): Boolean =
        meetingUrl != null && source == EventSource.COUNCIL &&
            !now.isBefore(start.minusSeconds(15 * 60)) && !now.isAfter(end)

    fun isHappening(now: Instant = Instant.now()): Boolean = !now.isBefore(start) && !now.isAfter(end)

    /** A multi-day event (like a drive) that started before today and hasn't ended yet. */
    fun isOngoing(now: Instant = Instant.now()): Boolean {
        val startOfToday = now.atZone(CouncilZone).toLocalDate().atStartOfDay(CouncilZone).toInstant()
        return start.isBefore(startOfToday) && end.isAfter(now)
    }

    /** The last day the event covers. All-day events end at midnight of the following day. */
    val lastDay: Instant get() = if (allDay) end.minusSeconds(1) else end

    /** "Ongoing · through Thu, Dec 24" for running events, otherwise the usual date and time label. */
    fun whenLabel(showDate: Boolean, now: Instant = Instant.now()): String = when {
        isOngoing(now) -> "Ongoing · through ${Formats.shortDate(lastDay)}"
        showDate -> Formats.eventString(start, allDay)
        allDay -> "All day"
        else -> "${Formats.time(start)} – ${Formats.time(end)}"
    }
}

@Serializable
data class EventsResponse(
    @Serializable(with = InstantSerializer::class) val generatedAt: Instant,
    val timeZone: String,
    val events: List<CalendarEvent>,
)

@Serializable
data class NewsItem(
    val id: String,
    val title: String,
    val link: String,
    @Serializable(with = InstantSerializer::class) val published: Instant,
    val imageUrl: String? = null,
    val summary: String = "",
)

@Serializable
data class NewsResponse(val items: List<NewsItem>)

@Serializable
data class CouncilMessage(
    val id: Int,
    val title: String,
    val body: String,
    val link: String? = null,
    val author: String? = null,
    /** When it started showing (a scheduled message's active time). */
    @Serializable(with = InstantSerializer::class) val postedAt: Instant,
    /** When officers set it to stop showing, if they did. Missing from servers before 1.6. */
    @Serializable(with = InstantSerializer::class) val expiresAt: Instant? = null,
    /** Kept at the top of Messages until it expires. Missing from older servers. */
    val pinned: Boolean = false,
    /** Meant for some members only (officers, say), so it shows only while he's signed in. Missing from older servers. */
    val limited: Boolean = false,
    /** A picture officers added from the council's library. Missing from older servers. */
    val imageUrl: String? = null,
    /** The calendar event it's about, when officers set a reminder for it. Missing from older servers. */
    val event: MessageEvent? = null,
) {
    /** The server only sends messages that are showing; this drops one that expires while the app keeps an older copy. */
    fun isLive(at: Instant = Instant.now()): Boolean = expiresAt?.isAfter(at) ?: true
}

@Serializable
data class MessageEvent(
    val title: String,
    @Serializable(with = InstantSerializer::class) val start: Instant,
)

/** A council message's link: a web page, or a mailto: or tel: link that opens the email or phone app. */
object MessageLinks {
    private fun scheme(link: String) = link.substringBefore(':', "").lowercase()

    fun isWebPage(link: String): Boolean = scheme(link) in setOf("http", "https")

    /** "Email", "Call" or "Open link", like the iPhone app. */
    fun title(link: String): String = when (scheme(link)) {
        "mailto" -> "Email"
        "tel" -> "Call"
        else -> "Open link"
    }
}

/**
 * Which council messages he has read on this phone. A message is read once he opens it (or a notification or widget
 * opens it for him), and he can mark one read or unread, or every one read. Mirrors the iPhone app.
 */
object MessageReads {
    /**
     * After a refresh: up to 1.5 the app counted every message up to the newest one he'd seen as read, so those stay
     * read (legacySeen is that message, 0 once it's been carried over). Then it forgets messages no longer showing.
     */
    fun settle(read: Set<Int>, messages: List<CouncilMessage>, legacySeen: Int): Set<Int> {
        val ids = messages.map { it.id }.toSet()
        val carried = if (legacySeen > 0) read + ids.filter { it <= legacySeen } else read
        return carried intersect ids
    }

    fun unread(read: Set<Int>, messages: List<CouncilMessage>): Int = messages.count { it.id !in read }
}

@Serializable
data class MessagesResponse(val messages: List<CouncilMessage>)

@Serializable
enum class PassKind {
    @SerialName("council") COUNCIL,
    @SerialName("assembly") ASSEMBLY,
}

@Serializable
data class MemberProfile(
    val memberNumber: String,
    val name: String,
    val firstName: String,
    val lastName: String,
    val degree: Int,
    val councilNumber: String,
    val assemblyNumber: String? = null,
    val duesPaidThrough: Int,
    @Serializable(with = InstantSerializer::class) val validUntil: Instant,
    val duesCurrent: Boolean,
    val passes: List<PassKind> = listOf(PassKind.COUNCIL),
    /** Pays dues automatically. Missing from older servers. */
    val recurringDues: Boolean? = null,
    /** The card's verification page, shown as the QR code on the in-app card. Missing from older servers. */
    val verifyUrl: String? = null,
    /** A council officer, marked on the roster: the app shows him the Officers tab. Missing from older servers. */
    val officer: Boolean? = null,
    /** His offices, like "Grand Knight, Trustee". Missing from older servers and for members who aren't officers. */
    val officerTitle: String? = null,
    /** His dues and assessments balance in dollars, when he owes one. Missing from older servers. */
    val duesBalance: Double? = null,
    /** His tap of "I just paid my dues", while the payment isn't recorded yet. Missing from older servers. */
    val duesClaim: DuesClaim? = null,
    /** Behind on dues and can tap "I just paid my dues" (once for each year he owes). Missing from older servers. */
    val canClaimDuesPaid: Boolean? = null,
    /** The council's grace period in days: how long the card from "I just paid my dues" lasts. Missing from older servers. */
    val graceDays: Int? = null,
    /** His Fourth Degree assembly offices, like "Faithful Navigator", highest first. Only on the Assembly card. Missing from older servers. */
    val assemblyOfficerTitles: List<String>? = null,
) {
    val paysRecurringDues: Boolean get() = recurringDues ?: false
    /** Behind on dues: the app holds his card back until he pays or taps "I just paid my dues". */
    val cardOnHold: Boolean get() = !duesCurrent
    val canSayDuesPaid: Boolean get() = canClaimDuesPaid ?: false
    /** His card is good only for the grace period after "I just paid my dues", while the payment is recorded. */
    val paymentBeingRecorded: Boolean get() = duesCurrent && duesClaim != null
    val owedBalance: Double? get() = duesBalance?.takeIf { it > 0 }
    val isOfficer: Boolean get() = officer ?: false
    val isFourthDegree: Boolean get() = degree == 4 && assemblyNumber != null
    val degreeTitle: String get() = listOf("", "First", "Second", "Third", "Fourth").getOrElse(degree) { "" }

    /**
     * What the card shows above his name, like the Wallet card: MEMBER, or on the Assembly card his assembly offices
     * (only his highest when they don't all fit on the line).
     */
    fun cardLabel(kind: PassKind): String {
        val titles = assemblyOfficerTitles.orEmpty()
        if (kind != PassKind.ASSEMBLY || titles.isEmpty()) return "MEMBER"
        val all = titles.joinToString(" · ")
        return (if (all.length <= 28) all else titles.first()).uppercase()
    }

    /** Recurring payers' dues come out January 1 each year, so the next one is the year after they're paid through. */
    val nextRecurringPayment: Int? get() = if (paysRecurringDues && duesCurrent) duesPaidThrough + 1 else null
}

/** "I just paid my dues": when he tapped it and when the card it gave him runs out. */
@Serializable
data class DuesClaim(
    @Serializable(with = InstantSerializer::class) val claimedAt: Instant,
    @Serializable(with = InstantSerializer::class) val validUntil: Instant,
)

/** duesMessage: why his card is held, when he's behind on dues. */
@Serializable
data class VerifyResponse(val token: String, val member: MemberProfile, val duesMessage: String? = null)

@Serializable
data class MeResponse(val member: MemberProfile, val duesMessage: String? = null)
