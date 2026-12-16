import Chat
import SwiftUI

/// An agent's reply, drawn from the Markdown it was written in.
struct Prose: View {
    let text: String

    var body: some View {
        VStack(alignment: .leading, spacing: 10) {
            ForEach(Array(Markdown.blocks(text).enumerated()), id: \.offset) { _, block in
                switch block {
                case .paragraph(let lines): Text(joined(lines))
                case .heading(let spans): Text(styled(spans)).font(.headline)
                case .bullets(let lines): list(lines) { _ in "•" }
                case .numbers(let lines): list(lines) { "\($0 + 1)." }
                case .quote(let lines):
                    Text(joined(lines)).foregroundStyle(.secondary).padding(.leading, 10)
                        .overlay(alignment: .leading) { Rectangle().fill(.quaternary).frame(width: 3) }
                case .code(let code):
                    ScrollView(.horizontal) { Text(code).font(.callout.monospaced()).padding(10) }
                        .background(.quaternary.opacity(0.5), in: RoundedRectangle(cornerRadius: 8))
                case .table(let rows):
                    ScrollView(.horizontal) {
                        Grid(alignment: .leading, horizontalSpacing: 16, verticalSpacing: 6) {
                            ForEach(Array(rows.enumerated()), id: \.offset) { index, row in
                                GridRow {
                                    ForEach(Array(row.enumerated()), id: \.offset) { _, cell in
                                        Text(styled(cell)).fontWeight(index == 0 ? .semibold : .regular)
                                    }
                                }
                                if index == 0 { Divider() }
                            }
                        }
                    }
                }
            }
        }
        .textSelection(.enabled)
    }

    private func list(_ lines: [[Markdown.Span]], mark: @escaping (Int) -> String) -> some View {
        VStack(alignment: .leading, spacing: 4) {
            ForEach(Array(lines.enumerated()), id: \.offset) { index, spans in
                HStack(alignment: .firstTextBaseline, spacing: 8) {
                    Text(mark(index)).foregroundStyle(.secondary).monospacedDigit()
                    Text(styled(spans))
                }
            }
        }
    }

    private func joined(_ lines: [[Markdown.Span]]) -> AttributedString {
        lines.map(styled).reduce(into: AttributedString()) { text, line in
            if !text.characters.isEmpty { text += AttributedString("\n") }
            text += line
        }
    }

    private func styled(_ spans: [Markdown.Span]) -> AttributedString {
        spans.reduce(into: AttributedString()) { text, span in
            var piece = AttributedString(span.text)
            switch span.kind {
            case .text: break
            case .code: piece.font = .body.monospaced()
            case .bold: piece.font = .body.bold()
            case .italic: piece.font = .body.italic()
            case .link: piece.link = span.link
            }
            text += piece
        }
    }
}
