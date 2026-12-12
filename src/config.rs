//! Configuration is compiled into each package; no shared runtime or sessions.
#[derive(Clone, Copy)]
pub(crate) struct Configuration {
    pub languages: &'static [&'static str],
    pub program: &'static str,
    pub args: &'static [&'static str],
    pub markers: &'static [&'static str],
    pub outermost: bool,
    pub file_fallback: bool,
}
impl Default for Configuration {
    fn default() -> Self {
        crate::CONFIG
    }
}

/// A language id this server expects where it differs from Loog's own language name.
/// The extension lists them in its client configuration (`languageIds`); an extension
/// whose server takes Loog's names lists none.
#[derive(Clone, Copy)]
pub(crate) struct LanguageId {
    pub language: &'static str,
    /// Only documents of this variant, when set.
    pub variant: Option<&'static str>,
    /// Only files whose name ends with this, such as `.jsonc`, when set.
    pub suffix: Option<&'static str>,
    pub id: &'static str,
}

/// The id the server is told for a document: the first of this extension's `languageIds`
/// that fits, else Loog's language name. `has_suffix` says whether the document's file
/// name ends with a suffix.
pub(crate) fn language_id_in<'a>(
    ids: &[LanguageId],
    language: &'a str,
    variant: Option<&str>,
    has_suffix: impl Fn(&str) -> bool,
) -> &'a str {
    ids.iter()
        .find(|entry| {
            entry.language == language
                && entry.variant.is_none_or(|wanted| Some(wanted) == variant)
                && entry.suffix.is_none_or(&has_suffix)
        })
        .map_or(language, |entry| entry.id)
}

/// Whether the file at `path` has the extension `suffix` names, such as `.special`,
/// without regard to case.
fn path_has_suffix(path: &str, suffix: &str) -> bool {
    std::path::Path::new(path)
        .extension()
        .and_then(|ext| ext.to_str())
        .is_some_and(|ext| ext.eq_ignore_ascii_case(suffix.trim_start_matches('.')))
}

pub(crate) fn language_id<'a>(language: &'a str, variant: Option<&str>, path: &str) -> &'a str {
    language_id_in(crate::LANGUAGE_IDS, language, variant, |suffix| {
        path_has_suffix(path, suffix)
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn an_extension_names_the_ids_its_server_expects_and_the_rest_keep_loogs_names() {
        let ids = [
            LanguageId { language: "sample", variant: Some("marked"), suffix: None, id: "sample-marked" },
            LanguageId { language: "sample", variant: None, suffix: Some(".special"), id: "special" },
        ];
        let name = |variant, suffix_matches: bool| language_id_in(&ids, "sample", variant, |_| suffix_matches);
        assert_eq!(name(Some("marked"), false), "sample-marked");
        assert_eq!(name(Some("plain"), true), "special");
        assert_eq!(name(None, false), "sample");
        assert_eq!(language_id_in(&ids, "other", Some("marked"), |_| true), "other");
        assert_eq!(language_id_in(&[], "sample", None, |_| true), "sample");
    }

    #[test]
    fn a_suffix_is_read_from_the_file_name_without_regard_to_case() {
        let ids = [LanguageId { language: "sample", variant: None, suffix: Some(".special"), id: "special" }];
        let has = |path: &str| {
            language_id_in(&ids, "sample", None, |suffix| path_has_suffix(path, suffix))
        };
        assert_eq!(has("C:/中文/FILE.SPECIAL"), "special");
        assert_eq!(has("C:/project/file.sample"), "sample");
    }
}

/// A configuration for the tests of the client itself, which run against a made-up
/// server and language rather than the ones of any extension.
#[cfg(test)]
pub(crate) const TEST: Configuration = Configuration {
    languages: &["sample"],
    program: "${extension}/server",
    args: &[],
    markers: &["sample.work", "sample.mod"],
    outermost: false,
    file_fallback: false,
};
