fn main() {
    assert!(
        !std::path::Path::new("../dist-desktop/fixtures-only.txt").exists(),
        "Cannot package browser fixtures"
    );
    tauri_build::build()
}
