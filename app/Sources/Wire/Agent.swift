import Foundation

/// An agent as its server describes it (`AgentStatus` in `protocol/types.ts`).
public struct Agent: Codable, Identifiable, Hashable, Sendable {
    public var id: String
    /// name@machine
    public var address: String
    public var harness: Harness
    public var online: Bool
    public var lastSeen: Date?
    public var queued: Int
    public var cwd: String?
    public var links: [Side]?
    public var startedAt: Date?
    public var model: String?
    /// Where its harness works when that is not `cwd`, such as a worktree.
    public var workdir: String?
    /// A session someone opened in a terminal (`volo claude`, `volo pi`), and why it takes no message while its worker is there.
    public var live: Bool?
    public var note: String?
    /// The permission prompts its session waits on, oldest first.
    public var asks: [Ask]?

    public init(id: String, address: String, harness: Harness = .claude, online: Bool = true, queued: Int = 0) {
        self.id = id
        self.address = address
        self.harness = harness
        self.online = online
        self.queued = queued
    }

    public var name: String { String(address.prefix { $0 != "@" }) }
    public var machine: String { String(address.drop { $0 != "@" }.dropFirst()) }
}

/// A permission prompt: the tool, what it would do, and a preview of its input.
public struct Ask: Codable, Identifiable, Hashable, Sendable {
    public var id: String
    public var tool: String
    public var text: String
    public var input: String?

    public init(id: String, tool: String, text: String, input: String? = nil) {
        self.id = id
        self.tool = tool
        self.text = text
        self.input = input
    }
}
