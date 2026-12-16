import Chat
import Foundation
import Testing
import Wire

/// A server the test plays: it pushes what the feeds say and answers sends as told.
final class FakeLink: Link, @unchecked Sendable {
    private let lock = NSLock()
    private let rosters = AsyncThrowingStream.makeStream(of: Signal<Roster>.self)
    private var feeds: [String: (stream: AsyncThrowingStream<Signal<Update>, any Error>, to: AsyncThrowingStream<Signal<Update>, any Error>.Continuation)] = [:]
    private var scenes: [String: (stream: AsyncThrowingStream<Signal<Scene>, any Error>, to: AsyncThrowingStream<Signal<Scene>, any Error>.Continuation)] = [:]
    private var drafts: [Draft] = []
    var notifying = true
    private var devices: Set<Device> = []
    var notified: Set<Device> { lock.withLock { devices } }
    private var verdicts: [String] = []
    var decided: [String] { lock.withLock { verdicts } }

    var sent: [Draft] { lock.withLock { drafts } }

    func say(_ roster: Roster) { rosters.continuation.yield(.value(roster)) }
    func lose() { rosters.continuation.yield(.lost) }
    func end(_ reason: String) { rosters.continuation.finish(throwing: Gone(reason: reason)) }
    func say(_ update: Update, from agent: String) { pipe(agent).to.yield(.value(update)) }
    func end(_ agent: String, _ reason: String) { pipe(agent).to.finish(throwing: Gone(reason: reason)) }

    func say(_ scene: Scene) { stage(scene.state.name).to.yield(.value(scene)) }

    func roster() -> AsyncThrowingStream<Signal<Roster>, any Error> { rosters.stream }
    func scene(of room: String) -> AsyncThrowingStream<Signal<Scene>, any Error> { stage(room).stream }

    func post(_ text: String, in room: String) async throws -> Post {
        lock.withLock { drafts.append(Draft(text: text)) }
        return Post(seq: 100 + sent.count, text: text)
    }

    func hold(_ room: String, _ paused: Bool) async throws -> Room { Room(name: room, paused: paused ? .owner : nil) }
    func decide(_ ask: String, of agent: String, allow: Bool) async throws { lock.withLock { verdicts.append("\(agent)/\(ask) \(allow)") } }
    func feed(of agent: String) -> AsyncThrowingStream<Signal<Update>, any Error> { pipe(agent).stream }

    func send(_ draft: Draft, to agent: String) async throws -> Message {
        lock.withLock { drafts.append(draft) }
        return Message(id: "sent-\(agent)-\(sent.count)", text: draft.text)
    }

    func file(_ index: Int, of message: String, from agent: String) async throws -> Data {
        Data("\(agent)/\(message)/\(index)".utf8)
    }

    func notify(_ device: Device) async throws -> Bool {
        if notifying { _ = lock.withLock { devices.insert(device) } }
        return notifying
    }

    func forget(_ device: Device) async throws { _ = lock.withLock { devices.remove(device) } }

    private func stage(_ room: String) -> (stream: AsyncThrowingStream<Signal<Scene>, any Error>, to: AsyncThrowingStream<Signal<Scene>, any Error>.Continuation) {
        lock.withLock {
            if let stage = scenes[room] { return stage }
            let made = AsyncThrowingStream.makeStream(of: Signal<Scene>.self)
            scenes[room] = (made.stream, made.continuation)
            return scenes[room]!
        }
    }

    private func pipe(_ agent: String) -> (stream: AsyncThrowingStream<Signal<Update>, any Error>, to: AsyncThrowingStream<Signal<Update>, any Error>.Continuation) {
        lock.withLock {
            if let pipe = feeds[agent] { return pipe }
            let made = AsyncThrowingStream.makeStream(of: Signal<Update>.self)
            feeds[agent] = (made.stream, made.continuation)
            return feeds[agent]!
        }
    }
}

final class FakeGate: Gate, @unchecked Sendable {
    private let lock = NSLock()
    private var calls: [String] = []
    var log: [String] { lock.withLock { calls } }

    func code(at server: URL) async throws -> Code {
        Code(user: "ABCD-1234", page: URL(string: "https://github.test/login/device")!, device: "device", interval: .zero, expires: .distantFuture)
    }

    func pass(for code: Code, at server: URL) async throws -> Pass { Pass(server: server, token: "acct.secret", login: "octocat") }

    func pass(at server: URL, token: String) async throws -> Pass {
        guard token == "owner" else { throw Refusal(error: "unauthorized", status: 401) }
        return Pass(server: server, token: token)
    }

    private var made: [URL: FakeLink] = [:]
    var silent: Set<URL> = []
    func made(for server: URL) -> FakeLink? { lock.withLock { made[server] } }

    func link(_ pass: Pass) -> any Link {
        let link = FakeLink()
        link.notifying = !silent.contains(pass.server)
        lock.withLock { made[pass.server] = link }
        return link
    }
    func leave(_ pass: Pass, everywhere: Bool) async throws { lock.withLock { calls.append(everywhere ? "everywhere" : "leave") } }
    func deleteAccount(_ pass: Pass) async throws { lock.withLock { calls.append("delete") } }
}

final class FakeVault: Vault, @unchecked Sendable {
    private let lock = NSLock()
    private var kept: [URL: Pass] = [:]

    func passes() -> [Pass] { lock.withLock { Array(kept.values) } }
    func keep(_ pass: Pass) { lock.withLock { kept[pass.server] = pass } }
    func forget(_ server: URL) { lock.withLock { kept[server] = nil } }
}

/// Waits for what a feed said to reach the state it changes.
@MainActor
func eventually(_ what: Comment, _ holds: () -> Bool, sourceLocation: SourceLocation = #_sourceLocation) async {
    for _ in 0..<400 where !holds() { try? await Task.sleep(for: .milliseconds(5)) }
    #expect(holds(), what, sourceLocation: sourceLocation)
}
