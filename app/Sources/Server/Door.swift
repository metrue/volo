import Chat
import Foundation
import Wire

/// Signing in to a server: GitHub's device flow where the server has accounts, the owner token on your own.
public struct Door: Gate {
    let session: URLSession

    public init(session: URLSession = .shared) {
        self.session = session
    }

    public func code(at server: URL) async throws -> Code {
        struct Started: Decodable {
            var deviceCode: String, userCode: String, verificationUri: URL, interval: Double, expiresIn: Double
        }
        let client = Client(server: server, session: session)
        let started: Started = try await client.answer(to: client.request("POST", "auth/device"))
        return Code(user: started.userCode, page: started.verificationUri, device: started.deviceCode,
                    interval: .seconds(started.interval), expires: .now.addingTimeInterval(started.expiresIn))
    }

    public func pass(for code: Code, at server: URL) async throws -> Pass {
        struct Poll: Encodable { var deviceCode: String }
        struct Answer: Decodable { var token: String?, login: String?, interval: Double? }
        let client = Client(server: server, session: session)
        var interval = code.interval
        while code.expires > .now {
            try await Task.sleep(for: interval)
            let answer: Answer
            do {
                answer = try await client.answer(to: client.request("POST", "auth/device/poll", json: Poll(deviceCode: code.device)))
            } catch let lost as URLError where Self.dropped.contains(lost.code) {
                // iOS drops what an app has in flight while it is in the background, as it is while you are at GitHub.
                continue
            }
            if let token = answer.token { return Pass(server: server, token: token, login: answer.login) }
            // GitHub asks for slower polling when it is polled too fast.
            interval = answer.interval.map { .seconds($0) } ?? interval
        }
        throw Refusal(error: "The code expired", status: 400)
    }

    private static let dropped: Set<URLError.Code> = [.cancelled, .networkConnectionLost, .notConnectedToInternet, .timedOut]

    public func pass(at server: URL, token: String) async throws -> Pass {
        guard server.scheme == "https" || server.scheme == "http" else { throw Refusal(error: "A server's address starts with https://", status: 0) }
        let client = Client(server: server, token: token, session: session)
        try await client.data(for: client.request("GET", "d/feed"))
        return Pass(server: server, token: token)
    }

    public func link(_ pass: Pass) -> any Link {
        Client(server: pass.server, token: pass.token, session: session)
    }

    public func leave(_ pass: Pass, everywhere: Bool) async throws {
        let client = Client(server: pass.server, token: pass.token, session: session)
        do {
            try await client.data(for: client.request("POST", everywhere ? "auth/everywhere" : "auth/logout"))
        } catch let refusal as Refusal where refusal.status == 401 {
            // Already signed out there.
        }
    }

    public func deleteAccount(_ pass: Pass) async throws {
        let client = Client(server: pass.server, token: pass.token, session: session)
        try await client.data(for: client.request("DELETE", "account"))
    }
}
