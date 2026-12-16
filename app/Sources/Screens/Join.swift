import Chat
import SwiftUI
import Wire

/// Adding a server: volo cloud with GitHub, or your own with its owner token.
struct Join: View {
    let home: Home
    @Environment(\.dismiss) private var dismiss
    @Environment(\.openURL) private var openURL
    @State private var own = false
    @State private var code: Code?
    @State private var address = ""
    @State private var token = ""
    @State private var fault: String?
    @State private var working: Task<Void, Never>?

    var body: some View {
        NavigationStack {
            Form {
                Picker("Server", selection: $own) {
                    Text("volo cloud").tag(false)
                    Text("Your own server").tag(true)
                }
                .pickerStyle(.segmented)
                .labelsHidden()
                if own { mine } else { cloud }
                if let fault { Text(fault).foregroundStyle(.red) }
            }
            .formStyle(.grouped)
            .navigationTitle("Add a server")
            .toolbar {
                ToolbarItem(placement: .cancellationAction) { Button("Cancel") { dismiss() } }
            }
        }
        .frame(minWidth: 360, minHeight: 320)
        .onChange(of: own) { stop() }
        .onDisappear(perform: stop)
    }

    @ViewBuilder private var cloud: some View {
        if let code {
            Section {
                Text(code.user).font(.largeTitle.monospaced().weight(.semibold)).textSelection(.enabled).frame(maxWidth: .infinity)
                Button("Open GitHub") { openURL(code.page) }
                Label("Waiting for you to type the code at GitHub", systemImage: "hourglass").foregroundStyle(.secondary)
            } footer: {
                Text("GitHub asks for this code, then lets this device see your agents on volo cloud.")
            }
        } else {
            Section {
                Button("Sign in with GitHub") { run { try await signIn() } }.disabled(working != nil)
            } footer: {
                Text("The account is the one \"volo login\" uses on your machine.")
            }
        }
    }

    private var mine: some View {
        Section {
            TextField("Server address", text: $address, prompt: Text("agents.example.com"))
                .autocorrectionDisabled()
                #if os(iOS)
                .textInputAutocapitalization(.never)
                .keyboardType(.URL)
                #endif
            SecureField("Owner token", text: $token)
            Button("Add") { run { try await add() } }.disabled(address.isEmpty || token.isEmpty || working != nil)
        } footer: {
            Text("The address is the --url \"volo serve\" runs with, and the token is in owner.env in its --data folder.")
        }
    }

    private func signIn() async throws {
        let code = try await home.code()
        self.code = code
        openURL(code.page)
        try await home.join(with: code)
    }

    private func add() async throws {
        let typed = address.trimmingCharacters(in: .whitespaces)
        guard let server = URL(string: typed.contains("://") ? typed : "https://\(typed)"), server.host() != nil else {
            throw Refusal(error: String(localized: "That is not an address"), status: 0)
        }
        try await home.join(server, token: token.trimmingCharacters(in: .whitespaces))
    }

    private func run(_ work: @escaping () async throws -> Void) {
        fault = nil
        working = Task {
            do {
                try await work()
                dismiss()
            } catch is CancellationError {
            } catch {
                fault = words(for: error)
                code = nil
            }
            working = nil
        }
    }

    private func stop() {
        working?.cancel()
        working = nil
        code = nil
    }
}
