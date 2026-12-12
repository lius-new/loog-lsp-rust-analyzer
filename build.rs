use std::{
    env, fs,
    path::{Path, PathBuf},
};

fn json(path: &Path) -> serde_json::Value {
    println!("cargo:rerun-if-changed={}", path.display());
    serde_json::from_slice(&fs::read(path).expect("read pinned tool metadata"))
        .expect("parse pinned tool metadata")
}

// The Linux builds of the pinned server, which a remote Linux workspace installs.
fn environment_tools(root: &Path, id: &str) -> String {
    let pins = json(&root.join("pins.json"));
    let mut platforms = serde_json::Map::new();
    for (name, artifact) in pins["platforms"].as_object().expect("target platforms") {
        if name.starts_with("linux-") {
            platforms.insert(name.clone(), artifact.clone());
        }
    }
    let spec = serde_json::json!({
        "schema": 1,
        "id": id,
        "kind": "native",
        "platforms": platforms,
        "licenses": pins["licenses"],
    });
    format!("Some({:?})", spec.to_string())
}

fn main() {
    println!("cargo:rustc-check-cfg=cfg(feature, values(\"environment\"))");
    println!("cargo:rerun-if-env-changed=LOOG_SOURCE");
    let source = PathBuf::from(
        env::var_os("LOOG_SOURCE").expect("set LOOG_SOURCE to the matching Loog checkout"),
    );
    let wit = source.join("wit/loog-extension");
    println!("cargo:rerun-if-changed={}", wit.display());
    let crate_dir = PathBuf::from(env::var_os("CARGO_MANIFEST_DIR").unwrap());
    let manifest = crate_dir.join("manifest.json");
    let configuration = crate_dir.join("client.json");
    println!("cargo:rerun-if-changed={}", manifest.display());
    println!("cargo:rerun-if-changed={}", configuration.display());
    let package: serde_json::Value =
        serde_json::from_slice(&fs::read(manifest).expect("read plugin manifest"))
            .expect("parse plugin manifest");
    let config: serde_json::Value =
        serde_json::from_slice(&fs::read(configuration).expect("read client configuration"))
            .expect("parse client configuration");
    let name = package["name"].as_str().expect("plugin name");
    let id = package["id"].as_str().expect("plugin id");
    let list = |key: &str| {
        config[key]
            .as_array()
            .expect("string array")
            .iter()
            .map(|v| format!("{:?}", v.as_str().expect("configuration string")))
            .collect::<Vec<_>>()
            .join(",")
    };
    let mut generated = format!(
        "wit_bindgen::generate!({{path: {:?}, world: {:?}, generate_all}});\npub const NAME: &str = {:?};\npub const ID: &str = {:?};\npub(crate) const CONFIG: config::Configuration = config::Configuration {{languages: &[{}], program: {:?}, args: &[{}], markers: &[{}], outermost: {}, file_fallback: {}}};\n",
        wit.to_str().expect("UTF-8 WIT path"),
        // COMPAT(local-language-world): Existing clients import extension-ui.
        // Opted-in packages additionally use the resource interface; keep the
        // old ABI until those clients migrate. No removal version is scheduled.
        if env::var_os("CARGO_FEATURE_ENVIRONMENT").is_some() {
            "extension-workspace"
        } else {
            "extension-ui"
        },
        name,
        id,
        list("languages"),
        config["program"].as_str().expect("program"),
        list("args"),
        list("markers"),
        config["outermost"].as_bool().expect("outermost"),
        config["fileFallback"].as_bool().expect("fileFallback"),
    );
    // Language ids this server expects where they differ from Loog's language names.
    let option = |entry: &serde_json::Value, key: &str| match entry[key].as_str() {
        Some(text) => format!("Some({text:?})"),
        None => "None".to_owned(),
    };
    let ids = config["languageIds"]
        .as_array()
        .map(|entries| {
            entries
                .iter()
                .map(|entry| {
                    format!(
                        "config::LanguageId {{language: {:?}, variant: {}, suffix: {}, id: {:?}}}",
                        entry["language"].as_str().expect("languageIds language"),
                        option(entry, "variant"),
                        option(entry, "suffix"),
                        entry["id"].as_str().expect("languageIds id"),
                    )
                })
                .collect::<Vec<_>>()
                .join(",")
        })
        .unwrap_or_default();
    generated.push_str(&format!(
        "pub(crate) const LANGUAGE_IDS: &[config::LanguageId] = &[{ids}];\n"
    ));
    generated.push_str(&format!(
        "pub const ENVIRONMENT_TOOLS: Option<&str> = {};\n",
        environment_tools(&crate_dir, id)
    ));
    fs::write(
        PathBuf::from(env::var_os("OUT_DIR").unwrap()).join("bindings.rs"),
        generated,
    )
    .unwrap();
}
