import Foundation

/// The server's list feed: its agents' ids, its rooms' names and, with accounts, the plan's use.
public struct Roster: Decodable, Hashable, Sendable {
    public var ids: [String]
    /// Absent from a server older than rooms.
    public var rooms: [String]?
    public var usage: Usage?

    public init(ids: [String], rooms: [String]? = nil, usage: Usage? = nil) {
        self.ids = ids
        self.rooms = rooms
        self.usage = usage
    }
}

/// One agent's feed: the messages changed since the revision the client last saw, and the agent now.
public struct Update: Decodable, Hashable, Sendable {
    public var rev: Int
    public var messages: [Message]
    public var status: Agent?

    public init(rev: Int, messages: [Message], status: Agent? = nil) {
        self.rev = rev
        self.messages = messages
        self.status = status
    }
}

/// The server said no. `limit` and `resetsAt` come with a plan's daily limit.
public struct Refusal: Error, Decodable, Hashable, Sendable {
    public var error: String
    public var limit: Limit?
    public var resetsAt: Date?
    public var status = 0

    private enum CodingKeys: CodingKey { case error, limit, resetsAt }

    public init(error: String, status: Int, limit: Limit? = nil, resetsAt: Date? = nil) {
        self.error = error
        self.status = status
        self.limit = limit
        self.resetsAt = resetsAt
    }
}

public enum JSON {
    /// The server writes times as milliseconds since 1970.
    public static func decode<T: Decodable>(_ type: T.Type = T.self, from data: Data) throws -> T {
        let decoder = JSONDecoder()
        decoder.dateDecodingStrategy = .millisecondsSince1970
        return try decoder.decode(type, from: data)
    }
}
