import Chat
import Foundation
import Testing

// The cases of server/test/logic.test.ts, so a reply reads the same in the app and in the chat.
private typealias Span = Markdown.Span
private func text(_ text: String) -> Span { Span(.text, text) }

@Test func paragraphsHeadingsListsQuotesAndFencedCode() {
    #expect(Markdown.blocks("# Done\n\nFirst line\nsecond\n\n- one\n- two\n1. a\n> said\n```\n<b>x</b>\n\n```") == [
        .heading([text("Done")]),
        .paragraph([[text("First line")], [text("second")]]),
        .bullets([[text("one")], [text("two")]]),
        .numbers([[text("a")]]),
        .quote([[text("said")]]),
        .code("<b>x</b>\n"),
    ])
}

@Test func aTableIsAHeaderRowADelimiterRowAndTheRowsAfterIt() {
    #expect(Markdown.blocks("Results:\n| Test | Status |\n|:-----|-------:|\n| `ls` | **pass** |\nlog | ok\n\nafter") == [
        .paragraph([[text("Results:")]]),
        .table([[[text("Test")], [text("Status")]], [[Span(.code, "ls")], [Span(.bold, "pass")]], [[text("log")], [text("ok")]]]),
        .paragraph([[text("after")]]),
    ])
    #expect(Markdown.blocks("a | b\nnot a delimiter") == [.paragraph([[text("a | b")], [text("not a delimiter")]])])
    #expect(Markdown.blocks("use a | b here\n---") == [.paragraph([[text("use a | b here")], [text("---")]])])
    #expect(Markdown.blocks("| a \\| b | c |\n|---|---|\n| 1 |\n| 1 | 2 | 3 |") == [
        .table([[[text("a | b")], [text("c")]], [[text("1")], []], [[text("1")], [text("2")]]]),
    ])
}

@Test func spansAreCodeBoldItalicsAndWebLinksOnly() {
    let pr = URL(string: "https://github.com/a/b/pull/1"), bare = URL(string: "https://x.test/y")
    #expect(Markdown.blocks("Run `npm test` **now**, see *this* [PR](https://github.com/a/b/pull/1) or https://x.test/y.") == [.paragraph([[
        text("Run "), Span(.code, "npm test"), text(" "), Span(.bold, "now"), text(", see "), Span(.italic, "this"), text(" "),
        Span(.link, "PR", link: pr), text(" or "), Span(.link, "https://x.test/y", link: bare), text("."),
    ]])])
    let plain = "[x](javascript:alert(1)) <img src=x onerror=alert(1)> file_name_here 2 * 3 * 4"
    #expect(Markdown.blocks(plain) == [.paragraph([[text(plain)]])])
}

@Test func aPreviewIsTheFirstLineAsPlainWords() {
    #expect(Markdown.opening("## Results\n\nAll green") == "Results")
    #expect(Markdown.opening("Ran `npm test`, **all** green.\nMore") == "Ran npm test, all green.")
    #expect(Markdown.opening("| Test | Status |\n|---|---|\n| a | b |") == "Test Status")
    #expect(Markdown.opening("") == "")
}
