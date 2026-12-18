import Chat
import SwiftUI
import Wire

/// One server's account: the plan's use today where the server has accounts, and the ways out.
struct Account: View {
    let home: Home
    let space: Space
    @Environment(\.dismiss) private var dismiss
    @State private var deleting = false
    @State private var fault: String?

    var body: some View {
        NavigationStack {
            Form {
                if let usage = space.usage {
                    #if os(iOS)
                    Section { profile(usage) }
                    Section { allowance(usage) }
                    #else
                    Section {
                        profile(usage)
                        allowance(usage)
                    }
                    #endif
                } else {
                    Section { LabeledContent("Server", value: space.pass.server.absoluteString) }
                }
                if space.notifies == false {
                    Section { Text("This server sends no notifications. volo cloud does.").foregroundStyle(.secondary) }
                }
                if let fault { Text(fault).foregroundStyle(.red) }
                Section {
                    if space.pass.login == nil {
                        Button("Remove this server") { leave() }
                    } else {
                        Button("Sign out") { leave() }
                        Button("Sign out everywhere") { leave(everywhere: true) }
                        Button("Delete account", role: .destructive) { deleting = true }
                    }
                } footer: {
                    if space.pass.login != nil { Text("Signing out everywhere also ends \"volo login\" on your machines; agents that are up keep running.") }
                }
            }
            .formStyle(.grouped)
            .navigationTitle(space.title)
            .toolbar {
                ToolbarItem(placement: .confirmationAction) { Button("Done") { dismiss() } }
            }
            .confirmationDialog("Delete this account, its agents and their messages?", isPresented: $deleting, titleVisibility: .visible) {
                Button("Delete account", role: .destructive) { run { try await home.deleteAccount(of: space) } }
            } message: {
                Text("This cannot be undone. A Pro subscription is cancelled with it.")
            }
        }
        #if os(macOS)
        .frame(minWidth: 360, minHeight: 360)
        #endif
    }

    @ViewBuilder private func profile(_ usage: Usage) -> some View {
        LabeledContent("Account", value: usage.login)
        LabeledContent("Plan", value: usage.plan == .pro ? "Pro" : usage.plan == .free ? String(localized: "Free") : usage.plan.rawValue)
    }

    @ViewBuilder private func allowance(_ usage: Usage) -> some View {
        meter("Messages today", "\(usage.messagesToday) / \(usage.limits.messagesPerDay)", usage.messagesToday, of: usage.limits.messagesPerDay)
        meter("Files today", "\(megabytes(usage.fileBytesToday)) / \(megabytes(usage.limits.fileBytesPerDay))", usage.fileBytesToday, of: usage.limits.fileBytesPerDay)
        LabeledContent("Resets at", value: usage.resetsAt.formatted(date: .omitted, time: .shortened))
    }

    private func meter(_ title: LocalizedStringKey, _ value: String, _ used: Int, of limit: Int) -> some View {
        VStack(alignment: .leading, spacing: 6) {
            LabeledContent(title, value: value)
            ProgressView(value: Double(min(used, limit)), total: Double(max(limit, 1)))
        }
    }

    private func leave(everywhere: Bool = false) {
        run { try await home.leave(space, everywhere: everywhere) }
    }

    private func run(_ work: @escaping () async throws -> Void) {
        Task {
            do {
                try await work()
                dismiss()
            } catch {
                fault = words(for: error)
            }
        }
    }
}
