import Foundation

/// The Markdown agents answer in, as blocks of lines of spans: what the chat draws (`markdown` in
/// `server/src/pages/logic.ts`), with its test cases. Anything else stays text, HTML included.
public enum Markdown {
    public struct Span: Hashable, Sendable {
        public enum Kind: Hashable, Sendable { case text, code, bold, italic, link }
        public var kind: Kind
        public var text: String
        public var link: URL?

        public init(_ kind: Kind = .text, _ text: String, link: URL? = nil) {
            self.kind = kind
            self.text = text
            self.link = link
        }
    }

    public enum Block: Hashable, Sendable {
        case paragraph([[Span]]), heading([Span]), bullets([[Span]]), numbers([[Span]]), quote([[Span]])
        case code(String)
        case table([[[Span]]])
    }

    public static func blocks(_ source: String) -> [Block] {
        var runs: [Run] = []
        func add(_ kind: Run.Kind, _ line: Substring) {
            if kind != .heading, runs.last?.kind == kind { runs[runs.count - 1].lines.append(spans(line)) } else { runs.append(Run(kind: kind, lines: [spans(line)])) }
        }
        let lines = source.split(separator: "\n", omittingEmptySubsequences: false)
        func fence(_ i: Int) -> Bool { lines[i].prefixMatch(of: /\s*```/) != nil }
        var i = 0
        while i < lines.count {
            let line = lines[i], next = i + 1 < lines.count ? lines[i + 1] : ""
            if fence(i) {
                var code: [Substring] = []
                i += 1
                while i < lines.count, !fence(i) {
                    code.append(lines[i])
                    i += 1
                }
                runs.append(Run(kind: .code(code.joined(separator: "\n"))))
            } else if line.contains("|"), next.wholeMatch(of: /\s*\|?\s*:?-+:?\s*(\|\s*:?-+:?\s*)*\|?\s*/) != nil, cells(next).count == cells(line).count {
                let head = cells(line)
                var rows = [head]
                i += 1
                while i + 1 < lines.count, lines[i + 1].contains("|") {
                    i += 1
                    let row = cells(lines[i])
                    rows.append(head.indices.map { $0 < row.count ? row[$0] : "" })
                }
                runs.append(Run(kind: .table(rows.map { $0.map { spans(Substring($0)) } })))
            } else if line.allSatisfy(\.isWhitespace) {
                runs.append(Run(kind: .gap))
            } else if let heading = line.wholeMatch(of: /#{1,6}\s+(.*)/) {
                add(.heading, heading.1)
            } else if let bullet = line.wholeMatch(of: /\s*[-*+]\s+(.*)/) {
                add(.bullets, bullet.1)
            } else if let number = line.wholeMatch(of: /\s*\d+[.)]\s+(.*)/) {
                add(.numbers, number.1)
            } else if let quote = line.wholeMatch(of: />\s?(.*)/) {
                add(.quote, quote.1)
            } else {
                add(.paragraph, line)
            }
            i += 1
        }
        return runs.compactMap(\.block)
    }

    /// The first line of a reply as plain words, for a preview.
    public static func opening(_ source: String) -> String {
        switch blocks(source).first {
        case .paragraph(let lines), .bullets(let lines), .numbers(let lines), .quote(let lines): plain(lines.first ?? [])
        case .heading(let spans): plain(spans)
        case .code(let code): String(code.prefix { !$0.isNewline })
        case .table(let rows): (rows.first ?? []).map(plain).joined(separator: " ")
        case nil: ""
        }
    }

    private static func plain(_ spans: [Span]) -> String { spans.map(\.text).joined() }

    /// Lines of one kind that follow each other; a gap is the empty line that parts two of them.
    private struct Run {
        enum Kind: Equatable { case paragraph, heading, bullets, numbers, quote, gap, code(String), table([[[Span]]]) }
        var kind: Kind
        var lines: [[Span]] = []

        var block: Block? {
            switch kind {
            case .paragraph: .paragraph(lines)
            case .heading: .heading(lines[0])
            case .bullets: .bullets(lines)
            case .numbers: .numbers(lines)
            case .quote: .quote(lines)
            case .code(let text): .code(text)
            case .table(let rows): .table(rows)
            case .gap: nil
            }
        }
    }

    private static func spans(_ line: Substring) -> [Span] {
        let marks = /`([^`]+)`|\*\*(.+?)\*\*|\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)|(https?:\/\/[^\s<>()]*[^\s<>().,;:!?'"])|\*([^*\s](?:[^*]*[^*\s])?)\*/
        var out: [Span] = [], at = line.startIndex
        for match in line.matches(of: marks) {
            if match.range.lowerBound > at { out.append(Span(.text, String(line[at..<match.range.lowerBound]))) }
            if let code = match.1 {
                out.append(Span(.code, String(code)))
            } else if let bold = match.2 {
                out.append(Span(.bold, String(bold)))
            } else if let text = match.3, let link = match.4 {
                out.append(Span(.link, String(text), link: URL(string: String(link))))
            } else if let link = match.5 {
                out.append(Span(.link, String(link), link: URL(string: String(link))))
            } else if let italic = match.6 {
                out.append(Span(.italic, String(italic)))
            }
            at = match.range.upperBound
        }
        if at < line.endIndex { out.append(Span(.text, String(line[at...]))) }
        return out
    }

    /// A table row's cells: split on pipes, but not on an escaped \|.
    private static func cells(_ line: Substring) -> [String] {
        var row = Substring(line.trimmingCharacters(in: .whitespaces))
        if row.hasPrefix("|") { row = row.dropFirst() }
        if row.hasSuffix("|"), !row.hasSuffix("\\|") { row = row.dropLast() }
        var cells = [""], escaped = false
        for character in row {
            if character == "|", !escaped { cells.append("") } else { cells[cells.count - 1].append(character) }
            escaped = character == "\\"
        }
        return cells.map { $0.trimmingCharacters(in: .whitespaces).replacing("\\|", with: "|") }
    }
}
