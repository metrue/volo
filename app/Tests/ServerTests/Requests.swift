import Chat
import Foundation
import Server
import Testing
import Wire

private let server = URL(string: "https://server.test")!
private let message = #"{"id":"m1","text":"hi","status":"queued","createdAt":1}"#

// One session's answers at a time: the stub is shared.
@Suite(.serialized) struct Requests {
    @Test func aSendCarriesTheTokenAndTheTextAsJSON() async throws {
        let client = Client(server: server, token: "secret", session: Stub.session((202, message)))
        #expect(try await client.send(Draft(text: "hi"), to: "api-air").id == "m1")
        let asked = try #require(Stub.requests.first)
        #expect([asked.method, asked.path] == ["POST", "/d/workers/api-air/messages"])
        #expect(asked.headers["Authorization"] == "Bearer secret" && asked.headers["Content-Type"] == "application/json")
        #expect(asked.text == #"{"text":"hi"}"#)
    }

    @Test func aSendWithFilesIsAForm() async throws {
        let client = Client(server: server, token: "secret", session: Stub.session((202, message)))
        let draft = Draft(text: "read", files: [Attachment(name: "a \"b\".md", data: Data("# notes".utf8))])
        #expect(try await client.send(draft, to: "api-air").id == "m1")
        let asked = try #require(Stub.requests.first)
        #expect(asked.path == "/d/workers/api-air/messages")
        let boundary = try #require(asked.headers["Content-Type"]?.split(separator: "boundary=").last)
        #expect(asked.text.components(separatedBy: "--\(boundary)").count == 4)
        #expect(asked.text.contains("name=\"text\"\r\n\r\nread\r\n"))
        #expect(asked.text.contains("name=\"file\"; filename=\"a _b_.md\"\r\nContent-Type: application/octet-stream\r\n\r\n# notes\r\n"))
    }

