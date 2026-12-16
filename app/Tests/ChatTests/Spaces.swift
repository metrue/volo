import Chat
import Foundation
import Testing
import Wire

private let server = URL(string: "https://server.test")!
private let api = Agent(id: "api-air", address: "api@air"), docs = Agent(id: "docs-air", address: "docs@air")
private func at(_ seconds: Double) -> Date { Date(timeIntervalSince1970: seconds) }

@MainActor
private func opened(_ agents: Agent...) async -> (Space, FakeLink) {
    let link = FakeLink(), space = Space(pass: Pass(server: server, token: "t"), link: link)
    space.open()
    link.say(Roster(ids: agents.map(\.id)))
    for agent in agents { link.say(Update(rev: 1, messages: [], status: agent), from: agent.id) }
    await eventually("the agents are listed") { space.agents.count == agents.count }
    return (space, link)
}

@MainActor @Test func aSpaceListsItsAgentsByAddressAndFollowsTheRoster() async {
    let (space, link) = await opened(docs, api)
    #expect(space.state == .live)
    #expect(space.agents.map(\.address) == ["api@air", "docs@air"])
    link.say(Roster(ids: ["docs-air"]))
    await eventually("a removed agent leaves the list") { space.agents == [docs] }
    #expect(space.entries(in: .agent("api-air")).isEmpty)
}

@MainActor @Test func aFeedsMessagesMergeByIdInTheOrderTheyWereSent() async {
    let (space, link) = await opened(api)
    link.say(Update(rev: 2, messages: [Message(id: "b", text: "second", createdAt: at(20)), Message(id: "a", text: "first", createdAt: at(10))]), from: "api-air")
    await eventually("both arrive") { space.entries(in: .agent("api-air")).count == 2 }
    link.say(Update(rev: 3, messages: [Message(id: "a", text: "first", status: .done, createdAt: at(10), reply: "ok")]), from: "api-air")
    await eventually("the change replaces the message it is about") { space.entries(in: .agent("api-air")).first?.answers.first?.message.reply == "ok" }
    #expect(space.entries(in: .agent("api-air")).map(\.text) == ["first", "second"])
}

@MainActor @Test func anAgentIsRunningIdleOrOfflineAndItsRowSaysWhy() async {
    var away = docs
    away.online = false
    away.queued = 2
    let (space, link) = await opened(api, away)
    #expect(space.activity(of: api) == .idle && space.glance(at: api) == .nothing)
    #expect(space.activity(of: away) == .offline && space.glance(at: away) == .offline(waiting: 2))

    link.say(Update(rev: 2, messages: [Message(id: "a", text: "go", status: .running, createdAt: at(1), progress: ["→ Bash npm test"])]), from: "api-air")
    await eventually("a running message makes it running") { space.activity(of: api) == .running }
    #expect(space.glance(at: api) == .working("→ Bash npm test"))

    link.say(Update(rev: 3, messages: [Message(id: "a", text: "go", status: .done, createdAt: at(1), reply: "All green")]), from: "api-air")
    await eventually("the reply shows") { space.glance(at: api) == .said("All green") }
    link.say(Update(rev: 4, messages: [Message(id: "b", text: "again", status: .failed, createdAt: at(2), error: "timed out")]), from: "api-air")
    await eventually("the failure shows") { space.glance(at: api) == .failed("timed out") }
    link.say(Update(rev: 5, messages: [Message(id: "c", text: "more", createdAt: at(3))]), from: "api-air")
    await eventually("a waiting message shows") { space.glance(at: api) == .queued }
}

