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
                if !inRoom { Button("Attach a file", systemImage: "paperclip") { picking = true }.labelStyle(.iconOnly) }
                TextField("Message", text: $draft.text, axis: .vertical)
                    .lineLimit(1...8)
                    .textFieldStyle(.plain)
                    #if os(macOS)
                    .onSubmit(send)
                    #endif
                Button("Send", systemImage: "arrow.up.circle.fill", action: send)
                    .labelStyle(.iconOnly)
                    .font(.title2)
                    .disabled(draft.isEmpty || sending || !space.canSend)
            }
            .buttonStyle(.borderless)
            if let usage = space.usage, usage.messagesLeft <= 20 {
                Text(usage.messagesLeft == 0 ? "No messages left today. More at \(usage.resetsAt.formatted(date: .omitted, time: .shortened))." : "\(usage.messagesLeft) messages left today")
                    .font(.caption).foregroundStyle(.secondary)
            }
        }
        .padding(.horizontal)
        .padding(.vertical, 10)
        .background(.bar)
        .fileImporter(isPresented: $picking, allowedContentTypes: [.item], allowsMultipleSelection: true, onCompletion: attach)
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
        guard !draft.isEmpty, !sending, space.canSend else { return }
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
