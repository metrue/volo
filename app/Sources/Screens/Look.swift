import SwiftUI

extension Color {
    /// volo's seal colour: what waits on the owner.
    static let cinnabar = Color(red: 0.75, green: 0.21, blue: 0.17)
}

extension View {
    @ViewBuilder func glass(in shape: some Shape) -> some View {
        if #available(iOS 26, macOS 26, *) {
            glassEffect(.regular, in: shape)
        } else {
            background(.regularMaterial, in: shape)
        }
    }

    @ViewBuilder func prominent() -> some View {
        if #available(iOS 26, macOS 26, *) {
            buttonStyle(.glassProminent)
        } else {
            buttonStyle(.borderedProminent)
        }
    }

    /// A label on the ink accent, which is near-white in dark mode. Set on the label itself: a prominent style keeps
    /// the button's own label white.
    func onAccent() -> some View {
        foregroundStyle(.background)
    }

    /// Content under the top bar fades out rather than stopping at a line.
    @ViewBuilder func softTop() -> some View {
        if #available(iOS 26, macOS 26, *) {
            scrollEdgeEffectStyle(.soft, for: .top)
        } else {
            self
        }
    }

    @ViewBuilder func bottomBar(@ViewBuilder _ bar: () -> some View) -> some View {
        if #available(iOS 26, macOS 26, *) {
            safeAreaBar(edge: .bottom, spacing: 0, content: bar)
        } else {
            safeAreaInset(edge: .bottom, spacing: 0, content: bar)
        }
    }
}

extension ToolbarContent {
    /// Plain in the bar, without a glass capsule of its own.
    @ToolbarContentBuilder func bare() -> some ToolbarContent {
        if #available(iOS 26, macOS 26, *) {
            sharedBackgroundVisibility(.hidden)
        } else {
            self
        }
    }
}
