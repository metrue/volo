import Screens
import SwiftUI

@main
struct VoloApp: App {
    #if os(macOS)
    @NSApplicationDelegateAdaptor private var notices: Notices
    #else
    @UIApplicationDelegateAdaptor private var notices: Notices
    #endif

    var body: some Scene {
        WindowGroup {
            @Bindable var notices = notices
            Root(home: notices.home, place: $notices.place)
                .onChange(of: notices.home.spoke) { Task { await notices.ask() } }
        }
    }
}
