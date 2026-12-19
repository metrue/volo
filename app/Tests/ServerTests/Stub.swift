import Foundation

/// Answers a session's requests in the test, and keeps what was asked.
final class Stub: URLProtocol, @unchecked Sendable {
    struct Asked: Sendable {
        var method: String, path: String, headers: [String: String], body: Data
        var text: String { String(decoding: body, as: UTF8.self) }
    }

    private static let lock = NSLock()
    nonisolated(unsafe) private static var answers: [(Int, String)] = []
    nonisolated(unsafe) private static var asked: [Asked] = []

    /// A session whose requests get these answers, in order. A negative status is a URLError's code: the request fails.
    static func session(_ answers: (Int, String)...) -> URLSession {
        lock.withLock {
            self.answers = answers
            asked = []
        }
        let configuration = URLSessionConfiguration.ephemeral
        configuration.protocolClasses = [Stub.self]
        return URLSession(configuration: configuration)
    }

    static var requests: [Asked] { lock.withLock { asked } }

    override class func canInit(with request: URLRequest) -> Bool { true }
    override class func canonicalRequest(for request: URLRequest) -> URLRequest { request }
    override func stopLoading() {}

    override func startLoading() {
        var body = request.httpBody ?? Data()
        if let stream = request.httpBodyStream {
            stream.open()
            var buffer = [UInt8](repeating: 0, count: 65536)
            while case let read = stream.read(&buffer, maxLength: buffer.count), read > 0 { body.append(buffer, count: read) }
        }
        let (status, text) = Self.lock.withLock {
            Self.asked.append(Asked(method: request.httpMethod ?? "", path: request.url!.path(), headers: request.allHTTPHeaderFields ?? [:], body: body))
            return Self.answers.isEmpty ? (500, "{\"error\":\"no answer left\"}") : Self.answers.removeFirst()
        }
        if status < 0 { return client!.urlProtocol(self, didFailWithError: URLError(URLError.Code(rawValue: status))) }
        client?.urlProtocol(self, didReceive: HTTPURLResponse(url: request.url!, statusCode: status, httpVersion: nil, headerFields: nil)!, cacheStoragePolicy: .notAllowed)
        client?.urlProtocol(self, didLoad: Data(text.utf8))
        client?.urlProtocolDidFinishLoading(self)
    }
}
