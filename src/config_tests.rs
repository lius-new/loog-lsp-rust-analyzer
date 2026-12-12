#[test]
fn selected_package_has_its_startup_configuration() {
    let config = crate::CONFIG;
    assert_eq!(ID, "loog.lsp.rust-analyzer");
    assert_eq!(config.languages, &["rust"]);
    assert_eq!(config.program, "${extension}/rust-analyzer");
    assert_eq!(config.markers, &["Cargo.toml", "rust-project.json"]);
    assert!(config.outermost && config.file_fallback);
}

#[test]
fn rust_uses_outermost_project_and_file_fallback_while_ts_uses_nearest_marker() {
    let (mut c, _) = setup();
    let reference = DocumentRef {
        document: 7,
        lifecycle: 1,
        path: "C:/project/nested/src/lib.rs".into(),
        language: "rust".into(),
        variant: None,
        version: 0,
    };
    state(|s| {
        s.files.insert((1, "Cargo.toml".into()));
        s.files.insert((1, "nested/Cargo.toml".into()));
    });
    c.config = Configuration {
        languages: &["rust"],
        program: "${extension}/rust-analyzer",
        args: &[],
        markers: &["Cargo.toml", "rust-project.json"],
        outermost: true,
        file_fallback: true,
    };
    assert_eq!(c.root(&reference).unwrap().1, "");
    state(|s| s.files.clear());
    assert_eq!(c.root(&reference).unwrap().1, "nested/src");
    c.config = Configuration {
        languages: &["javascript", "typescript"],
        program: "${runtime.node}/node",
        args: &[],
        markers: &["tsconfig.json", "jsconfig.json", "package.json"],
        outermost: false,
        file_fallback: false,
    };
    state(|s| {
        s.files.insert((1, "package.json".into()));
        s.files.insert((1, "nested/tsconfig.json".into()));
    });
    assert_eq!(c.root(&reference).unwrap().1, "nested");
}

#[test]
fn jsx_and_tsx_are_synchronized_with_react_protocol_ids_and_matching_selectors() {
    let (mut c, p) = setup();
    c.config = Configuration {
        languages: &["javascript", "typescript"],
        program: "${runtime.node}/node",
        args: &[],
        markers: &["package.json"],
        outermost: false,
        file_fallback: false,
    };
    for (id, language, variant, protocol) in [
        (8, "typescript", "tsx", "typescriptreact"),
        (9, "javascript", "jsx", "javascriptreact"),
    ] {
        let reference = DocumentRef {
            document: id,
            lifecycle: 1,
            path: format!("C:/project/view.{variant}"),
            language: language.into(),
            variant: Some(variant.into()),
            version: 0,
        };
        state(|s| {
            s.documents
                .insert(id, (reference.clone(), "const view = <div/>;\n".into()));
        });
        c.message(Inbound::DocumentOpened(reference.clone()))
            .unwrap();
        assert_eq!(
            sent("textDocument/didOpen")["params"]["textDocument"]["languageId"],
            protocol
        );
        assert!(selector(&json!([{"language":protocol}]), &reference));
        assert!(!selector(&json!([{"language":"go"}]), &reference));
        assert_eq!(c.documents[&id].process, p);
    }
}

#[test]
fn a_file_outside_every_folder_is_served_by_the_server_that_named_it() {
    let (mut c, _) = setup();
    let reference = |path: &str| DocumentRef {
        document: 9,
        lifecycle: 1,
        path: path.into(),
        language: "rust".into(),
        variant: None,
        version: 0,
    };
    let outside = "C:/registry/serde/src/lib.rs";
    let other = "C:/registry/serde/src/de.rs";
    assert!(
        c.root(&reference(outside)).is_err(),
        "nothing names the file yet"
    );
    let process = c.session(&reference("C:/project/src/lib.rs")).unwrap();
    {
        let session = &c.sessions[&process];
        c.remember_outside(
            session,
            [outside.to_owned(), "C:/project/src/inside.rs".to_owned()].into_iter(),
        );
    }
    let (root, cwd, _) = c.root(&reference(outside)).unwrap();
    assert_eq!(root.id, c.sessions[&process].root.id);
    assert_eq!(cwd, c.sessions[&process].cwd);
    assert!(c.root(&reference(other)).is_err(), "only named files");
    assert_eq!(
        c.outside.borrow().len(),
        1,
        "a file inside a folder is not remembered"
    );
    // The same server answers for it: no second process starts.
    assert_eq!(c.session(&reference(outside)).unwrap(), process);
    // The folder closing ends the answer.
    state(|s| s.roots.clear());
    assert!(c.root(&reference(outside)).is_err());
}

