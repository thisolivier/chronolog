//! Note exports in the desktop app. WKWebView drops `<a download>` unless the app handles
//! downloads, and does nothing on `window.print()`, so:
//!
//! - Markdown export (a blob download): `handle_download` lets WebKit save it in ~/Downloads (wry
//!   picks the name, `name (1).md` when taken) and shows it in Finder once it lands.
//! - PDF export: the page sends a standalone printable HTML document (images inlined) to the
//!   `open_print_page` command, which writes it to a temporary folder and opens it in the default
//!   browser; the page prints itself there, and the print dialog saves the PDF. Handing over the
//!   document rather than a URL means the browser needs no Chronolog sign-in or device key.

use std::collections::HashMap;
use std::path::{Path, PathBuf};
use std::sync::Mutex;
use tauri::webview::DownloadEvent;

/// The page is a note with its images inlined; refuse anything far beyond that
const MAX_PRINT_PAGE_BYTES: usize = 64 * 1024 * 1024;
const MAX_FILE_STEM_CHARACTERS: usize = 80;
const PRINT_FOLDER_NAME: &str = "chronolog-print";

/// Where each download in progress is going, by URL (macOS reports no path when one finishes)
#[derive(Default)]
pub struct DownloadDestinations(Mutex<HashMap<String, PathBuf>>);

impl DownloadDestinations {
    fn remember(&self, url: String, destination: PathBuf) {
        self.lock().insert(url, destination);
    }

    fn take(&self, url: &str) -> Option<PathBuf> {
        self.lock().remove(url)
    }

    fn lock(&self) -> std::sync::MutexGuard<'_, HashMap<String, PathBuf>> {
        self.0.lock().unwrap_or_else(|poisoned| poisoned.into_inner())
    }
}

/// The window's download hook: allow every download (as a browser does) and show the finished
/// file in Finder
pub fn handle_download(destinations: &DownloadDestinations, event: DownloadEvent<'_>) -> bool {
    match event {
        DownloadEvent::Requested { url, destination } => {
            eprintln!("[chronolog-desktop] downloading to {}", destination.display());
            destinations.remember(url.to_string(), destination.clone());
        }
        DownloadEvent::Finished { url, path, success } => {
            let saved_to = path.or_else(|| destinations.take(url.as_str()));
            match (success, saved_to) {
                (true, Some(saved_to)) => reveal_in_finder(&saved_to),
                (true, None) => eprintln!("[chronolog-desktop] download finished: {url}"),
                (false, _) => eprintln!("[chronolog-desktop] download failed: {url}"),
            }
        }
        _ => {}
    }
    true
}

fn reveal_in_finder(path: &Path) {
    if let Err(error) = std::process::Command::new("/usr/bin/open").arg("-R").arg(path).spawn() {
        eprintln!("[chronolog-desktop] could not show {} in Finder: {error}", path.display());
    }
}

/// A safe file name for the print page: the note title's letters, digits, spaces, dots, dashes
/// and underscores (no path separators), at most 80 characters, ending in `.html`
pub fn print_file_name(requested: &str) -> String {
    let cleaned: String = requested
        .chars()
        .map(|character| {
            if character.is_alphanumeric() || matches!(character, ' ' | '-' | '_' | '.') {
                character
            } else {
                '-'
            }
        })
        .take(MAX_FILE_STEM_CHARACTERS)
        .collect();
    let trimmed = cleaned.trim_matches(|character: char| character == '.' || character == ' ' || character == '-');
    let stem = if trimmed.is_empty() { "note" } else { trimmed };
    format!("{stem}.html")
}

/// Write the print page into `folder` and return its path
pub fn write_print_page(folder: &Path, requested_name: &str, html: &str) -> Result<PathBuf, String> {
    if html.len() > MAX_PRINT_PAGE_BYTES {
        return Err("the page is too large to print".to_string());
    }
    std::fs::create_dir_all(folder).map_err(|error| format!("could not create {}: {error}", folder.display()))?;
    let path = folder.join(print_file_name(requested_name));
    std::fs::write(&path, html).map_err(|error| format!("could not write {}: {error}", path.display()))?;
    Ok(path)
}

/// `open_print_page`: write the page to the temporary folder and open it in the default browser
pub fn open_print_page(requested_name: &str, html: &str) -> Result<(), String> {
    let path = write_print_page(&std::env::temp_dir().join(PRINT_FOLDER_NAME), requested_name, html)?;
    eprintln!("[chronolog-desktop] opening print page {}", path.display());
    std::process::Command::new("/usr/bin/open")
        .arg(&path)
        .spawn()
        .map(|_| ())
        .map_err(|error| format!("could not open {}: {error}", path.display()))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn print_file_names_keep_the_title_and_drop_path_characters() {
        assert_eq!(print_file_name("Weekly review"), "Weekly review.html");
        assert_eq!(print_file_name("../../etc/passwd"), "etc-passwd.html");
        assert_eq!(print_file_name("a/b\\c:d"), "a-b-c-d.html");
        assert_eq!(print_file_name("Café notes"), "Café notes.html");
    }

    #[test]
    fn empty_or_dotted_names_fall_back() {
        assert_eq!(print_file_name(""), "note.html");
        assert_eq!(print_file_name("..."), "note.html");
        assert_eq!(print_file_name("/"), "note.html");
    }

    #[test]
    fn long_names_are_cut() {
        let name = print_file_name(&"x".repeat(500));
        assert_eq!(name.len(), MAX_FILE_STEM_CHARACTERS + ".html".len());
    }

    #[test]
    fn print_page_is_written_in_the_folder() {
        let folder = std::env::temp_dir().join(format!("chronolog-print-test-{}", std::process::id()));
        let path = write_print_page(&folder, "../Note", "<p>hello</p>").expect("written");
        assert_eq!(path, folder.join("Note.html"));
        assert_eq!(std::fs::read_to_string(&path).unwrap(), "<p>hello</p>");
        std::fs::remove_dir_all(&folder).unwrap();
    }

    #[test]
    fn oversized_pages_are_refused() {
        let folder = std::env::temp_dir().join("chronolog-print-never-written");
        assert!(write_print_page(&folder, "big", &"x".repeat(MAX_PRINT_PAGE_BYTES + 1)).is_err());
    }

    #[test]
    fn destinations_are_remembered_until_taken() {
        let destinations = DownloadDestinations::default();
        destinations.remember("blob:https://a/1".into(), PathBuf::from("/tmp/x.md"));
        assert_eq!(destinations.take("blob:https://a/1"), Some(PathBuf::from("/tmp/x.md")));
        assert_eq!(destinations.take("blob:https://a/1"), None);
    }
}
