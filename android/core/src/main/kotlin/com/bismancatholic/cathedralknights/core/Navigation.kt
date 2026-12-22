package com.bismancatholic.cathedralknights.core

import java.net.URI

/** The app's tabs, in their default order. */
enum class AppTab(val title: String) {
    HOME("Home"),
    CALENDAR("Calendar"),
    MESSAGES("Messages"),
    CARD("Card"),
    NEWS("News"),
    DUES("Dues"),
    MCGIVNEY("McGivney"),
    RESOURCES("Resources"),
    JOIN("Join"),

    /** The officers' page on the council server, only for members the roster marks as officers. */
    OFFICERS("Officers"),

    /** The installed version and build, help links and the privacy policy. */
    ABOUT("About");

    companion object {
        /** How many tabs fit in the bottom bar before the rest go under More. */
        const val BAR_SLOTS = 4

        val defaultOrder: List<AppTab> = entries.toList()

        /** Fills in tabs a saved order doesn't know about (added in a later version) and drops duplicates and unknown names. */
        fun normalized(saved: List<String>): List<AppTab> {
            val kept = saved.mapNotNull { name -> entries.firstOrNull { it.name == name } }.distinct()
            return kept + entries.filter { it !in kept }
        }

        /** The tabs this member sees, in his order: Officers only for officers, and it goes away when he signs out. */
        fun visible(order: List<AppTab>, isOfficer: Boolean): List<AppTab> = order.filter { it != OFFICERS || isOfficer }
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

/** What the Officers tab does with a link or page load in its web view. */
object OfficersLinkPolicy {
    sealed interface Action {
        /** A page of the council's server: stays in the tab, where the officer is signed in. */
        data object Load : Action
        /** Another site, or mail and phone links: handed to another app. */
        data class OpenOutside(val url: String) : Action
        data object Ignore : Action
    }

    /** Pages of the council's server (the same host as [home], over https) stay in the tab. */
    fun staysInTab(url: String?, home: String): Boolean {
        val uri = url?.let { runCatching { URI(it) }.getOrNull() } ?: return false
        return when (uri.scheme?.lowercase()) {
            "about", "blob", "data" -> true
            "https" -> uri.host != null && uri.host.equals(runCatching { URI(home).host }.getOrNull(), ignoreCase = true)
            else -> false
        }
    }

    /**
     * @param tapped the officer tapped a link. Only a tap leaves the app; anything else trying to load another site
     *   is ignored.
     */
    fun action(url: String?, home: String, tapped: Boolean): Action = when {
        staysInTab(url, home) -> Action.Load
        tapped && url != null && runCatching { URI(url).scheme }.getOrNull() != null -> Action.OpenOutside(url)
        else -> Action.Ignore
    }

    /** The name to save a download under (like Download CSV), from its Content-Disposition, else its address. */
    fun fileName(contentDisposition: String?, url: String): String {
        val header = contentDisposition.orEmpty()
        val encoded = Regex("""filename\*\s*=\s*(?:UTF-8|utf-8)''([^;]+)""").find(header)?.groupValues?.get(1)
            ?.let { runCatching { java.net.URLDecoder.decode(it.trim(), "UTF-8") }.getOrNull() }
        val plain = Regex("""filename\s*=\s*"([^"]*)"""").find(header)?.groupValues?.get(1)
            ?: Regex("""filename\s*=\s*([^;"]+)""").find(header)?.groupValues?.get(1)?.trim()
        val fromUrl = runCatching { URI(url).path }.getOrNull()?.substringAfterLast('/')
        // Only the last part of a name, so a download never names a folder.
        val name = listOf(encoded, plain, fromUrl).firstOrNull { !it.isNullOrBlank() }
            ?.substringAfterLast('/')?.substringAfterLast('\\')?.trim()
        return if (name.isNullOrEmpty() || name == "." || name == "..") "download" else name
    }
}
