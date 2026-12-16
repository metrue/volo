import Chat
import Foundation
import Wire

/// One server over HTTP and WebSockets, as `protocol/api.md` describes it. Everything the server sends is read here, so
/// this is also where content will be opened once servers store it sealed.
public struct Client: Link {
    let server: URL
    let token: String?
    let session: URLSession

    public init(server: URL, token: String? = nil, session: URLSession = .shared) {
        self.server = server
        self.token = token
        self.session = session
    }

    public func roster() -> AsyncThrowingStream<Signal<Roster>, any Error> {
        watch("d/feed") { _ in nil }
    }

    public func feed(of agent: String) -> AsyncThrowingStream<Signal<Update>, any Error> {
        watch("d/workers/\(agent)/feed") { $0.rev }
    }

    public func send(_ draft: Draft, to agent: String) async throws -> Message {
        try await answer(to: post("d/workers/\(agent)/messages", draft: draft))
    }

    public func file(_ index: Int, of message: String, from agent: String) async throws -> Data {
        try await data(for: request("GET", "d/workers/\(agent)/messages/\(message)/files/\(index)")).0
    }

    public func scene(of room: String) -> AsyncThrowingStream<Signal<Scene>, any Error> {
        watch("d/rooms/\(room)/feed") { $0.posts.last?.seq }
    }

    public func post(_ text: String, in room: String) async throws -> Post {
        try await answer(to: request("POST", "d/rooms/\(room)/posts", json: ["text": text]))
    }

    public func hold(_ room: String, _ paused: Bool) async throws -> Room {
        try await answer(to: request("PUT", "d/rooms/\(room)", json: ["paused": paused]))
    }

    public func decide(_ ask: String, of agent: String, allow: Bool) async throws {
        try await data(for: request("POST", "d/workers/\(agent)/asks/\(ask)", json: ["allow": allow]))
    }

    public func notify(_ device: Device) async throws -> Bool {
        do {
            try await data(for: request("PUT", "d/devices/\(device.token)", json: ["sandbox": device.sandbox]))
            return true
        } catch let refusal as Refusal where refusal.status == 404 {
            return false
        }
    }

    public func forget(_ device: Device) async throws {
        try await data(for: request("DELETE", "d/devices/\(device.token)"))
    }

    func request(_ method: String, _ path: String, json: (any Encodable)? = nil) throws -> URLRequest {
        var request = URLRequest(url: server.appending(path: path))
        request.httpMethod = method
        if let token { request.setValue("Bearer \(token)", forHTTPHeaderField: "Authorization") }
        if let json {
            request.httpBody = try JSONEncoder().encode(json)
            request.setValue("application/json", forHTTPHeaderField: "Content-Type")
        }
        return request
    }

    func answer<T: Decodable>(to request: URLRequest) async throws -> T {
        try JSON.decode(from: try await data(for: request).0)
    }

    /// The body and status of an answer the server did not refuse.
    @discardableResult
    func data(for request: URLRequest) async throws -> (Data, Int) {
        let (data, response) = try await session.data(for: request)
        let status = (response as? HTTPURLResponse)?.statusCode ?? 0
        guard (200..<300).contains(status) else {
            var refusal = (try? JSON.decode(Refusal.self, from: data)) ?? Refusal(error: HTTPURLResponse.localizedString(forStatusCode: status), status: status)
            refusal.status = status
            throw refusal
        }
        return (data, status)
    }

    private struct Send: Encodable {
        var text: String
    }

    private func post(_ path: String, draft: Draft) throws -> URLRequest {
        if draft.files.isEmpty { return try request("POST", path, json: Send(text: draft.text)) }
        var form = Form()
        form.add("text", draft.text)
        for file in draft.files { form.add(file) }
        var request = try request("POST", path)
        request.httpBody = form.body
        request.setValue(form.type, forHTTPHeaderField: "Content-Type")
        return request
    }

    /// A feed that opens again by itself, from the last revision it saw, until the server ends it for good.
    private func watch<T: Decodable & Sendable>(_ path: String, rev: @escaping @Sendable (T) -> Int?) -> AsyncThrowingStream<Signal<T>, any Error> {
        AsyncThrowingStream { continuation in
            let task = Task {
                var since: Int?
                while !Task.isCancelled {
                    do {
                        var request = try request("GET", path)
                        if let since { request.url?.append(queryItems: [URLQueryItem(name: "since", value: String(since))]) }
                        request.url = request.url?.socket
                        for try await value: T in Socket(session: session, request: request).values() {
                            since = rev(value) ?? since
                            continuation.yield(.value(value))
                        }
                    } catch let gone as Gone {
                        return continuation.finish(throwing: gone)
                    } catch {}
                    continuation.yield(.lost)
                    try? await Task.sleep(for: .seconds(.random(in: 1...3)))
                }
                continuation.finish()
            }
            continuation.onTermination = { _ in task.cancel() }
        }
    }
}

private extension URL {
    var socket: URL {
        var parts = URLComponents(url: self, resolvingAgainstBaseURL: false)!
        parts.scheme = parts.scheme == "http" ? "ws" : "wss"
        return parts.url!
    }
}