@MainActor @Test func anAgentThatAsksSaysSoBeforeAllElseAndTheOwnersAnswerGoesToItsServer() async throws {
    let (space, link) = await opened(api)
    link.say(Update(rev: 2, messages: [Message(id: "a", text: "go", status: .running, createdAt: at(1), progress: ["→ Bash rm -rf dist"])]), from: "api-air")
    var asking = api
    asking.asks = [Ask(id: "abcde", tool: "Bash", text: "rm -rf dist"), Ask(id: "fghij", tool: "Edit", text: "a.ts")]
    link.say(Update(rev: 3, messages: [], status: asking), from: "api-air")
    await eventually("the prompt shows") { space.glance(at: space.agents[0]) == .asking("Bash") }
    try await space.decide(asking.asks![0], of: asking, allow: false)
    #expect(link.decided == ["api-air/abcde false"])
}

@MainActor @Test func anOfflineLiveAgentsRowSaysWhyItsSessionTakesNoMessage() async {
    var held = api, closed = docs
    held.online = false
    held.live = true
    held.note = "volo's channel stopped in this session"
    closed.online = false
    closed.live = true
    closed.queued = 2
    let (space, _) = await opened(held, closed)
    #expect(space.glance(at: held) == .session("volo's channel stopped in this session", waiting: 0))
    #expect(space.glance(at: closed) == .session(nil, waiting: 2))
}

@MainActor @Test func aLineBetweenTurnsIsAnEntryOfItsOwn() async {
    let (space, link) = await opened(api)
    link.say(Update(rev: 2, messages: [
        Message(id: "a", text: "fix the build", status: .done, createdAt: at(1), reply: "Fixed", origin: .terminal),
        Message(id: "b", text: "new Claude Code session", status: .done, createdAt: at(2), origin: .line),
    ]), from: "api-air")
    await eventually("both arrive") { space.entries(in: .agent("api-air")).count == 2 }
    #expect(space.entries(in: .agent("api-air")).map(\.origin) == [.terminal, .line])
}

@MainActor @Test func aSendToOneAgentShowsAtOnce() async throws {
    let (space, link) = await opened(api)
    try await space.send(Draft(text: "hello", files: [Attachment(name: "a.txt", data: Data("x".utf8))]), in: .agent("api-air"))
    #expect(space.entries(in: .agent("api-air")).map(\.text) == ["hello"])
    #expect(link.sent.first?.files.map(\.name) == ["a.txt"])
}

@MainActor @Test func aRoomShowsItsPostsInOrderAndWhoIsOnATurn() async throws {
    let (space, link) = await opened(api, docs)
    link.say(Roster(ids: ["api-air", "docs-air"], rooms: ["web"]))
    let members = [Room.Member(id: "api-air", address: "api@air", working: at(5)), Room.Member(id: "docs-air", address: "docs@air")]
    link.say(Scene(state: Room(name: "web", agents: members, turns: 1, limit: 100),
                   posts: [Post(seq: 2, from: "api@air", text: "mine", at: at(2)), Post(seq: 1, text: "who?", at: at(1))]))
    await eventually("the room and its posts arrive") { space.posts(in: "web").count == 2 }
    #expect(space.rooms.map(\.name) == ["web"] && space.posts(in: "web").map(\.text) == ["who?", "mine"])
    #expect(space.agents(in: "web") == [api, docs] && space.agents(in: nil).isEmpty)
    #expect(space.entries(in: .room("web")).isEmpty)

    link.say(Scene(state: Room(name: "web", agents: members), posts: [Post(seq: 2, from: "api@air", text: "mine", at: at(2))]))
    link.say(Update(rev: 2, messages: [Message(id: "t", text: "the posts", status: .running, createdAt: at(5), progress: ["→ Read header.tsx"], room: "web")]), from: "api-air")
    await eventually("the agent's own feed brings its turn's steps") { space.working(in: space.rooms[0]).first?.message.progress == ["→ Read header.tsx"] }
    #expect(space.posts(in: "web").count == 2 && space.working(in: space.rooms[0]).map(\.address) == ["api@air"])

    link.say(Update(rev: 3, messages: [Message(id: "t", text: "the posts", status: .done, createdAt: at(5), reply: "mine", room: "web")]), from: "api-air")
    await eventually("a settled room turn is named in the agent's row") { space.glance(at: api) == .turn("web") }

    try await space.send(Draft(text: "go on"), in: .room("web"))
    #expect(space.posts(in: "web").last?.text == "go on" && link.sent.map(\.text) == ["go on"] && space.spoke)
    try await space.hold("web", true)
    #expect(space.rooms.first?.paused == .owner)

    link.say(Roster(ids: ["api-air", "docs-air"], rooms: []))
    await eventually("a removed room leaves with its posts") { space.rooms.isEmpty && space.posts(in: "web").isEmpty }
    #expect(space.agents(in: nil) == [api, docs])
}

