import Foundation

enum APIError: LocalizedError, Equatable {
    case server(status: Int, code: String, message: String?, duesURL: URL?)
    case offline
    case decoding

    var errorDescription: String? {
        switch self {
        case let .server(_, code, message, _):
            message ?? (code == "rate_limited" ? "Too many tries. Please wait a few minutes." : "Something went wrong. Please try again.")
        case .offline: "You appear to be offline."
        case .decoding: "The server sent something unexpected."
        }
    }

    var isDuesUnpaid: Bool { if case let .server(_, code, _, _) = self { code == "dues_unpaid" } else { false } }
    var isUnauthorized: Bool { if case let .server(status, _, _, _) = self { status == 401 } else { false } }
    var duesURL: URL? { if case let .server(_, _, _, url) = self { url } else { nil } }
}

/// Thin async client for the Cathedral Knights server.
struct APIClient: Sendable {
    let baseURL: URL
    var token: String?

    static var configuredBaseURL: URL {
        let raw = Bundle.main.object(forInfoDictionaryKey: "CKAPIBaseURL") as? String ?? ""
        return URL(string: raw) ?? URL(string: "https://cathedralknights.app")!
    }

    init(baseURL: URL = APIClient.configuredBaseURL, token: String? = nil) {
        self.baseURL = baseURL
        self.token = token
    }

    static let decoder: JSONDecoder = {
        let d = JSONDecoder()
        let withFraction = ISO8601DateFormatter()
        withFraction.formatOptions = [.withInternetDateTime, .withFractionalSeconds]
        let plain = ISO8601DateFormatter()
        d.dateDecodingStrategy = .custom { decoder in
            let s = try decoder.singleValueContainer().decode(String.self)
            if let date = withFraction.date(from: s) ?? plain.date(from: s) { return date }
            throw DecodingError.dataCorrupted(.init(codingPath: decoder.codingPath, debugDescription: "Bad date \(s)"))
        }
        return d
    }()

    static let encoder: JSONEncoder = {
        let e = JSONEncoder()
        e.dateEncodingStrategy = .iso8601
        return e
    }()

    private func request(_ path: String, method: String = "GET", query: [URLQueryItem] = [], body: Data? = nil) -> URLRequest {
        var url = baseURL.appending(path: path)
        if !query.isEmpty { url.append(queryItems: query) }
        var req = URLRequest(url: url)
        req.httpMethod = method
        req.timeoutInterval = 20
        req.setValue("application/json", forHTTPHeaderField: "Accept")
        if let body {
            req.httpBody = body
            req.setValue("application/json", forHTTPHeaderField: "Content-Type")
        }
        if let token { req.setValue("Bearer \(token)", forHTTPHeaderField: "Authorization") }
        return req
    }

    private func send(_ req: URLRequest) async throws -> Data {
        let data: Data
        let response: URLResponse
        do {
            (data, response) = try await URLSession.shared.data(for: req)
        } catch let error as URLError where [.notConnectedToInternet, .networkConnectionLost, .timedOut, .cannotFindHost].contains(error.code) {
            throw APIError.offline
        }
        let status = (response as? HTTPURLResponse)?.statusCode ?? 0
        guard (200..<300).contains(status) else {
            struct Body: Decodable { let error: String?; let message: String?; let duesUrl: URL? }
            let b = try? JSONDecoder().decode(Body.self, from: data)
            throw APIError.server(status: status, code: b?.error ?? "http_\(status)", message: b?.message, duesURL: b?.duesUrl)
        }
        return data
    }

    /// A GET that decodes JSON. Not private so endpoints a few targets need (the Apple TV display) can live in their own file.
    func get<T: Decodable>(_ path: String, query: [URLQueryItem] = [], as: T.Type = T.self) async throws -> T {
        let data = try await send(request(path, query: query))
        do { return try Self.decoder.decode(T.self, from: data) } catch { throw APIError.decoding }
    }

    /// A POST of JSON that decodes JSON. Not private, like get, for the Apple TV display's pairing.
    func post<T: Decodable, B: Encodable>(_ path: String, _ body: B, as: T.Type = T.self) async throws -> T {
        let data = try await send(request(path, method: "POST", body: try Self.encoder.encode(body)))
        do { return try Self.decoder.decode(T.self, from: data) } catch { throw APIError.decoding }
    }

    // MARK: Endpoints

    func config() async throws -> CouncilConfig { try await get("api/config") }
    func events(days: Int = 120) async throws -> EventsResponse { try await get("api/events", query: [URLQueryItem(name: "days", value: String(days))]) }
    func news() async throws -> [NewsItem] { try await get("api/news", as: NewsResponse.self).items }
    /// Signed in, the session goes along, so messages meant for some members (officers, say) come too.
    func messages() async throws -> [CouncilMessage] { try await get("api/messages", as: MessagesResponse.self).messages }

    /// Tells the server a message was opened, for the count officers see. reader is a random code made once on this
    /// device, never the member number.
    func reportRead(messageID: Int, reader: String) async throws {
        _ = try await send(request("api/messages/\(messageID)/read", method: "POST", body: try Self.encoder.encode(["reader": reader])))
    }

    /// allowPastDue: a member who's behind on dues is signed in too, and the app holds his card back.
    func verify(memberNumber: String, lastName: String) async throws -> VerifyResponse {
        struct Body: Encodable { let memberNumber: String; let lastName: String; let allowPastDue = true }
        return try await post("api/members/verify", Body(memberNumber: memberNumber, lastName: lastName))
    }

    /// "I just paid my dues": the card is good for the council's grace period while the payment is recorded.
    func claimDuesPaid() async throws -> MeResponse {
        try await post("api/members/dues-paid", [String: String]())
    }

    func me() async throws -> MeResponse { try await get("api/members/me") }

    func signOut() async {
        _ = try? await send(request("api/members/session", method: "DELETE"))
    }

    /// Raw .pkpass bytes for one card.
    func passData(_ kind: PassKind) async throws -> Data {
        try await send(request("api/members/passes/\(kind.rawValue)"))
    }

    func registerDevice(token: String, sandbox: Bool) async throws {
        _ = try await send(request("api/devices", method: "POST",
                                   body: try Self.encoder.encode(["token": token, "environment": sandbox ? "sandbox" : "production"])))
    }

    func join(_ submission: JoinSubmission) async throws -> JoinResponse { try await post("api/join", submission) }
}
