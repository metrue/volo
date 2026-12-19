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

    /// The label takes the background's colour: in dark mode the ink accent is near-white, under the style's white.
    @ViewBuilder func prominent() -> some View {
        let label = foregroundStyle(.background)
        if #available(iOS 26, macOS 26, *) {
            label.buttonStyle(.glassProminent)
        } else {
            label.buttonStyle(.borderedProminent)
        }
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
