import Chat
import SwiftUI
import UniformTypeIdentifiers
import Wire

/// Where a message is written: its text and its files.
struct Composer: View {
    let space: Space
    let conversation: Conversation
    @State private var draft = Draft()
    @State private var fault: String?
    @State private var sending = false
    @State private var picking = false

    var body: some View {
        VStack(alignment: .leading, spacing: 8) {
            if !draft.files.isEmpty { attached }
            if let fault { Text(fault).font(.caption).foregroundStyle(.red) }
            HStack(alignment: .bottom, spacing: 10) {
                if !inRoom {
                    Button { picking = true } label: {
                        #if os(iOS)
                        Label("Attach a file", systemImage: "plus")
                            .font(.title3)
                            .foregroundStyle(.primary)
                            .disc(.fill.tertiary)
                        #else
                        Label("Attach a file", systemImage: "paperclip")
                        #endif
                    }
                }
                TextField("Message", text: $draft.text, axis: .vertical)
                    .lineLimit(1...8)
                    .textFieldStyle(.plain)
                    #if os(macOS)
                    .onSubmit(send)
                    #else
                    .padding(.leading, inRoom ? 12 : 0)
                    .padding(.vertical, 9)
                    #endif
                Button(action: send) {
                    #if os(iOS)
                    Label("Send", systemImage: "arrow.up")
                        .font(.body.weight(.semibold))
                        .foregroundStyle(ready ? AnyShapeStyle(.background) : AnyShapeStyle(.secondary))
                        .disc(ready ? AnyShapeStyle(.tint) : AnyShapeStyle(.fill.tertiary))
                    #else
                    Label("Send", systemImage: "arrow.up.circle.fill").font(.title2)
                    #endif
                }
                .disabled(!ready)
            }
            .labelStyle(.iconOnly)
            .buttonStyle(.borderless)
            #if os(iOS)
            .padding(6)
            .glass(in: RoundedRectangle(cornerRadius: 26))
            #endif
            if let usage = space.usage, usage.messagesLeft <= 20 {
                Text(usage.messagesLeft == 0 ? "No messages left today. More at \(usage.resetsAt.formatted(date: .omitted, time: .shortened))." : "\(usage.messagesLeft) messages left today")
                    .font(.caption).foregroundStyle(.secondary)
            }
        }
        .padding(.horizontal)
        #if os(iOS)
        .padding(.vertical, 8)
        #else
        .padding(.vertical, 10)
        .background(.bar)
        #endif
        .fileImporter(isPresented: $picking, allowedContentTypes: [.item], allowsMultipleSelection: true, onCompletion: attach)
    }

    private var ready: Bool {
        !draft.isEmpty && !sending && space.canSend
    }

    /// A room takes text only.
    private var inRoom: Bool {
        if case .room = conversation { true } else { false }
    }

    private var attached: some View {
        ScrollView(.horizontal, showsIndicators: false) {
            HStack(spacing: 6) {
                ForEach(Array(draft.files.enumerated()), id: \.offset) { index, file in
                    Button { draft.files.remove(at: index) } label: {
                        Label(file.name, systemImage: "xmark.circle.fill").font(.caption)
                    }
                    .buttonStyle(.bordered)
                    .accessibilityLabel("Remove \(file.name)")
                }
            }
        }
    }

    private func attach(_ picked: Result<[URL], any Error>) {
        do {
            for url in try picked.get() {
                let scoped = url.startAccessingSecurityScopedResource()
                defer { if scoped { url.stopAccessingSecurityScopedResource() } }
                try draft.attach(Attachment(name: url.lastPathComponent, data: Data(contentsOf: url)))
            }
            fault = nil
        } catch {
            fault = words(for: error)
        }
    }

    private func send() {
        guard ready else { return }
        sending = true
        Task {
            do {
                try await space.send(draft, in: conversation)
                draft = Draft()
                fault = nil
            } catch {
                fault = words(for: error)
            }
            sending = false
        }
    }
}

#if os(iOS)
private extension View {
    func disc(_ fill: some ShapeStyle) -> some View {
        frame(width: 40, height: 40).background(fill, in: Circle())
    }
}
#endif
