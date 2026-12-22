package com.bismancatholic.cathedralknights.core

import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import kotlinx.serialization.Serializable
import kotlinx.serialization.json.Json
import okhttp3.HttpUrl.Companion.toHttpUrl
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.RequestBody.Companion.toRequestBody
import java.io.IOException
import java.util.concurrent.TimeUnit

/** Something that went wrong talking to the council server, worded for the member. */
sealed class ApiException(message: String) : Exception(message) {
    class Server(val status: Int, val code: String, serverMessage: String?, val duesUrl: String?) :
        ApiException(serverMessage ?: if (code == "rate_limited") "Too many tries. Please wait a few minutes." else "Something went wrong. Please try again.")
    class Offline : ApiException("You appear to be offline.")
    class Decoding : ApiException("The server sent something unexpected.")

    val isDuesUnpaid: Boolean get() = this is Server && code == "dues_unpaid"
    val isUnauthorized: Boolean get() = this is Server && status == 401
}

/** Thin client for the Cathedral Knights server. Every call runs on the IO dispatcher. */
class ApiClient(
    val baseUrl: String,
    val token: String? = null,
    private val http: OkHttpClient = defaultHttp,
) {
    companion object {
        val json = Json { ignoreUnknownKeys = true; explicitNulls = false; coerceInputValues = true }
        val defaultHttp: OkHttpClient by lazy {
            OkHttpClient.Builder().callTimeout(20, TimeUnit.SECONDS).build()
        }
        private val jsonType = "application/json".toMediaType()
    }

    fun withToken(token: String?) = ApiClient(baseUrl, token, http)

    private fun url(path: String, query: Map<String, String> = emptyMap()) =
        baseUrl.trimEnd('/').toHttpUrl().newBuilder().addPathSegments(path).apply {
            query.forEach { (k, v) -> addQueryParameter(k, v) }
        }.build()

    private suspend fun send(path: String, method: String = "GET", query: Map<String, String> = emptyMap(), body: String? = null): String =
        withContext(Dispatchers.IO) {
            val req = Request.Builder().url(url(path, query)).header("Accept", "application/json").apply {
                token?.let { header("Authorization", "Bearer $it") }
                method(method, body?.toRequestBody(jsonType))
            }.build()
            val response = try {
                http.newCall(req).execute()
            } catch (e: IOException) {
                throw ApiException.Offline()
            }
            response.use {
                val text = it.body.string()
                if (!it.isSuccessful) {
                    val err = runCatching { json.decodeFromString<ErrorBody>(text) }.getOrNull()
                    throw ApiException.Server(it.code, err?.error ?: "http_${it.code}", err?.message, err?.duesUrl)
                }
                text
            }
        }

    private suspend inline fun <reified T> get(path: String, query: Map<String, String> = emptyMap()): T =
        decode(send(path, query = query))

    private inline fun <reified T> decode(text: String): T =
        try { json.decodeFromString<T>(text) } catch (e: IllegalArgumentException) { throw ApiException.Decoding() }

    @Serializable
    private data class ErrorBody(val error: String? = null, val message: String? = null, val duesUrl: String? = null)

    /** allowPastDue: a member who's behind on dues is signed in too, and the app holds his card back. */
    @Serializable
    private data class VerifyBody(val memberNumber: String, val lastName: String, val allowPastDue: Boolean)

    @Serializable
    private data class DeviceBody(val platform: String, val token: String)

    @Serializable
    private data class GoogleWalletLink(val url: String)

    @Serializable
    private data class ReadBody(val reader: String)

    // Endpoints

    suspend fun config(): CouncilConfig = get("api/config")
    suspend fun events(days: Int = 120): EventsResponse = get("api/events", mapOf("days" to days.toString()))
    suspend fun news(): List<NewsItem> = get<NewsResponse>("api/news").items
    /** Signed in, the session goes along, so messages meant for some members (officers, say) come too. */
    suspend fun messages(): List<CouncilMessage> = get<MessagesResponse>("api/messages").messages

    /**
     * Tells the server a message was opened, for the count officers see. reader is a random code made once on this
     * phone, never the member number.
     */
    suspend fun reportRead(messageId: Int, reader: String) {
        send("api/messages/$messageId/read", "POST", body = json.encodeToString(ReadBody.serializer(), ReadBody(reader)))
    }

    suspend fun verify(memberNumber: String, lastName: String): VerifyResponse =
        decode(send("api/members/verify", "POST", body = json.encodeToString(VerifyBody.serializer(), VerifyBody(memberNumber, lastName, allowPastDue = true))))

    /** "I just paid my dues": the card is good for the council's grace period while the payment is recorded. */
    suspend fun claimDuesPaid(): MeResponse = decode(send("api/members/dues-paid", "POST", body = "{}"))

    suspend fun me(): MeResponse = get("api/members/me")

    /**
     * Registers this phone's Firebase Cloud Messaging token for officers' messages.
     * Signed in, the server also notes the member number with it.
     */
    suspend fun registerDevice(fcmToken: String) {
        send("api/devices", "POST", body = json.encodeToString(DeviceBody.serializer(), DeviceBody("android", fcmToken)))
    }

    /**
     * An "Add to Google Wallet" link for the signed-in member's cards (the Council card, and the
     * Assembly card for 4th degree). Opening it saves them in Google Wallet.
     */
    suspend fun googleWalletUrl(): String = get<GoogleWalletLink>("api/members/google-wallet").url

    suspend fun signOut() {
        runCatching { send("api/members/session", "DELETE") }
    }
}
