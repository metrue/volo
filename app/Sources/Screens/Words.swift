import Chat
import Foundation
import Wire

// How the app words what the server and the rules say. The same words as the chat's, where it has them.

/// One conversation of one server: what the list selects, and what a notification opens.
public struct Place: Hashable, Sendable {
    public var server: URL
    public var conversation: Conversation

    public init(server: URL, conversation: Conversation) {
        self.server = server
        self.conversation = conversation
    }
}

extension Harness {
    var title: String {
        switch self {
        case .claude: "Claude Code"
        case .codex: "Codex"
        case .pi: "Pi"
        case .cursor: "Cursor"
        default: rawValue
        }
    }
}

extension Agent {
    /// "Claude Code · opus": the harness, and the model once a turn has named it.
    var runs: String { [harness.title, model].compactMap(\.self).joined(separator: " · ") }
}

extension Space {
    var title: String {
        pass.server == Home.cloud ? String(localized: "volo cloud") : pass.server.host() ?? pass.server.absoluteString
    }
}

extension Room {
    /// Why it is not going on, or who is working, then the turns used: the chat's words.
    var standing: String {
        let working = agents.filter { $0.working != nil }.map { String($0.address.prefix { $0 != "@" }) }
        let state = switch paused {
        case .owner?: String(localized: "Paused")
        case .turns?: String(localized: "Paused after \(limit ?? turns) turns")
        case .plan?: String(localized: "Paused: no messages left today")
        case .some(let other): other.rawValue
        case nil: working.isEmpty ? String(localized: "Quiet") : String(localized: "Working: \(working.formatted(.list(type: .and)))")
        }
        let used = limit.map { String(localized: "\(turns) of \($0) turns") } ?? String(localized: "\(turns) turns")
        return "\(state) · \(used)"
    }
}

extension Message {
    /// A step as the agent's harness named it, without the arrow the worker marks tools with.
    static func step(_ line: String) -> String {
        line.hasPrefix("→ ") ? String(line.dropFirst(2)) : line
    }

    var steps: Int { progressCount ?? progress?.count ?? 0 }

    var failure: String {
        let exit = exitCode.map { String(localized: "Failed (exit \($0))") } ?? String(localized: "Failed")
        return error.map { "\(exit): \($0)" } ?? exit
    }
}

extension Date {
    /// How long ago, as the list says it: now, 5m, 3h, then the day.
    var ago: String {
        let seconds = Int(-timeIntervalSinceNow)
        if seconds < 60 { return String(localized: "now") }
        if seconds < 3600 { return "\(seconds / 60)m" }
        if seconds < 86400 { return "\(seconds / 3600)h" }
        return formatted(.dateTime.month(.abbreviated).day())
    }
}

func megabytes(_ bytes: Int) -> String {
    "\(bytes / (1024 * 1024)) MB"
}

/// Why something the user asked for did not happen, in words for them.
func words(for error: any Error) -> String {
    switch error {
    case Draft.Fault.tooMany:
        String(localized: "A message carries at most \(Draft.maxFiles) files")
    case Draft.Fault.tooBig(let name):
        String(localized: "\(name) is over \(megabytes(Draft.maxFileBytes))")
    case let refusal as Refusal:
        refusal.error
    default:
        error.localizedDescription
    }
}
