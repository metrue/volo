import Chat
import QuickLook
import SwiftUI
import Wire

/// One conversation: what was said and what came back, newest at the bottom, and the place to write.
struct Talk: View {
    let space: Space
    let conversation: Conversation
    @State private var atEnd = true
    @State private var following = false

    var body: some View {
        let entries = space.entries(in: conversation)
        ScrollViewReader { reader in
            ScrollView {
                // Not lazy: a lazy stack guesses at heights, and the scroll to the end then lands short of it.
                VStack(alignment: .leading, spacing: 24) {
                    ForEach(entries) { entry in
                        if entry.origin == .line { Line(text: entry.text) } else { Turn(space: space, entry: entry) }
                    }
                    if let agent { ForEach(agent.asks ?? []) { Asking(space: space, agent: agent, ask: $0) } }
                    if let room { Posts(space: space, room: room) }
                    Color.clear.frame(height: 1).id(Self.end).onScrollVisibilityChange { if $0 || !following { atEnd = $0 } }
                }
                .padding()
            }
            #if os(iOS)
            .scrollDismissesKeyboard(.interactively)
            .softTop()
            #endif
            .defaultScrollAnchor(.bottom)
            // Stays with what arrives while the reader is at the end, and leaves them alone further up. The scroll
            // waits for the new content to be laid out, which pushes the end out of sight for a moment.
            .onChange(of: Shown(entries: entries, posts: room.map { space.posts(in: $0.name) } ?? [], working: room.map(space.working) ?? [], asks: agent?.asks ?? [])) {
                guard atEnd else { return }
                following = true
                Task {
                    reader.scrollTo(Self.end, anchor: .bottom)
                    following = false
                }
            }
        }
        .overlay {
            if let room {
                if space.posts(in: room.name).isEmpty, space.working(in: room).isEmpty { Unsaid(room: room) }
            } else if entries.isEmpty, agent?.asks?.isEmpty != false {
                ContentUnavailableView("No messages yet", systemImage: "text.bubble")
            }
        }
        .bottomBar { Composer(space: space, conversation: conversation) }
        .navigationTitle(title)
        #if os(iOS)
        .navigationBarTitleDisplayMode(.inline)
        .toolbar(removing: .title)
        .toolbar {
            // Beside the back button, as plain text rather than in a glass capsule of its own.
            if #available(iOS 26, *) {
                ToolbarItem(placement: .topBarLeading) { heading }.sharedBackgroundVisibility(.hidden)
            } else {
                ToolbarItem(placement: .topBarLeading) { heading }
            }
        }
        #else
        .navigationSubtitle(subtitle)
        #endif
        .toolbar {
            if let room { Pause(space: space, room: room) }
        }
    }

    private static let end = "end"

    #if os(iOS)
    private var heading: some View {
        VStack(alignment: .leading, spacing: 1) {
            Text(title).font(.headline)
            if !subtitle.isEmpty { Text(subtitle).font(.caption).foregroundStyle(.secondary) }
        }
        .lineLimit(1)
        .accessibilityElement(children: .combine)
        .accessibilityAddTraits(.isHeader)
    }
    #endif

    private struct Shown: Equatable {
        let entries: [Entry]
        let posts: [Post]
        let working: [Answer]
        let asks: [Ask]
    }

    private var room: Room? {
        guard case .room(let name) = conversation else { return nil }
        return space.rooms.first { $0.name == name }
    }

    private var agent: Agent? {
        guard case .agent(let id) = conversation else { return nil }
        return space.agents.first { $0.id == id }
    }

    private var subtitle: String {
        room?.standing ?? agent.map { "\($0.runs) · \($0.machine)" } ?? ""
    }

    private var title: String {
        switch conversation {
        case .agent: agent?.name ?? ""
        case .room(let name): name
        }
    }
}

/// Pause, or Resume: only the owner holds a room or lets it go on.
struct Pause: View {
    let space: Space
    let room: Room
    @State private var fault: String?

