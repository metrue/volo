import Foundation
import Observation
import Wire

/// The relays the user has added, each one a space.
@MainActor @Observable
public final class Home {
    public static let cloud = URL(string: "https://my.volo.science")!

    public private(set) var spaces: [Space] = []
    @ObservationIgnored private var device: Device?
    @ObservationIgnored private let gate: any Gate
    @ObservationIgnored private let vault: any Vault

    public init(gate: any Gate, vault: any Vault) {
        self.gate = gate
        self.vault = vault
    }

    public var spoke: Bool { spaces.contains(where: \.spoke) }

    /// Apple named this device: every relay that sends notifications is asked to, now and when one is added.
    public func reach(_ device: Device) async {
        self.device = device
        for space in spaces { await space.reach(device) }
    }

    /// Opens every relay kept from before.
    public func load() throws {
        for pass in try vault.passes().sorted(by: { $0.relay.absoluteString < $1.relay.absoluteString }) { open(pass) }
    }

    public func code(at relay: URL = cloud) async throws -> Code {
        try await gate.code(at: relay)
    }

    /// Waits for the code to be typed at GitHub, then opens the relay.
    public func join(with code: Code, at relay: URL = cloud) async throws {
        try add(try await gate.pass(for: code, at: relay))
    }

    /// Opens your own relay with its owner token.
    public func join(_ relay: URL, token: String) async throws {
        try add(try await gate.pass(at: relay, token: token))
    }

    /// Takes the relay off this device. Signing out ends this device's pass there, or every device's.
    public func leave(_ space: Space, everywhere: Bool = false) async throws {
        if let device { await space.part(from: device) }
        if space.pass.login != nil { try await gate.leave(space.pass, everywhere: everywhere) }
        try remove(space)
    }

    public func deleteAccount(of space: Space) async throws {
        try await gate.deleteAccount(space.pass)
        try remove(space)
    }

    private func add(_ pass: Pass) throws {
        try vault.keep(pass)
        open(pass)
    }

    private func open(_ pass: Pass) {
        spaces.first { $0.id == pass.relay }?.close()
        spaces.removeAll { $0.id == pass.relay }
        let space = Space(pass: pass, link: gate.link(pass))
        spaces.append(space)
        space.open()
        if let device { Task { await space.reach(device) } }
    }

    private func remove(_ space: Space) throws {
        space.close()
        spaces.removeAll { $0.id == space.id }
        try vault.forget(space.pass.relay)
    }
}
