import Foundation
import Observation
import Wire

/// One server the user is signed in to: its agents, what was said, and the account's use, kept current while open.
@MainActor @Observable
public final class Space: Identifiable {
    public enum State: Hashable, Sendable {
        case connecting, live
        /// The server stopped answering and is being asked again.
        case lost
        /// The server ended it, and says why: the pass no longer works.
        case closed(String)
    }

    public let pass: Pass
    public private(set) var state = State.connecting
    /// By address.
    public private(set) var agents: [Agent] = []
    /// By name.
    public private(set) var rooms: [Room] = []
    public private(set) var usage: Usage?
    /// Whether the server notifies this device; nil until it has answered.
    public private(set) var notifies: Bool?
    /// True once a message was sent from here: the moment to ask for notifications.
    public private(set) var spoke = false
    private var messages: [String: [Message]] = [:]
    private var posts: [String: [Post]] = [:]
    @ObservationIgnored private let link: any Link
    @ObservationIgnored private var watching: Task<Void, Never>?
    @ObservationIgnored private var feeds: [String: Task<Void, Never>] = [:]
    @ObservationIgnored private var scenes: [String: Task<Void, Never>] = [:]

    public init(pass: Pass, link: any Link) {
        self.pass = pass
        self.link = link
    }

    public nonisolated var id: URL { pass.server }

    public func open() {
        guard watching == nil else { return }
        state = .connecting
        watching = Task { [weak self, link] in
            do {
                for try await signal in link.roster() { self?.heard(signal) }
            } catch {
                self?.end(because: error)
            }
        }
    }

    public func close() {
        watching?.cancel()
        watching = nil
        for id in Array(feeds.keys) { forget(id) }
        for name in Array(scenes.keys) { leave(name) }
    }

    public func entries(in conversation: Conversation) -> [Entry] {
        switch conversation {
        case .agent(let id): agents.first { $0.id == id }.map { agent in (messages[id] ?? []).map { Entry.alone($0, from: agent) } } ?? []
        case .room: []
        }
    }

    public func posts(in room: String) -> [Post] { posts[room] ?? [] }

    /// The agents in the room, or with nil the agents in none: the list shows each room's under it, then the rest.
    public func agents(in room: String?) -> [Agent] {
        agents.filter { agent in rooms.first { $0.agents.contains { $0.id == agent.id } }?.name == room }
    }

    /// Each agent on its turn in the room, with the steps its own feed brings.
    public func working(in room: Room) -> [Answer] {
        room.agents.filter { $0.working != nil }.map { member in
            let turn = messages[member.id]?.last { $0.status == .running && $0.room == room.name }
            return Answer(agent: member.id, address: member.address, message: turn ?? Message(id: "turn-\(member.id)", text: "", status: .running))
        }
    }

    public func activity(of agent: Agent) -> Activity {
        if messages[agent.id]?.contains(where: { $0.status == .running }) == true { return .running }
        return agent.online ? .idle : .offline
    }

    public func glance(at agent: Agent) -> Glance {
        if let ask = agent.asks?.first { return .asking(ask.tool) }
        let list = messages[agent.id] ?? []
        switch activity(of: agent) {
        case .running: return .working(list.last { $0.status == .running }?.progress?.last)
        case .offline: return agent.live == true ? .session(agent.note, waiting: agent.queued) : .offline(waiting: agent.queued)
        case .idle: break
        }
        guard let last = list.last else { return .nothing }
        if last.status == .failed { return .failed(last.error ?? "") }
        if last.status == .queued { return .queued }
        if let room = last.room { return .turn(room) }
        return .said(last.reply.flatMap { $0.isEmpty ? nil : $0 } ?? last.text)
    }

    /// False once the plan's messages for today are spent.
    public var canSend: Bool { usage.map { $0.messagesLeft > 0 } ?? true }

    /// Sends to one agent, or to a room, which takes text only.
    public func send(_ draft: Draft, in conversation: Conversation) async throws {
        switch conversation {
        case .agent(let id):
            merge([try await link.send(draft, to: id)], into: id)
        case .room(let name):
            heard([try await link.post(draft.text, in: name)], in: name)
        }
        spoke = true
    }

    public func hold(_ room: String, _ paused: Bool) async throws {
        show(try await link.hold(room, paused))
    }

    /// The prompt leaves the agent once its session has the answer, as the server says next.
    public func decide(_ ask: Ask, of agent: Agent, allow: Bool) async throws {
        try await link.decide(ask.id, of: agent.id, allow: allow)
    }

    func reach(_ device: Device) async {
        notifies = try? await link.notify(device)
    }

    func part(from device: Device) async {
        try? await link.forget(device)
    }

    public func file(_ index: Int, of answer: Answer) async throws -> Data {
        try await link.file(index, of: answer.message.id, from: answer.agent)
    }

    private func heard(_ signal: Signal<Roster>) {
        guard case .value(let roster) = signal else { return state = .lost }
        state = .live
        usage = roster.usage
        for id in feeds.keys where !roster.ids.contains(id) { forget(id) }
        for id in roster.ids where feeds[id] == nil { watch(id) }
        let names = roster.rooms ?? []
        for name in scenes.keys where !names.contains(name) { leave(name) }
        for name in names where scenes[name] == nil { enter(name) }
    }

    private func enter(_ name: String) {
        scenes[name] = Task { [weak self, link] in
            do {
                for try await signal in link.scene(of: name) {
                    guard case .value(let scene) = signal else { continue }
                    self?.show(scene.state)
                    self?.heard(scene.posts, in: name)
                }
            } catch {
                self?.rooms.removeAll { $0.name == name }
            }
        }
    }

    private func show(_ room: Room) {
        rooms.removeAll { $0.name == room.name }
        rooms.append(room)
        rooms.sort { $0.name < $1.name }
    }

    private func heard(_ said: [Post], in room: String) {
        var list = posts[room] ?? []
        for post in said where !list.contains(where: { $0.seq == post.seq }) { list.append(post) }
        posts[room] = list.sorted { $0.seq < $1.seq }
    }

    private func leave(_ name: String) {
        scenes.removeValue(forKey: name)?.cancel()
        rooms.removeAll { $0.name == name }
        posts[name] = nil
    }

    private func watch(_ id: String) {
        feeds[id] = Task { [weak self, link] in
            do {
                for try await signal in link.feed(of: id) {
                    if case .value(let update) = signal { self?.heard(update, from: id) }
                }
            } catch {
                self?.agents.removeAll { $0.id == id }
            }
        }
    }

    private func heard(_ update: Update, from id: String) {
        merge(update.messages, into: id)
        guard let agent = update.status else { return }
        agents.removeAll { $0.id == id }
        agents.append(agent)
        agents.sort { $0.address < $1.address }
    }

    private func merge(_ changed: [Message], into id: String) {
        var list = messages[id] ?? []
        for message in changed {
            if let at = list.firstIndex(where: { $0.id == message.id }) { list[at] = message } else { list.append(message) }
        }
        messages[id] = list.sorted { ($0.createdAt, $0.id) < ($1.createdAt, $1.id) }
    }

    private func forget(_ id: String) {
        feeds.removeValue(forKey: id)?.cancel()
        agents.removeAll { $0.id == id }
        messages[id] = nil
    }

    private func end(because error: any Error) {
        close()
        state = .closed((error as? Gone)?.reason ?? (error as? Refusal)?.error ?? error.localizedDescription)
    }
}