    var body: some View {
        Button(room.paused == nil ? "Pause" : "Resume", systemImage: room.paused == nil ? "pause" : "play") {
            Task {
                do { try await space.hold(room.name, room.paused == nil) } catch { fault = words(for: error) }
            }
        }
        .help(room.standing)
        .alert("The room could not be changed", isPresented: .constant(fault != nil), presenting: fault) { _ in
            Button("OK") { fault = nil }
        } message: {
            Text($0)
        }
    }
}

/// A permission prompt the agent's session waits on, for the owner to answer here or at the terminal.
struct Asking: View {
    let space: Space
    let agent: Agent
    let ask: Ask
    @State private var sending = false
    @State private var fault: String?

    var body: some View {
        VStack(alignment: .leading, spacing: 8) {
            Text("Asks to use \(ask.tool)").font(.headline)
            if !ask.text.isEmpty { Text(ask.text).textSelection(.enabled) }
            if let input = ask.input {
                Text(input).font(.caption.monospaced()).textSelection(.enabled).padding(8)
                    .frame(maxWidth: .infinity, alignment: .leading)
                    .background(.quaternary, in: RoundedRectangle(cornerRadius: 8))
            }
            HStack {
                Button("Allow") { decide(true) }.buttonStyle(.borderedProminent)
                Button("Deny") { decide(false) }.buttonStyle(.bordered)
            }
            .disabled(sending)
        }
        .padding()
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(.background.secondary, in: RoundedRectangle(cornerRadius: 14))
        .alert("The prompt could not be answered", isPresented: .constant(fault != nil), presenting: fault) { _ in
            Button("OK") { fault = nil }
        } message: {
            Text($0)
        }
    }

    private func decide(_ allow: Bool) {
        sending = true
        Task {
            do { try await space.decide(ask, of: agent, allow: allow) } catch { fault = words(for: error) }
            sending = false
        }
    }
}

/// A room in order: what was said, then each agent on its turn.
struct Posts: View {
    let space: Space
    let room: Room

    var body: some View {
        ForEach(space.posts(in: room.name)) { Said(post: $0) }
        ForEach(space.working(in: room)) { Reply(answer: $0, named: true) }
    }
}

struct Unsaid: View {
    let room: Room

    var body: some View {
        let addresses = room.agents.map(\.address).formatted(.list(type: .and))
        ContentUnavailableView {
            Label("Nothing said in \(room.name) yet", systemImage: "person.3")
        } description: {
            if room.agents.isEmpty {
                Text("No agent is in this room. Add one from the chat, or with \"volo room add\".")
            } else {
                Text("What you write reaches every agent in it: \(addresses).")
            }
        }
    }
}

private struct Outgoing: View {
    let text: String

    var body: some View {
        Text(text)
            .textSelection(.enabled)
            #if os(iOS)
            .padding(.horizontal, 15)
            .padding(.vertical, 10)
            .background(.fill.tertiary, in: RoundedRectangle(cornerRadius: 20))
            .padding(.leading, 36)
            #else
            .padding(.horizontal, 12)
            .padding(.vertical, 8)
            .background(.fill.tertiary, in: RoundedRectangle(cornerRadius: 14))
            #endif
    }
}

/// One post in a room: the owner's as their own messages are, an agent's under its address.
struct Said: View {
    let post: Post

    var body: some View {
        if post.mine {
            VStack(alignment: .trailing, spacing: 4) {
                Outgoing(text: post.text)
                Text(post.at, style: .time).font(.caption2).foregroundStyle(.secondary)
            }
            .frame(maxWidth: .infinity, alignment: .trailing)
        } else {
            VStack(alignment: .leading, spacing: 8) {
                HStack(spacing: 6) {
                    Text(post.from).font(.caption.weight(.semibold))
                    Text(post.at, style: .time).font(.caption2)
                }
                .foregroundStyle(.secondary)
                Prose(text: post.text)
            }
            .frame(maxWidth: .infinity, alignment: .leading)
        }
    }
}

/// Something the user said, with each agent's answer under it.
struct Turn: View {
    let space: Space
    let entry: Entry

