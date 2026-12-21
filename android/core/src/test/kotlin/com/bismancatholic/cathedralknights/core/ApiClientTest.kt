package com.bismancatholic.cathedralknights.core

import kotlinx.coroutines.test.runTest
import mockwebserver3.MockResponse
import mockwebserver3.MockWebServer
import kotlin.test.AfterTest
import kotlin.test.BeforeTest
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFailsWith
import kotlin.test.assertTrue

class ApiClientTest {
    private val server = MockWebServer()

    @BeforeTest fun start() = server.start()
    @AfterTest fun stop() = server.close()

    private fun client(token: String? = null) = ApiClient(server.url("/").toString(), token)

    @Test
    fun sendsBearerTokenAndDecodesMe() = runTest {
        server.enqueue(MockResponse.Builder().body(
            """{"member":{"memberNumber":"1","name":"J. Smith","firstName":"John","lastName":"Smith","degree":4,"councilNumber":"6540",
            "assemblyNumber":"123","duesPaidThrough":2026,"validUntil":"2026-12-31T23:59:59Z","duesCurrent":true,
            "passes":["council","assembly"],"recurringDues":true},"duesMessage":null}"""
        ).build())
        val me = client("abc").me()
        val req = server.takeRequest()
        assertEquals("Bearer abc", req.headers["Authorization"])
        assertEquals("/api/members/me", req.url.encodedPath)
        assertTrue(me.member.isFourthDegree)
        assertEquals(2027, me.member.nextRecurringPayment)
    }

    @Test
    fun duesUnpaidErrorCarriesMessage() = runTest {
        server.enqueue(MockResponse.Builder().code(402).body(
            """{"error":"dues_unpaid","message":"Our records show your dues paid through 2025.","duesUrl":"https://x/dues"}"""
        ).build())
        val e = assertFailsWith<ApiException.Server> { client().verify("1234567", "Smith") }
        assertTrue(e.isDuesUnpaid)
        assertEquals("https://x/dues", e.duesUrl)
        assertEquals("Our records show your dues paid through 2025.", e.message)
        val body = server.takeRequest().body?.utf8()
        assertEquals("""{"memberNumber":"1234567","lastName":"Smith","allowPastDue":true}""", body)
    }

    @Test
    fun signsInMemberWhoIsBehindAndClaimsDuesPaid() = runTest {
        val member = """"memberNumber":"1000003","name":"Paul M OTesting","firstName":"Paul","lastName":"OTesting","degree":1,
            "councilNumber":"6540","duesPaidThrough":2025,"passes":["council"],"duesBalance":42.5,"graceDays":31"""
        server.enqueue(MockResponse.Builder().body(
            """{"token":"t","member":{$member,"validUntil":"2026-12-31T05:59:59.000Z","duesCurrent":false,"duesClaim":null,"canClaimDuesPaid":true},
            "duesMessage":"Our records show your dues paid through 2025."}"""
        ).build())
        val signedIn = client().verify("1000003", "OTesting")
        assertTrue(signedIn.member.cardOnHold)
        assertTrue(signedIn.member.canSayDuesPaid)
        assertEquals(42.5, signedIn.member.owedBalance)
        assertEquals("Our records show your dues paid through 2025.", signedIn.duesMessage)
        server.takeRequest()

        server.enqueue(MockResponse.Builder().body(
            """{"member":{$member,"validUntil":"2027-01-12T05:59:59.000Z","duesCurrent":true,
            "duesClaim":{"claimedAt":"2026-12-11T18:00:00.000Z","validUntil":"2027-01-12T05:59:59.000Z"},"canClaimDuesPaid":false},"duesMessage":null}"""
        ).build())
        val claimed = client("t").claimDuesPaid()
        val req = server.takeRequest()
        assertEquals("POST", req.method)
        assertEquals("/api/members/dues-paid", req.url.encodedPath)
        assertEquals("Bearer t", req.headers["Authorization"])
        assertTrue(claimed.member.paymentBeingRecorded)
        assertEquals(false, claimed.member.cardOnHold)
        assertEquals(false, claimed.member.canSayDuesPaid)
    }

    @Test
    fun registersAndroidDevice() = runTest {
        server.enqueue(MockResponse.Builder().code(204).build())
        client("abc").registerDevice("fcm-token:123")
        val req = server.takeRequest()
        assertEquals("POST", req.method)
        assertEquals("/api/devices", req.url.encodedPath)
        assertEquals("Bearer abc", req.headers["Authorization"])
        assertEquals("""{"platform":"android","token":"fcm-token:123"}""", req.body?.utf8())
    }

    @Test
    fun googleWalletLink() = runTest {
        server.enqueue(MockResponse.Builder().body("""{"url":"https://pay.google.com/gp/v/save/abc.def.ghi"}""").build())
        assertEquals("https://pay.google.com/gp/v/save/abc.def.ghi", client("abc").googleWalletUrl())
        val req = server.takeRequest()
        assertEquals("/api/members/google-wallet", req.url.encodedPath)
        assertEquals("Bearer abc", req.headers["Authorization"])

        server.enqueue(MockResponse.Builder().code(402).body("""{"error":"dues_unpaid","message":"Pay first","duesUrl":"https://x/dues"}""").build())
        val e = assertFailsWith<ApiException.Server> { client("abc").googleWalletUrl() }
        assertTrue(e.isDuesUnpaid)
        assertEquals("https://x/dues", e.duesUrl)
    }

    @Test
    fun unauthorized() = runTest {
        server.enqueue(MockResponse.Builder().code(401).body("""{"error":"unauthorized"}""").build())
        val e = assertFailsWith<ApiException.Server> { client("old").me() }
        assertTrue(e.isUnauthorized)
    }

    @Test
    fun eventsQuery() = runTest {
        server.enqueue(MockResponse.Builder().body("""{"generatedAt":"2026-12-14T00:00:00Z","timeZone":"America/Chicago","events":[]}""").build())
        client().events(30)
        assertEquals("30", server.takeRequest().url.queryParameter("days"))
    }
}
