#[test]
fn selected_package_has_its_startup_configuration() {
    let config = crate::CONFIG;
    assert_eq!(ID, "loog.lsp.rust-analyzer");
    assert_eq!(config.languages, &["rust"]);
    assert_eq!(config.program, "${extension}/rust-analyzer");
    assert_eq!(config.markers, &["Cargo.toml", "rust-project.json"]);
    assert!(config.outermost && config.file_fallback);
}