    var body: some View {
        VStack(alignment: .leading, spacing: 12) {
            VStack(alignment: .trailing, spacing: 4) {
                if let room = entry.answers.first?.message.room {
                    Text("A turn in the room \(room)").font(.callout).foregroundStyle(.secondary)
                } else if !entry.text.isEmpty {
                    Outgoing(text: entry.text)
                }
                if let answer = entry.answers.first {
                    ForEach(Array(entry.files.enumerated()), id: \.offset) { index, file in
                        Sent(space: space, answer: answer, index: index, file: file)
                    }
                }
                let time = Text(entry.sentAt, style: .time)
                (entry.origin == .terminal ? Text("\(time) · \(String(localized: "Typed in the terminal"))") : time)
                    .font(.caption2).foregroundStyle(.secondary)
            }
            .frame(maxWidth: .infinity, alignment: .trailing)
            ForEach(entry.answers) { answer in
                Reply(answer: answer, named: false, agent: space.agents.first { $0.id == answer.agent })
            }
        }
    }
}

struct Line: View {
    let text: String

    var body: some View {
        HStack(spacing: 12) {
            VStack { Divider() }
            Text(text).font(.caption).foregroundStyle(.secondary).multilineTextAlignment(.center).layoutPriority(1)
            VStack { Divider() }
        }
    }
}

/// A file that went with a message. A copy from the agent's other server names it only: that server holds the bytes.
struct Sent: View {
    let space: Space
    let answer: Answer
    let index: Int
    let file: File
    @State private var opened: URL?
    @State private var fault: String?

    var body: some View {
        Button(action: open) {
            Label("\(file.name) · \(file.size.formatted(.byteCount(style: .file)))", systemImage: file.type.hasPrefix("image/") ? "photo" : "doc")
                .font(.callout)
        }
        .buttonStyle(.bordered)
        .disabled(answer.message.origin != nil)
        .quickLookPreview($opened)
        .alert("The file could not be opened", isPresented: .constant(fault != nil), presenting: fault) { _ in
            Button("OK") { fault = nil }
        } message: {
            Text($0)
        }
    }

    private func open() {
        Task {
            do {
                let folder = FileManager.default.temporaryDirectory.appending(path: answer.message.id)
                try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
                let url = folder.appending(path: file.name)
                try await space.file(index, of: answer).write(to: url)
                opened = url
            } catch {
                fault = words(for: error)
            }
        }
    }
}

/// One agent's answer: its steps under one line, its reply, and how it stands when that is not "done".
struct Reply: View {
    let answer: Answer
    let named: Bool
    var agent: Agent?
    @State private var open = false

    var body: some View {
        let message = answer.message, working = message.status == .running
        VStack(alignment: .leading, spacing: 8) {
            if named { Text(answer.address).font(.caption.weight(.semibold)).foregroundStyle(.secondary) }
            if working || message.steps > 0 {
                DisclosureGroup(isExpanded: $open) {
                    VStack(alignment: .leading, spacing: 2) {
                        ForEach(Array((message.progress ?? []).enumerated()), id: \.offset) { _, line in
                            Text(Message.step(line)).font(.caption.monospaced()).foregroundStyle(.secondary).frame(maxWidth: .infinity, alignment: .leading)
                        }
                    }
                    .padding(.top, 4)
                } label: {
                    HStack(spacing: 6) {
                        if working { ProgressView().controlSize(.small) }
                        Text(working ? message.progress?.last.map(Message.step) ?? String(localized: "Working") : message.steps == 1 ? String(localized: "1 step") : String(localized: "\(message.steps) steps"))
                            .font(.caption).foregroundStyle(.secondary).lineLimit(1)
                    }
                }
            }
            if let reply = message.reply, !reply.isEmpty { Prose(text: reply) }
            if message.status == .failed {
                Text(message.failure).font(.callout).foregroundStyle(.red).textSelection(.enabled)
            } else if message.status == .queued {
                Text(agent?.online == true ? String(localized: "Queued") : agent?.note ?? String(localized: "Waiting for \(answer.address) to come online")).font(.callout).foregroundStyle(.secondary)
            }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
    }
}
