import Foundation

/// A room as its server describes it (`RoomState` in `protocol/types.ts`): agents and their owner in one conversation,
/// where every message reaches every agent and they answer each other in turns.
public struct Room: Decodable, Identifiable, Hashable, Sendable {
    public var name: String
    public var agents: [Member]
    /// The turns handed since the owner last spoke, and how many may be; nil for no limit.
    public var turns: Int
    public var limit: Int?
    /// Why the room hands no turns now, when it does not.
    public var paused: Hold?

    public struct Member: Decodable, Identifiable, Hashable, Sendable {
        public var id: String
        public var address: String
        /// Since when it has been on its turn.
        public var working: Date?

        public init(id: String, address: String, working: Date? = nil) {
            self.id = id
            self.address = address
            self.working = working
        }
    }

    public init(name: String, agents: [Member] = [], turns: Int = 0, limit: Int? = nil, paused: Hold? = nil) {
        self.name = name
        self.agents = agents
        self.turns = turns
        self.limit = limit
        self.paused = paused
    }

    public var id: String { name }
}

public struct Hold: Word {
    public let rawValue: String
    public init(rawValue: String) { self.rawValue = rawValue }
    /// The owner paused it, its turns ran out, or the plan's messages for today did.
    public static let owner = Hold(rawValue: "captain"), turns = Hold(rawValue: "turns"), plan = Hold(rawValue: "plan")
}

/// Something said in a room, by its owner or by an agent.
public struct Post: Decodable, Identifiable, Hashable, Sendable {
    public var seq: Int
    /// An agent's address, or the owner's word for themselves.
    public var from: String
    public var text: String
    public var at: Date

    public init(seq: Int, from: String = Post.owner, text: String, at: Date = .now) {
        self.seq = seq
        self.from = from
        self.text = text
        self.at = at
    }

    /// `CAPTAIN` in `protocol/types.ts`.
    public static let owner = "captain"

    public var id: Int { seq }
    public var mine: Bool { from == Self.owner }
}

/// A room's feed: the room now, and the posts after the last one the client saw.
public struct Scene: Decodable, Hashable, Sendable {
    public var state: Room
    public var posts: [Post]

    public init(state: Room, posts: [Post] = []) {
        self.state = state
        self.posts = posts
    }
}
