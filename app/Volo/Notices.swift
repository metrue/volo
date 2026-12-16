import Chat
import Server
import Screens
import SwiftUI
import UserNotifications

#if os(macOS)
typealias Application = NSApplication
typealias ApplicationDelegate = NSApplicationDelegate
#else
typealias Application = UIApplication
typealias ApplicationDelegate = UIApplicationDelegate
#endif

/// The app's state, and its side of Apple's notifications: it asks, hands this device to the servers, and opens the
/// conversation a notification names.
@MainActor @Observable
final class Notices: NSObject, ApplicationDelegate, UNUserNotificationCenterDelegate {
    // The servers kept from before open ahead of the first screen, which asks for one only when there is none.
    let home = {
        let home = Home(gate: Door(), vault: Keychain())
        try? home.load()
        return home
    }()
    var place: Place?

    #if os(macOS)
    func applicationDidFinishLaunching(_ notification: Notification) { start() }

    func application(_ application: NSApplication, didRegisterForRemoteNotificationsWithDeviceToken token: Data) { named(token) }
    #else
    func application(_ application: UIApplication, didFinishLaunchingWithOptions options: [UIApplication.LaunchOptionsKey: Any]? = nil) -> Bool {
        start()
        return true
    }

    func application(_ application: UIApplication, didRegisterForRemoteNotificationsWithDeviceToken token: Data) { named(token) }
    #endif

    /// Asks once; iOS remembers the answer and never shows the question again.
    func ask() async {
        if (try? await UNUserNotificationCenter.current().requestAuthorization(options: [.alert, .sound])) == true {
            Application.shared.registerForRemoteNotifications()
        }
    }

    private func start() {
        #if DEBUG
        // -server <address> -token <owner token> [-open <agent id or room:<name>>]
        let asked = UserDefaults.standard
        if let server = asked.string(forKey: "server").flatMap(URL.init(string:)), let token = asked.string(forKey: "token") {
            Task { try? await home.join(server, token: token) }
            place = asked.string(forKey: "open").map { Place(server: server, conversation: $0.hasPrefix("room:") ? .room(String($0.dropFirst(5))) : .agent($0)) }
        }
        #endif
        UNUserNotificationCenter.current().delegate = self
        Task {
            // The token can change between launches, so it is asked for again each time.
            if await allowed() { Application.shared.registerForRemoteNotifications() }
        }
    }

    private nonisolated func allowed() async -> Bool {
        await UNUserNotificationCenter.current().notificationSettings().authorizationStatus == .authorized
    }

    private func named(_ token: Data) {
        #if DEBUG
        let sandbox = true
        #else
        let sandbox = false
        #endif
        let device = Device(token: token.map { String(format: "%02x", $0) }.joined(), sandbox: sandbox)
        Task { await home.reach(device) }
    }

    nonisolated func userNotificationCenter(_ center: UNUserNotificationCenter, didReceive response: UNNotificationResponse) async {
        guard let named = Place(notice: response.notification) else { return }
        await MainActor.run { place = named }
    }

    /// Silent for the conversation on screen, where the reply has just appeared.
    nonisolated func userNotificationCenter(_ center: UNUserNotificationCenter, willPresent notification: UNNotification) async -> UNNotificationPresentationOptions {
        let named = Place(notice: notification)
        return await MainActor.run { named != nil && named == place } ? [] : [.banner, .sound]
    }
}

private extension Place {
    init?(notice: UNNotification) {
        let said = notice.request.content.userInfo
        guard let server = (said["relay"] as? String).flatMap(URL.init(string:)), let agent = said["agent"] as? String else { return nil }
        self.init(server: server, conversation: .agent(agent))
    }
}
