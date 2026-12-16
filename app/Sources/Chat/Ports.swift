import Foundation
import Wire

// What Chat needs from outside itself. Server implements these against a real server, and tests with fakes.

/// A feed's value, or word that the server stopped answering and is being asked again.
public enum Signal<Value: Sendable>: Sendable {
    case value(Value)
    case lost
}

/// The server closed a feed for good: `signed out`, `removed`, `not found`, `account deleted`.
public struct Gone: Error, Hashable, Sendable {
    public var reason: String

    public init(reason: String) { self.reason = reason }
}

/// What the user is about to send.
public struct Draft: Hashable, Sendable {
    public var text: String
    public var files: [Attachment]

    public init(text: String = "", files: [Attachment] = []) {
        self.text = text
        self.files = files
    }
}

extension Draft {
    /// What one send may carry (`protocol/limits.ts`).
    public static let maxFiles = 5, maxFileBytes = 10 * 1024 * 1024

    public enum Fault: Error, Hashable, Sendable {
        case tooMany
        case tooBig(name: String)
    }

    public var isEmpty: Bool { files.isEmpty && text.allSatisfy(\.isWhitespace) }

    public mutating func attach(_ file: Attachment) throws(Fault) {
        guard files.count < Self.maxFiles else { throw .tooMany }
        guard file.data.count <= Self.maxFileBytes else { throw .tooBig(name: file.name) }
        files.append(file)
    }
}

public struct Attachment: Hashable, Sendable {
    public var name: String
    public var data: Data

    public init(name: String, data: Data) {
        self.name = name
        self.data = data
    }
}

/// This device, as Apple's push service names it. A build run from Xcode is known to Apple's sandbox service only.
public struct Device: Hashable, Sendable {
    public var token: String
    public var sandbox: Bool

    public init(token: String, sandbox: Bool) {
        self.token = token
        self.sandbox = sandbox
    }
}

/// One server, as one signed-in owner. The feeds keep themselves open, and end only by throwing `Gone`.
public protocol Link: Sendable {
    func roster() -> AsyncThrowingStream<Signal<Roster>, any Error>
    func feed(of agent: String) -> AsyncThrowingStream<Signal<Update>, any Error>
    func send(_ draft: Draft, to agent: String) async throws -> Message
    func file(_ index: Int, of message: String, from agent: String) async throws -> Data
    func scene(of room: String) -> AsyncThrowingStream<Signal<Scene>, any Error>
    func post(_ text: String, in room: String) async throws -> Post
    /// Holds the room, or lets it go on.
    func hold(_ room: String, _ paused: Bool) async throws -> Room
    /// Answers a permission prompt the agent's session waits on.
    func decide(_ ask: String, of agent: String, allow: Bool) async throws
    /// Asks the server to notify the device when a message settles. False where the server sends no notifications.
    func notify(_ device: Device) async throws -> Bool
    func forget(_ device: Device) async throws
}

/// The right to use a server: the owner's token, and on a server with accounts the GitHub login it belongs to.
public struct Pass: Codable, Hashable, Sendable {
    public var server: URL
    public var token: String
    public var login: String?

    public init(server: URL, token: String, login: String? = nil) {
        self.server = server
        self.token = token
        self.login = login
    }

    // The passes a device already keeps name the server `relay`, as it was once called.
    enum CodingKeys: String, CodingKey {
        case server = "relay", token, login
    }
}

/// What the user types at GitHub to let this device in.
public struct Code: Hashable, Sendable {
    public var user: String
    public var page: URL
    public var device: String
    public var interval: Duration
    public var expires: Date

    public init(user: String, page: URL, device: String, interval: Duration, expires: Date) {
        self.user = user
        self.page = page
        self.device = device
        self.interval = interval
        self.expires = expires
    }
}

/// Getting into a server, and out of it.
public protocol Gate: Sendable {
    /// On a server with accounts: starts GitHub's sign-in for a device.
    func code(at server: URL) async throws -> Code
    /// Waits until the user has typed the code at GitHub.
    func pass(for code: Code, at server: URL) async throws -> Pass
    /// On your own server: checks the owner token.
    func pass(at server: URL, token: String) async throws -> Pass
    func link(_ pass: Pass) -> any Link
    /// Ends this pass on its server, or every pass and session of the account.
    func leave(_ pass: Pass, everywhere: Bool) async throws
    func deleteAccount(_ pass: Pass) async throws
}

/// Where passes are kept between launches.
public protocol Vault: Sendable {
    func passes() throws -> [Pass]
    func keep(_ pass: Pass) throws
    func forget(_ server: URL) throws
}
