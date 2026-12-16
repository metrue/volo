import Foundation
import Wire

/// A place to talk on a server. Every screen draws a conversation from its entries, whatever its kind.
public enum Conversation: Hashable, Sendable {
    case agent(String)
    /// A room, by name: its posts in order, not entries.
    case room(String)
}

/// Something said, and what came back.
public struct Entry: Identifiable, Hashable, Sendable {
    public var id: String
    public var text: String
    public var sentAt: Date
    public var files: [File]
    public var answers: [Answer]

    public var origin: Origin? { answers.first?.message.origin }
}

/// One agent's side of an entry: its message carries the steps, the reply and how it ended.
public struct Answer: Identifiable, Hashable, Sendable {
    public var agent: String
    public var address: String
    public var message: Message

    public var id: String { message.id }
}

public enum Activity: Hashable, Sendable {
    case running, idle, offline
}

/// What an agent's row says under its name.
public enum Glance: Hashable, Sendable {
    /// Its session waits for an answer to use this tool.
    case asking(String)
    /// The step it is on, once it has said one.
    case working(String?)
    case offline(waiting: Int)
    /// A live agent's terminal session takes no message: why, as it says, or nil once it closed.
    case session(String?, waiting: Int)
    case nothing
    case failed(String)
    case queued
    /// Its last message was a turn in this room, which shows what it said.
    case turn(String)
    case said(String)
}

extension Entry {
    static func alone(_ message: Message, from agent: Agent) -> Entry {
        Entry(id: message.id, text: message.text, sentAt: message.createdAt, files: message.files ?? [],
              answers: [Answer(agent: agent.id, address: agent.address, message: message)])
    }
}
