//! rust-analyzer sends some edits as LSP snippets (`insertTextFormat: 2`) once the
//! client declares `snippetTextEdit`. The host's resource edits carry plain text
//! only, so tab stops are dropped and placeholders keep their default text. The
//! edit still applies in full; only the caret placement it asked for is lost.

/// Plain text for an LSP snippet: `$1`, `${2}` and `$0` vanish, `${1:text}` and
/// `${1|a,b|}` become `text` and `a`, and `\$`, `\}`, `\\` lose their backslash.
pub fn plain(snippet: &str) -> String {
    let mut chars = snippet.chars().peekable();
    let mut out = String::with_capacity(snippet.len());
    body(&mut chars, &mut out, false);
    out
}

type Chars<'a> = std::iter::Peekable<std::str::Chars<'a>>;

fn body(chars: &mut Chars, out: &mut String, nested: bool) {
    while let Some(c) = chars.next() {
        match c {
            '\\' => match chars.peek() {
                Some('$' | '}' | '\\') => out.extend(chars.next()),
                _ => out.push('\\'),
            },
            '}' if nested => return,
            '$' => placeholder(chars, out),
            c => out.push(c),
        }
    }
}

fn placeholder(chars: &mut Chars, out: &mut String) {
    let braced = chars.peek() == Some(&'{');
    if braced {
        chars.next();
    }
    let mut name = String::new();
    while let Some(c) = chars.peek().copied() {
        if c.is_ascii_alphanumeric() || c == '_' {
            name.push(c);
            chars.next();
        } else {
            break;
        }
    }
    if name.is_empty() {
        // A `$` that starts nothing is just a dollar sign.
        out.push('$');
        if braced {
            out.push('{');
        }
        return;
    }
    if !braced {
        return;
    }
    match chars.next() {
        Some(':') => body(chars, out, true),
        Some('|') => {
            // The first choice is the default.
            let mut first = true;
            while let Some(c) = chars.next() {
                match c {
                    '\\' => {
                        if let Some(c) = chars.next().filter(|_| first) {
                            out.push(c);
                        }
                    }
                    ',' => first = false,
                    '|' => break,
                    c if first => out.push(c),
                    _ => {}
                }
            }
            // The closing brace after `|`.
            if chars.peek() == Some(&'}') {
                chars.next();
            }
        }
        // `${1}` or `${1/regex/format/}` (transforms are not used by assists).
        Some('}') | None => {}
        Some(_) => {
            for c in chars.by_ref() {
                if c == '}' {
                    break;
                }
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::plain;

    #[test]
    fn tab_stops_vanish_and_placeholders_keep_their_text() {
        assert_eq!(plain("#[derive($0)]"), "#[derive()]");
        assert_eq!(
            plain("fn ${1:name}($2) { ${0:todo!()} }"),
            "fn name() { todo!() }"
        );
        assert_eq!(plain("a${1|x,y|}b"), "axb");
        assert_eq!(plain("${1:outer ${2:inner}} $1"), "outer inner ");
    }

    #[test]
    fn escapes_and_stray_dollars_are_literal() {
        assert_eq!(plain(r"\$1 \} \\ \n"), r"$1 } \ \n");
        assert_eq!(plain("cost: $ 5"), "cost: $ 5");
        assert_eq!(plain("${1:a\\}b}"), "a}b");
        assert_eq!(plain("日本${1:語}"), "日本語");
    }
}
