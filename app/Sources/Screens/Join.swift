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
            #if os(iOS)
            welcome
                .navigationBarTitleDisplayMode(.inline)
                .toolbar {
                    if !home.spaces.isEmpty {
                        ToolbarItem(placement: .cancellationAction) { Button("Cancel") { dismiss() } }
                    }
                }
                .navigationDestination(isPresented: $own) {
                    Form {
                        mine
                        if let fault { Text(fault).foregroundStyle(.red) }
                    }
                    .navigationTitle("Your own server")
                }
            #else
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
            #endif
        }
        #if os(macOS)
        .frame(minWidth: 360, minHeight: 320)
        #endif
        .onChange(of: own) { stop() }
        .onDisappear(perform: stop)
    }

    #if os(iOS)
    private var welcome: some View {
        GeometryReader { bounds in
            ScrollView {
                VStack(spacing: 16) {
                    Spacer(minLength: 16)
                    Image("Bird").resizable().frame(width: 80, height: 80).accessibilityHidden(true)
                    Text("volo").font(.largeTitle).fontDesign(.serif).accessibilityAddTraits(.isHeader)
                    Text("Chat with your coding agents.").foregroundStyle(.secondary)
                    Spacer(minLength: 32)
                    if let code {
                        Text(code.user).font(.title.monospaced().weight(.semibold)).textSelection(.enabled)
                        Text("The code is copied: paste it at GitHub, then this device sees your agents on volo cloud.")
                            .font(.callout).foregroundStyle(.secondary)
                        primary("Open GitHub") { openGitHub(code) }
                        Button("Cancel") { stop() }
                    } else {
                        if let fault { Text(fault).foregroundStyle(.red) }
                        Text("Use your GitHub account for volo cloud.").font(.footnote).foregroundStyle(.secondary)
                        primary("Sign in with GitHub") { run { try await signIn() } }
                            .disabled(working != nil)
                        Button("Your own server") { own = true }
                    }
                }
                .buttonStyle(.borderless)
                .controlSize(.large)
                .multilineTextAlignment(.center)
                .frame(maxWidth: 400)
                .padding(24)
                .frame(maxWidth: .infinity, minHeight: bounds.size.height)
            }
        }
    }

    private func primary(_ title: LocalizedStringKey, action: @escaping () -> Void) -> some View {
        Button(action: action) {
            Text(title).font(.headline).onAccent().frame(maxWidth: .infinity)
        }
        .prominent()
        .buttonBorderShape(.capsule)
    }
    #else
    @ViewBuilder private var cloud: some View {
        if let code {
            Section {
                Text(code.user).font(.largeTitle.monospaced().weight(.semibold)).textSelection(.enabled).frame(maxWidth: .infinity)
                Button("Open GitHub") { openGitHub(code) }
                Label("Waiting for you to paste the code at GitHub", systemImage: "hourglass").foregroundStyle(.secondary)
            } footer: {
                Text("The code is copied: paste it at GitHub, then this device sees your agents on volo cloud.")
            }
        } else {
            Section {
                Button("Sign in with GitHub") { run { try await signIn() } }.disabled(working != nil)
            } footer: {
                Text("The account is the one \"volo login\" uses on your machine.")
            }
        }
    }
    #endif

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
        try Task.checkCancellation()
        self.code = code
        openGitHub(code)
        try await home.join(with: code)
    }

    /// GitHub asks for the code on its own page: copied, it is pasted there instead of typed.
    private func openGitHub(_ code: Code) {
        #if os(iOS)
        UIPasteboard.general.string = code.user
        #else
        NSPasteboard.general.clearContents()
        NSPasteboard.general.setString(code.user, forType: .string)
        #endif
        openURL(code.page)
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
            } catch {
                guard !Task.isCancelled else { return }
                fault = words(for: error)
                code = nil
            }
            if !Task.isCancelled { working = nil }
        }
    }

    private func stop() {
        fault = nil
        working?.cancel()
        working = nil
        code = nil
    }
}
