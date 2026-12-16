import Chat
import Foundation
import Security

/// Passes in the Keychain, one item per server, readable once the device has been unlocked since it started, so a
/// notification can be answered while it is locked.
public struct Keychain: Vault {
    public struct Failure: Error, Hashable {
        public var status: OSStatus
    }

    let service: String

    public init(service: String = "science.volo") {
        self.service = service
    }

    public func passes() throws -> [Pass] {
        // A query for many items cannot ask for their data, so the servers are listed first.
        var found: CFTypeRef?
        let status = SecItemCopyMatching(item().merging([kSecMatchLimit: kSecMatchLimitAll, kSecReturnAttributes: true]) { $1 } as CFDictionary, &found)
        if status == errSecItemNotFound { return [] }
        try check(status)
        return try (found as? [[CFString: Any]] ?? []).compactMap { $0[kSecAttrAccount] as? String }.compactMap(pass)
    }

    public func keep(_ pass: Pass) throws {
        try forget(pass.server)
        let add = item(pass.server.absoluteString).merging([
            kSecValueData: try JSONEncoder().encode(pass), kSecAttrAccessible: kSecAttrAccessibleAfterFirstUnlock,
        ]) { $1 }
        try check(SecItemAdd(add as CFDictionary, nil))
    }

    public func forget(_ server: URL) throws {
        let status = SecItemDelete(item(server.absoluteString) as CFDictionary)
        if status != errSecItemNotFound { try check(status) }
    }

    private func pass(_ server: String) throws -> Pass? {
        var found: CFTypeRef?
        try check(SecItemCopyMatching(item(server).merging([kSecReturnData: true]) { $1 } as CFDictionary, &found))
        return (found as? Data).flatMap { try? JSONDecoder().decode(Pass.self, from: $0) }
    }

    private func item(_ server: String? = nil) -> [CFString: Any] {
        var item: [CFString: Any] = [kSecClass: kSecClassGenericPassword, kSecAttrService: service]
        item[kSecAttrAccount] = server
        return item
    }

    private func check(_ status: OSStatus) throws {
        if status != errSecSuccess { throw Failure(status: status) }
    }
}
