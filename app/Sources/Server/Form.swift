import Chat
import Foundation

/// A `multipart/form-data` body: how a send carries files.
struct Form {
    private let boundary = "volo-\(UUID().uuidString)"
    private var parts = Data()

    var type: String { "multipart/form-data; boundary=\(boundary)" }
    var body: Data { parts + Data("--\(boundary)--\r\n".utf8) }

    mutating func add(_ name: String, _ value: String) {
        part("name=\"\(name)\"", Data(value.utf8))
    }

    /// The server names and types the file from its name, whatever is claimed here.
    mutating func add(_ file: Attachment) {
        let name = file.name.replacing(/["\r\n]/, with: "_")
        part("name=\"file\"; filename=\"\(name)\"\r\nContent-Type: application/octet-stream", file.data)
    }

    private mutating func part(_ disposition: String, _ data: Data) {
        parts += Data("--\(boundary)\r\nContent-Disposition: form-data; \(disposition)\r\n\r\n".utf8) + data + Data("\r\n".utf8)
    }
}
