import Foundation

/// One message to an agent and, in time, its answer. `protocol/types.ts` is where the server defines it.
public struct Message: Codable, Identifiable, Hashable, Sendable {
    public var id: String
    public var text: String
    public var status: Status
    public var createdAt: Date
    public var finishedAt: Date?
    public var reply: String?
    public var exitCode: Int?
    public var error: String?
    /// The last lines of what the agent did; `progressCount` counts every line there has been.
    public var progress: [String]?
    public var progressCount: Int?
    /// Set on a copy: from the agent's other server, which holds the files, or from a live agent's terminal.
    public var origin: Origin?
    public var files: [File]?
    /// A turn in this room: its text is the room's posts, which the room shows.
    public var room: String?

    public init(id: String, text: String, status: Status = .queued, createdAt: Date = .now, finishedAt: Date? = nil,
                reply: String? = nil, error: String? = nil, progress: [String]? = nil, origin: Origin? = nil,
                files: [File]? = nil, room: String? = nil) {
        self.id = id
        self.text = text
        self.status = status
        self.createdAt = createdAt
        self.finishedAt = finishedAt
        self.reply = reply
        self.error = error
        self.progress = progress
        self.origin = origin
        self.files = files
        self.room = room
    }
}

public struct File: Codable, Hashable, Sendable {
    public var name: String
    public var type: String
    public var size: Int

    public init(name: String, type: String, size: Int) {
        self.name = name
        self.type = type
        self.size = size
    }
}