    @Test func aRefusalCarriesTheServersWordsItsStatusAndThePlansLimit() async {
        let limit = #"{"error":"This account can send 200 messages a day","limit":"messagesPerDay","resetsAt":1767225600000}"#
        let client = Client(server: server, token: "secret", session: Stub.session((403, limit), (502, "<html>")))
        await #expect(throws: Refusal(error: "This account can send 200 messages a day", status: 403, limit: .messages, resetsAt: Date(timeIntervalSince1970: 1_767_225_600))) {
            try await client.send(Draft(text: "hi"), to: "api-air")
        }
        await #expect { try await client.file(0, of: "m1", from: "api-air") } throws: { ($0 as? Refusal)?.status == 502 }
    }

    @Test func githubsDeviceFlowPollsUntilTheCodeIsTyped() async throws {
        let started = #"{"deviceCode":"dev","userCode":"ABCD-1234","verificationUri":"https://github.com/login/device","interval":0,"expiresIn":900}"#
        let door = Door(session: Stub.session((200, started), (202, #"{"pending":true}"#), (202, #"{"pending":true,"interval":0}"#), (200, #"{"token":"acct.secret","login":"octocat"}"#)))
        let code = try await door.code(at: server)
        #expect(code.user == "ABCD-1234" && code.page.absoluteString == "https://github.com/login/device")
        #expect(try await door.pass(for: code, at: server) == Pass(server: server, token: "acct.secret", login: "octocat"))
        #expect(Stub.requests.map(\.path) == ["/auth/device", "/auth/device/poll", "/auth/device/poll", "/auth/device/poll"])
        #expect(Stub.requests.last?.text == #"{"deviceCode":"dev"}"#)
    }

    @Test func aPollIOSDroppedInTheBackgroundIsAskedAgain() async throws {
        let dropped = URLError.Code.cancelled.rawValue, lost = URLError.Code.networkConnectionLost.rawValue
        let door = Door(session: Stub.session((dropped, ""), (lost, ""), (200, #"{"token":"acct.secret","login":"octocat"}"#)))
        let code = Code(user: "A", page: server, device: "dev", interval: .zero, expires: .distantFuture)
        #expect(try await door.pass(for: code, at: server) == Pass(server: server, token: "acct.secret", login: "octocat"))
        #expect(Stub.requests.count == 3)
    }

    @Test func aBrokenConnectionStillEndsTheSignIn() async throws {
        let door = Door(session: Stub.session((URLError.Code.secureConnectionFailed.rawValue, "")))
        let code = Code(user: "A", page: server, device: "dev", interval: .zero, expires: .distantFuture)
        await #expect { try await door.pass(for: code, at: server) } throws: { ($0 as? URLError)?.code == .secureConnectionFailed }
    }

    @Test func aDeniedSignInSaysWhy() async throws {
        let door = Door(session: Stub.session((400, #"{"error":"sign-in was denied on GitHub"}"#)))
        let code = Code(user: "A", page: server, device: "dev", interval: .zero, expires: .distantFuture)
        await #expect { try await door.pass(for: code, at: server) } throws: { ($0 as? Refusal)?.error == "sign-in was denied on GitHub" }
    }

    @Test func aRoomTakesAPostAsTextAndAHoldAsPaused() async throws {
        let post = #"{"seq":3,"from":"captain","text":"go on","at":1767225600000}"#, room = #"{"name":"web","agents":[],"turns":0,"limit":100,"paused":"captain","quiet":true}"#
        let client = Client(server: server, token: "secret", session: Stub.session((200, post), (200, room)))
        #expect(try await client.post("go on", in: "web").seq == 3)
        #expect(try await client.hold("web", true).paused == .owner)
        #expect(Stub.requests.map { "\($0.method) \($0.path)" } == ["POST /d/rooms/web/posts", "PUT /d/rooms/web"])
        #expect(Stub.requests.map(\.text) == [#"{"text":"go on"}"#, #"{"paused":true}"#])
    }

    @Test func aPromptIsAnsweredAtItsWorkerAndOneNoLongerOpenSaysSo() async throws {
        let client = Client(server: server, token: "secret", session: Stub.session((204, ""), (409, #"{"error":"this prompt is no longer open"}"#)))
        try await client.decide("abcde", of: "api-air", allow: true)
        await #expect(throws: Refusal(error: "this prompt is no longer open", status: 409)) { try await client.decide("abcde", of: "api-air", allow: false) }
        #expect(Stub.requests.map { "\($0.method) \($0.path)" } == ["POST /d/workers/api-air/asks/abcde", "POST /d/workers/api-air/asks/abcde"])
        #expect(Stub.requests.map(\.text) == [#"{"allow":true}"#, #"{"allow":false}"#])
    }

    @Test func aDeviceIsEnlistedByItsTokenAndAServerWithoutNotificationsSaysSo() async throws {
        let client = Client(server: server, token: "secret", session: Stub.session((204, ""), (404, #"{"error":"not found"}"#), (204, "")))
        let device = Device(token: "ab12", sandbox: true)
        #expect(try await client.notify(device))
        #expect(try await client.notify(device) == false)
        try await client.forget(device)
        #expect(Stub.requests.map { "\($0.method) \($0.path)" } == ["PUT /d/devices/ab12", "PUT /d/devices/ab12", "DELETE /d/devices/ab12"])
        #expect(Stub.requests.first?.text == #"{"sandbox":true}"#)
    }

    @Test func anOwnerTokenIsCheckedAndLeavingAnEndedPassIsNotAFailure() async throws {
        let door = Door(session: Stub.session((204, ""), (401, #"{"error":"unauthorized"}"#), (401, #"{"error":"unauthorized"}"#)))
        let pass = try await door.pass(at: server, token: "owner")
        #expect(pass == Pass(server: server, token: "owner"))
        await #expect { try await door.pass(at: server, token: "wrong") } throws: { ($0 as? Refusal)?.status == 401 }
        try await door.leave(pass, everywhere: false)
        #expect(Stub.requests.map(\.path) == ["/d/feed", "/d/feed", "/auth/logout"])
    }
}
