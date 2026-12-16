import Foundation

/// An account's plan and what it has used today, on a server with accounts (`Usage` in `protocol/types.ts`).
public struct Usage: Codable, Hashable, Sendable {
    public var login: String
    public var plan: Plan
    public var limits: Limits
    public var messagesToday: Int
    public var fileBytesToday: Int
    public var resetsAt: Date
    public var grant: Grant?
    /// Only where Pro is sold.
    public var subscription: Subscription?
    public var endsAt: Date?

    public struct Limits: Codable, Hashable, Sendable {
        public var messagesPerDay: Int
        public var fileBytesPerDay: Int

        public init(messagesPerDay: Int, fileBytesPerDay: Int) {
            self.messagesPerDay = messagesPerDay
            self.fileBytesPerDay = fileBytesPerDay
        }
    }

    /// What the operator gave beyond the plan, until a time or for good.
    public struct Grant: Codable, Hashable, Sendable {
        public var plan: Plan?
        public var messagesPerDay: Int?
        public var until: Date?
    }

    public init(login: String, plan: Plan = .free, limits: Limits, messagesToday: Int = 0, fileBytesToday: Int = 0, resetsAt: Date) {
        self.login = login
        self.plan = plan
        self.limits = limits
        self.messagesToday = messagesToday
        self.fileBytesToday = fileBytesToday
        self.resetsAt = resetsAt
    }

    public var messagesLeft: Int { max(0, limits.messagesPerDay - messagesToday) }
}
