import Chat
import Foundation
import Server
import Testing
import Wire

/// The whole way through, against the server and the answering agents `Tests/live.mjs` starts. Skipped without them.
private let live = ProcessInfo.processInfo.environment["VOLO_LIVE_SERVER"].flatMap(URL.init(string:))
private let token = ProcessInfo.processInfo.environment["VOLO_LIVE_TOKEN"] ?? ""

private final class Memory: Vault, @unchecked Sendable {
    private let lock = NSLock()
    private var kept: [URL: Pass] = [:]
    func passes() -> [Pass] { lock.withLock { Array(kept.values) } }
    func keep(_ pass: Pass) { lock.withLock { kept[pass.server] = pass } }
    func forget(_ server: URL) { lock.withLock { kept[server] = nil } }
}

@MainActor
private func eventually(_ what: Comment, _ holds: () -> Bool, sourceLocation: SourceLocation = #_sourceLocation) async {
    for _ in 0..<300 where !holds() { try? await Task.sleep(for: .milliseconds(50)) }
    #expect(holds(), what, sourceLocation: sourceLocation)
}

@Suite(.enabled(if: live != nil), .serialized) @MainActor struct Live {
    let server = live!

    @Test func theOwnerTokenOpensTheServerAndAnAgentAnswersWithItsSteps() async throws {
        let home = Home(gate: Door(), vault: Memory())
        try await home.join(server, token: token)
        let space = try #require(home.spaces.first)
        await eventually("the agents are listed, online") { space.agents.map(\.address) == ["api@box", "docs@box", "mate@box"] && space.agents.allSatisfy(\.online) }
        #expect(space.state == .live && space.usage == nil)

        let text = "hello \(UUID().uuidString)"
        try await space.send(Draft(text: text), in: .agent("api-box"))
        func answer() -> Message? { space.entries(in: .agent("api-box")).last { $0.text == text }?.answers.first?.message }
        await eventually("the agent's steps arrive while it works, or with its reply") { answer()?.progress == ["→ Read the message"] }
        await eventually("the reply arrives") { answer()?.reply == "You said: \(text)" }
        #expect(answer()?.status == .done)
        #expect(space.agents.first?.model == "stand-in")
        #expect(space.glance(at: space.agents[0]) == .said("You said: \(text)"))
    }

    @Test func aMessageWithAFileReachesTheAgentAndTheFileComesBack() async throws {
        let home = Home(gate: Door(), vault: Memory())
        try await home.join(server, token: token)
        let space = try #require(home.spaces.first)
        await eventually("the agents are listed") { space.agents.count == 3 }

        let text = "read \(UUID().uuidString)", notes = Data("# notes".utf8)
        try await space.send(Draft(text: text, files: [Attachment(name: "notes.md", data: notes)]), in: .agent("docs-box"))
        func entry() -> Entry? { space.entries(in: .agent("docs-box")).last { $0.text == text } }
        await eventually("the agent answers") { entry()?.answers.first?.message.reply != nil }
        let sent = try #require(entry())
        #expect(sent.files == [File(name: "notes.md", type: "text/markdown", size: notes.count)])
        #expect(try await space.file(0, of: sent.answers[0]) == notes)
    }

    @Test func aPostReachesTheRoomsAgentWhichAnswersThereAndTheRoomIsHeldAndLetGo() async throws {
        let home = Home(gate: Door(), vault: Memory())
        try await home.join(server, token: token)
        let space = try #require(home.spaces.first)
        await eventually("the room is listed with its agent") { space.rooms.first?.agents.map(\.address) == ["mate@box"] }
        #expect(space.rooms.map(\.name) == ["web"] && space.rooms[0].limit == 100)

        let text = "anyone? \(UUID().uuidString)"
        try await space.send(Draft(text: text), in: .room("web"))
        func after() -> [Post] { Array(space.posts(in: "web").drop { $0.text != text }) }
        #expect(after().first?.mine == true)
        await eventually("the agent's answer is posted after it, under its address") { after().dropFirst().first.map { [$0.from, $0.text] } == ["mate@box", "Heard in web"] }
        await eventually("its turn is counted and the room is quiet again") { space.rooms[0].turns == 1 && space.working(in: space.rooms[0]).isEmpty }
        #expect(space.entries(in: .agent("mate-box")).last?.answers.first?.message.room == "web")

        try await space.hold("web", true)
        #expect(space.rooms[0].paused == .owner)
        try await space.hold("web", false)
        await eventually("the feed agrees it goes on") { space.rooms[0].paused == nil }
    }

    @Test func aWrongTokenIsRefusedAndItsFeedEndsAsSignedOut() async throws {
        await #expect { try await Door().pass(at: server, token: "wrong") } throws: { ($0 as? Refusal)?.status == 401 }
        let space = Space(pass: Pass(server: server, token: "wrong"), link: Client(server: server, token: "wrong"))
        space.open()
        await eventually("the server closes the feed for good") { space.state == .closed("signed out") }
    }
}