@MainActor @Test func theSpaceSaysWhenTheServerIsLostAndWhenItEndedIt() async {
    let (space, link) = await opened(api)
    link.lose()
    await eventually("lost") { space.state == .lost }
    link.say(Roster(ids: ["api-air"]))
    await eventually("back") { space.state == .live }
    link.end("signed out")
    await eventually("closed with the server's reason") { space.state == .closed("signed out") }
    #expect(space.agents.isEmpty)
}

@MainActor @Test func thePlansLastMessageStopsSending() async {
    let (space, link) = await opened(api)
    #expect(space.canSend)
    link.say(Roster(ids: ["api-air"], usage: Usage(login: "octocat", limits: .init(messagesPerDay: 200, fileBytesPerDay: 1), messagesToday: 200, resetsAt: at(0))))
    await eventually("the plan is spent") { !space.canSend }
}

@MainActor @Test func homeKeepsEachServersPassAndForgetsItOnLeaving() async throws {
    let gate = FakeGate(), vault = FakeVault(), home = Home(gate: gate, vault: vault)
    try await home.join(with: try await home.code())
    try await home.join(server, token: "owner")
    await #expect(throws: Refusal.self) { try await home.join(URL(string: "https://other.test")!, token: "wrong") }
    #expect(home.spaces.map(\.pass.login) == ["octocat", nil])
    #expect(Set(vault.passes().map(\.server)) == [Home.cloud, server])

    let again = Home(gate: gate, vault: vault)
    try again.load()
    #expect(again.spaces.map(\.id) == [Home.cloud, server])

    try await home.leave(home.spaces[1])
    try await home.leave(home.spaces[0], everywhere: true)
    #expect(gate.log == ["everywhere"] && home.spaces.isEmpty && vault.passes().isEmpty)
}

@Test func aPassIsKeptAsItWasBeforeTheServerWasRenamed() throws {
    let kept = Data(#"{"login":"octocat","relay":"https:\/\/server.test","token":"acct.secret"}"#.utf8)
    let pass = Pass(server: server, token: "acct.secret", login: "octocat")
    #expect(try JSONDecoder().decode(Pass.self, from: kept) == pass)
    let encoder = JSONEncoder()
    encoder.outputFormatting = .sortedKeys
    #expect(try encoder.encode(pass) == kept)
}

@MainActor @Test func theDeviceIsHandedToEachServerThatNotifiesAndTakenBackOnLeaving() async throws {
    let gate = FakeGate(), home = Home(gate: gate, vault: FakeVault()), device = Device(token: "ab12", sandbox: true)
    gate.silent = [server]
    try await home.join(with: try await home.code())
    await home.reach(device)
    try await home.join(server, token: "owner")
    let cloud = try #require(gate.made(for: Home.cloud)), own = try #require(gate.made(for: server))
    await eventually("the server added later is asked too") { home.spaces.last?.notifies == false }
    #expect(home.spaces.map(\.notifies) == [true, false])
    #expect(cloud.notified == [device] && own.notified.isEmpty)

    try await home.leave(home.spaces[0])
    #expect(cloud.notified.isEmpty)
}

@MainActor @Test func sendingIsTheMomentToAskForNotifications() async throws {
    let space = Space(pass: Pass(server: server, token: "t"), link: FakeLink())
    #expect(!space.spoke)
    try await space.send(Draft(text: "hi"), in: .agent("api-air"))
    #expect(space.spoke)
}
