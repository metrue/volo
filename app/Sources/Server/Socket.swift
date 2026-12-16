import Chat
import Foundation
import Wire

/// One WebSocket to a server's feed, for as long as it stays open. It ends by throwing: `Gone` when the server will not
/// open it again as asked, anything else when it only dropped.
struct Socket {
    /// The server's close code for a feed that no longer exists for this caller (`GONE` in `server/src/pages/live.ts`).
    private static let gone = 4004
    let session: URLSession
    let request: URLRequest

    func values<T: Decodable & Sendable>() -> AsyncThrowingStream<T, any Error> {
        AsyncThrowingStream { continuation in
            let socket = session.webSocketTask(with: request)
            let reading = Task {
                do {
                    while true {
                        // A frame this build cannot read is one it does not need.
                        guard case .string(let text) = try await socket.receive(), text != "pong",
                              let value = try? JSON.decode(T.self, from: Data(text.utf8)) else { continue }
                        continuation.yield(value)
                    }
                } catch {
                    let refused = (socket.response as? HTTPURLResponse)?.statusCode == 401
                    let reason = socket.closeReason.map { String(decoding: $0, as: UTF8.self) } ?? ""
                    let ended = socket.closeCode.rawValue == Self.gone ? Gone(reason: reason) : refused ? Gone(reason: "signed out") : nil
                    continuation.finish(throwing: ended ?? error)
                }
            }
            // The server answers a ping without waking the agent's object, and a silent socket is one the network dropped.
            let pinging = Task {
                while !Task.isCancelled {
                    try await Task.sleep(for: .seconds(30))
                    try await socket.send(.string("ping"))
                }
            }
            continuation.onTermination = { _ in
                reading.cancel()
                pinging.cancel()
                socket.cancel(with: .goingAway, reason: nil)
            }
            socket.resume()
        }
    }
}
