import Chat
import SwiftUI
import Wire

/// The whole app: the servers' agents on one side, a conversation on the other. On an iPhone the two stack.
public struct Root: View {
    private let home: Home
    @Binding private var place: Place?
    @State private var joining = false
    @State private var account: Space?

    public init(home: Home, place: Binding<Place?>) {
        self.home = home
        _place = place
    }

    public var body: some View {
        #if os(iOS)
        if home.spaces.isEmpty {
            Join(home: home)
        } else {
            conversations
        }
        #else
        conversations
            .onAppear { joining = home.spaces.isEmpty }
            .onChange(of: home.spaces.isEmpty) { joining = home.spaces.isEmpty }
        #endif
    }

    private var conversations: some View {
        NavigationSplitView {
            Sidebar(home: home, place: $place, joining: $joining, account: $account)
        } detail: {
            if let place, let space = home.spaces.first(where: { $0.id == place.server }) {
                Talk(space: space, conversation: place.conversation).id(place)
            } else {
                ContentUnavailableView("No conversation", systemImage: "bubble.left.and.bubble.right", description: Text("Pick an agent or a room."))
            }
        }
        .sheet(isPresented: $joining) { Join(home: home) }
        .sheet(item: $account) { Account(home: home, space: $0) }
    }
}

struct Sidebar: View {
    let home: Home
    @Binding var place: Place?
    @Binding var joining: Bool
    @Binding var account: Space?

    var body: some View {
        List(selection: $place) {
            ForEach(home.spaces) { space in
                Section {
                    ForEach(space.rooms) { room in
                        #if os(iOS)
                        Item(name: room.name, detail: room.standing) { Image(systemName: "person.3").foregroundStyle(.secondary) }
                            .tag(Place(server: space.id, conversation: .room(room.name)))
                        #else
                        Label {
                            VStack(alignment: .leading, spacing: 2) {
                                Text(room.name).font(.headline)
                                Text(room.standing).font(.caption).foregroundStyle(.secondary)
                            }
                        } icon: {
                            Image(systemName: "person.3")
                        }
                        .tag(Place(server: space.id, conversation: .room(room.name)))
                        #endif
                        ForEach(space.agents(in: room.name)) { agent in
                            Row(space: space, agent: agent).padding(.leading, 20).tag(Place(server: space.id, conversation: .agent(agent.id)))
                        }
                    }
                    ForEach(space.agents(in: nil)) { agent in
                        Row(space: space, agent: agent).tag(Place(server: space.id, conversation: .agent(agent.id)))
                    }
                    if space.agents.isEmpty, space.state == .live {
                        Text("No agents yet. Run \"volo up\" on your machine.").font(.callout).foregroundStyle(.secondary)
                    }
                } header: {
                    header(space)
                }
                #if os(iOS)
                .listRowSeparator(.hidden)
                .listSectionSeparator(.hidden)
                #endif
            }
        }
        #if os(iOS)
        .listStyle(.plain)
        #endif
        .navigationTitle("volo")
        .navigationSplitViewColumnWidth(min: 240, ideal: 300)
        .overlay {
            if home.spaces.isEmpty {
                ContentUnavailableView("No server yet", systemImage: "antenna.radiowaves.left.and.right", description: Text("Add volo cloud or your own server to see your agents."))
            }
        }
        .toolbar {
            #if os(iOS)
            accounts
            #endif
            Button("Add a server", systemImage: "plus") { joining = true }
        }
    }

    #if os(iOS)
    /// One glass capsule at the top holds the accounts with Add a server, in place of a button on each server.
    @ViewBuilder private var accounts: some View {
        if let only = home.spaces.first, home.spaces.count == 1 {
            Button("Account", systemImage: "person.crop.circle") { account = only }
        } else {
            Menu("Account", systemImage: "person.crop.circle") {
                ForEach(home.spaces) { space in Button(space.title) { account = space } }
            }
        }
    }
    #endif

