/// A value the server names with a word, such as a message's status. A word this build does not know is kept as it
/// came, so a newer server never makes an older app fail to read.
public protocol Word: RawRepresentable, Codable, Hashable, Sendable where RawValue == String {
    init(rawValue: String)
}

extension Word {
    public init(from decoder: any Decoder) throws {
        self.init(rawValue: try decoder.singleValueContainer().decode(String.self))
    }

    public func encode(to encoder: any Encoder) throws {
        var container = encoder.singleValueContainer()
        try container.encode(rawValue)
    }
}

public struct Status: Word {
    public let rawValue: String
    public init(rawValue: String) { self.rawValue = rawValue }
    public static let queued = Status(rawValue: "queued"), running = Status(rawValue: "running")
    public static let done = Status(rawValue: "done"), failed = Status(rawValue: "failed")
}

public struct Harness: Word {
    public let rawValue: String
    public init(rawValue: String) { self.rawValue = rawValue }
    public static let claude = Harness(rawValue: "claude"), codex = Harness(rawValue: "codex")
    public static let pi = Harness(rawValue: "pi"), cursor = Harness(rawValue: "cursor")
}

/// Which of an agent's servers: the one on its machine, or the remote one.
public struct Side: Word {
    public let rawValue: String
    public init(rawValue: String) { self.rawValue = rawValue }
    public static let local = Side(rawValue: "local"), remote = Side(rawValue: "remote")
}

/// Where a copied message comes from: the agent's other server, the terminal a live agent's session runs in, or a line:
/// no turn but a mark between turns, such as where a new session began.
public struct Origin: Word {
    public let rawValue: String
    public init(rawValue: String) { self.rawValue = rawValue }
    public static let local = Origin(rawValue: "local"), remote = Origin(rawValue: "remote")
    public static let terminal = Origin(rawValue: "terminal"), line = Origin(rawValue: "line")
}

public struct Plan: Word {
    public let rawValue: String
    public init(rawValue: String) { self.rawValue = rawValue }
    public static let free = Plan(rawValue: "free"), pro = Plan(rawValue: "pro")
}

public struct Subscription: Word {
    public let rawValue: String
    public init(rawValue: String) { self.rawValue = rawValue }
    public static let none = Subscription(rawValue: "none"), active = Subscription(rawValue: "active")
    public static let ending = Subscription(rawValue: "ending"), pastDue = Subscription(rawValue: "past_due")
}

public struct Limit: Word {
    public let rawValue: String
    public init(rawValue: String) { self.rawValue = rawValue }
    public static let messages = Limit(rawValue: "messagesPerDay"), files = Limit(rawValue: "fileBytesPerDay")
}
