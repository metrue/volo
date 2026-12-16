import Foundation
import Testing
import Wire

/// `protocol/fixtures` holds what the server's own tests saw it send. Reading every file here is what tells a server
/// change apart from one the app cannot read.
private func fixture<T: Decodable>(_ name: String, as type: T.Type = T.self) throws -> T {
    let folder = URL(filePath: #filePath).appending(path: "../../../../protocol/fixtures").standardized
    return try JSON.decode(from: Data(contentsOf: folder.appending(path: "\(name).json")))
}

private let recorded = Date(timeIntervalSince1970: 1_767_225_600)

@Test func everyFixtureHasATest() throws {
    let folder = URL(filePath: #filePath).appending(path: "../../../../protocol/fixtures").standardized
    let names = try FileManager.default.contentsOfDirectory(atPath: folder.path).sorted()
    #expect(names == ["agents-rooms.json", "agents.json", "error.json", "feed-running.json", "feed-settled.json", "limit.json", "message.json", "post.json", "room.json", "usage.json"])
}

@Test func roster() throws {
    #expect(try fixture("agents") == Roster(ids: ["fixture-box"], rooms: []))
    #expect(try fixture("agents-rooms") == Roster(ids: ["fixture-box", "mate-box"], rooms: ["web"]))
    #expect(try JSON.decode(Roster.self, from: Data(#"{"ids":[]}"#.utf8)).rooms == nil)
}

@Test func aRoom() throws {
    let scene: Scene = try fixture("room")
    #expect(scene.state == Room(name: "web", agents: [.init(id: "mate-box", address: "mate@box")], turns: 1, limit: 100))
    let post = Post(seq: 1, text: "who takes the header?", at: recorded)
    #expect(scene.posts == [post] && post.mine)
    #expect(try fixture("post") == post)

    let held = #"{"name":"web","agents":[{"id":"a","address":"a@box","working":1767225600000}],"turns":3,"limit":null,"paused":"later","quiet":false}"#
    let room: Room = try JSON.decode(from: Data(held.utf8))
    #expect(room.limit == nil && room.paused == Hold(rawValue: "later") && room.agents[0].working == recorded)
}

@Test func aRunningTurn() throws {
    let update: Update = try fixture("feed-running")
    #expect(update.rev == 4)
    let first = try #require(update.messages.first)
    #expect(first.status == .running)
    #expect(first.progress == ["→ Read notes.md", "thinking"])
    #expect(first.progressCount == 2)
    #expect(first.files == [File(name: "notes.md", type: "text/markdown", size: 7)])
    #expect(first.createdAt == recorded)
    #expect(update.messages.last?.status == .queued)
    let agent = try #require(update.status)
    #expect([agent.name, agent.machine, agent.cwd] == ["fixture", "box", "/code/api"])
    #expect(agent.harness == .claude && agent.online && agent.queued == 1)
    #expect(agent.links == [.local, .remote])
    #expect(agent.lastSeen == recorded)
}

@Test func aLiveAgentsTerminalTurnAndLine() throws {
    let json = #"{"rev":3,"messages":[{"id":"t","text":"fix it","status":"done","createdAt":1,"reply":"Fixed","origin":"terminal"},{"id":"l","text":"new Claude Code session","status":"done","createdAt":2,"origin":"line"}],"status":{"id":"a-box","address":"a@box","harness":"claude","online":false,"lastSeen":null,"queued":0,"live":true,"note":"volo can't see this session's turns"}}"#
    let update: Update = try JSON.decode(from: Data(json.utf8))
    #expect(update.messages.map(\.origin) == [.terminal, .line])
    let agent = try #require(update.status)
    #expect(agent.live == true && agent.note == "volo can't see this session's turns")
}

@Test func settledTurns() throws {
    let update: Update = try fixture("feed-settled")
    let done = update.messages[0], failed = update.messages[1]
    #expect(done.status == .done && done.reply == "Done." && done.exitCode == 0 && done.finishedAt == recorded)
    #expect(failed.status == .failed && failed.error == "exit 1" && failed.exitCode == 1)
    #expect(update.status?.model == "opus")
}

@Test func sends() throws {
    let one: Message = try fixture("message")
    #expect(one.text == "second" && one.status == .queued)
}

@Test func usage() throws {
    let usage: Usage = try fixture("usage")
    #expect(usage.login == "octocat" && usage.plan == .free)
    #expect(usage.limits == .init(messagesPerDay: 200, fileBytesPerDay: 500 * 1024 * 1024))
    #expect(usage.messagesToday == 1 && usage.messagesLeft == 199 && usage.resetsAt == recorded)
}

@Test func refusals() throws {
    #expect(try fixture("error", as: Refusal.self).error == "text is required")
    let limit: Refusal = try fixture("limit")
    #expect(limit.limit == .messages && limit.resetsAt == recorded)
}

@Test func unknownWordsAndFieldsAreKept() throws {
    let json = #"{"id":"m","text":"hi","status":"paused","createdAt":1,"origin":"moon","later":{"any":1},"group":{"id":"g","to":"all"}}"#
    let message: Message = try JSON.decode(from: Data(json.utf8))
    #expect(message.status == Status(rawValue: "paused") && message.origin == Origin(rawValue: "moon"))
}