    private func header(_ space: Space) -> some View {
        HStack {
            Text(space.title)
            switch space.state {
            case .connecting, .lost: Text("Connecting…").foregroundStyle(.secondary)
            case .closed: Text("Signed out").foregroundStyle(.red)
            case .live: EmptyView()
            }
            #if os(macOS)
            Spacer()
            Button { account = space } label: {
                Label("Account", systemImage: "person.crop.circle").labelStyle(.iconOnly)
            }
            .buttonStyle(.borderless)
            #endif
        }
        #if os(iOS)
        .font(.body)
        .foregroundStyle(.secondary)
        .textCase(nil)
        #endif
    }
}

/// A row on the iPhone: a name, one line under it, and how it stands at the end.
struct Item<Mark: View>: View {
    let name: String
    let detail: String
    @ViewBuilder let mark: Mark

    var body: some View {
        HStack(spacing: 12) {
            VStack(alignment: .leading, spacing: 3) {
                Text(name).font(.title3)
                Text(detail).foregroundStyle(.secondary)
            }
            .lineLimit(1)
            Spacer(minLength: 8)
            mark.frame(width: 24)
        }
        .padding(.vertical, 6)
        .accessibilityElement(children: .combine)
    }
}

struct Row: View {
    let space: Space
    let agent: Agent

    var body: some View {
        #if os(iOS)
        Item(name: name, detail: glance) { mark }
            .accessibilityValue(space.activity(of: agent) == .running ? Text("Working") : Text(verbatim: ""))
        #else
        let last = space.entries(in: .agent(agent.id)).last?.answers.first?.message
        HStack(alignment: .firstTextBaseline, spacing: 10) {
            Circle().fill(dot).frame(width: 8, height: 8)
            VStack(alignment: .leading, spacing: 2) {
                HStack {
                    Text(name).font(.headline)
                    Spacer()
                    if let last { Text((last.finishedAt ?? last.createdAt).ago).font(.caption).foregroundStyle(.secondary) }
                }
                Text("\(agent.runs) · \(agent.machine)").font(.caption).foregroundStyle(.secondary)
                Text(glance).font(.subheadline).foregroundStyle(.secondary).lineLimit(2)
            }
        }
        .padding(.vertical, 2)
        .accessibilityElement(children: .combine)
        #endif
    }

    private var name: String {
        space.agents.filter { $0.name == agent.name }.count > 1 ? agent.address : agent.name
    }

    #if os(iOS)
    @ViewBuilder private var mark: some View {
        if case .asking = space.glance(at: agent) {
            Circle().fill(Color.cinnabar).frame(width: 9, height: 9)
        } else {
            switch space.activity(of: agent) {
            case .running: ProgressView().controlSize(.small)
            case .idle: Image(systemName: "circle").foregroundStyle(.secondary)
            case .offline: Image(systemName: "circle.dashed").foregroundStyle(.tertiary)
            }
        }
    }
    #else
    private var dot: Color {
        switch space.activity(of: agent) {
        case .running: .accentColor
        case .idle: .green
        case .offline: .gray.opacity(0.5)
        }
    }
    #endif

    private static func waiting(_ why: String, _ count: Int) -> String {
        count > 0 ? String(localized: "\(why), \(count) waiting") : why
    }

    private var glance: String {
        switch space.glance(at: agent) {
        case .asking(let tool): String(localized: "Asks to use \(tool)")
        case .working(let step): step.map(Message.step) ?? String(localized: "Working")
        case .offline(let waiting): Self.waiting(String(localized: "Offline"), waiting)
        case .session(let note, let waiting): Self.waiting(note ?? String(localized: "Session closed"), waiting)
        case .nothing: String(localized: "No messages yet")
        case .failed(let why): why.isEmpty ? String(localized: "Failed") : String(localized: "Failed: \(why)")
        case .queued: String(localized: "Queued")
        case .turn(let room): String(localized: "A turn in the room \(room)")
        case .said(let text): Markdown.opening(text)
        }
    }
}
