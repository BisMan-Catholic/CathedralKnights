package com.bismancatholic.cathedralknights.core

import java.net.URI

/** The app's tabs, in their default order. */
enum class AppTab(val title: String) {
    HOME("Home"),
    CALENDAR("Calendar"),
    MESSAGES("Messages"),
    CARD("Card"),
    DUES("Dues"),
    MCGIVNEY("McGivney"),
    RESOURCES("Resources"),
    JOIN("Join");

    companion object {
        /** How many tabs fit in the bottom bar before the rest go under More. */
        const val BAR_SLOTS = 4

        val defaultOrder: List<AppTab> = entries.toList()

        /** Fills in tabs a saved order doesn't know about (added in a later version) and drops duplicates and unknown names. */
        fun normalized(saved: List<String>): List<AppTab> {
            val kept = saved.mapNotNull { name -> entries.firstOrNull { it.name == name } }.distinct()
            return kept + entries.filter { it !in kept }
        }
    }
}

/**
 * Links into the app: the widgets' and notifications' cathedralknights://calendar, //messages?id=12,
 * //card, //dues, and the council server's https pages /card, /dues, /join, /events, /calendar, /messages.
 */
sealed interface AppLink {
    data object Calendar : AppLink
    data class Messages(val id: Int? = null) : AppLink
    data object Card : AppLink
    data object Dues : AppLink
    data object Join : AppLink

    val tab: AppTab
        get() = when (this) {
            Calendar -> AppTab.CALENDAR
            is Messages -> AppTab.MESSAGES
            Card -> AppTab.CARD
            Dues -> AppTab.DUES
            Join -> AppTab.JOIN
        }

    fun toUri(): String = when (this) {
        Calendar -> "cathedralknights://calendar"
        is Messages -> "cathedralknights://messages" + (id?.let { "?id=$it" } ?: "")
        Card -> "cathedralknights://card"
        Dues -> "cathedralknights://dues"
        Join -> "cathedralknights://join"
    }

    companion object {
        fun parse(link: String?): AppLink? {
            val uri = runCatching { URI(link ?: return null) }.getOrNull() ?: return null
            val name = when (uri.scheme?.lowercase()) {
                "cathedralknights" -> uri.host
                "http", "https" -> uri.path?.trim('/')?.substringBefore('/')
                else -> null
            }?.lowercase()
            return when (name) {
                "calendar", "events" -> Calendar
                "messages" -> Messages(queryValue(uri, "id")?.toIntOrNull())
                "card", "wallet" -> Card
                "dues" -> Dues
                "join" -> Join
                else -> null
            }
        }

        private fun queryValue(uri: URI, key: String): String? =
            uri.rawQuery?.split('&')?.map { it.split('=', limit = 2) }?.firstOrNull { it[0] == key }?.getOrNull(1)
    }
}

/** What the Resources tab does with a link or page load in its web view. */
object ResourcesLinkPolicy {
    sealed interface Action {
        /** Load it in the web view (the page itself, its embedded players, or another page of the council's site). */
        data object Load : Action
        /** Open it in a browser tab over the app. */
        data class OpenInBrowser(val url: String) : Action
        /** Hand it to another app (mail, phone, maps…). */
        data class OpenOutside(val url: String) : Action
        data object Ignore : Action
    }

    /**
     * @param isMainFrame the page itself rather than an embedded frame (a video or radio player).
     * @param tapped the member tapped a link, rather than the page loading, redirecting or reloading.
     */
    fun action(url: String?, home: String, isMainFrame: Boolean, tapped: Boolean): Action {
        val uri = url?.let { runCatching { URI(it) }.getOrNull() } ?: return Action.Ignore
        return when (uri.scheme?.lowercase()) {
            null -> Action.Ignore
            "http", "https" ->
                if (!isMainFrame || !tapped || isCouncilSite(url, home)) Action.Load else Action.OpenInBrowser(url)
            "about", "blob", "data" -> if (isMainFrame) Action.Ignore else Action.Load
            else -> if (tapped) Action.OpenOutside(url) else Action.Ignore
        }
    }

    /** The same site as the resources page, with or without "www.". */
    fun isCouncilSite(url: String, home: String): Boolean {
        fun site(u: String) = runCatching { URI(u).host?.lowercase()?.removePrefix("www.") }.getOrNull()
        val a = site(url) ?: return false
        return a == site(home)
    }
}
