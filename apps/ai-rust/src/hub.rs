//! Hugging Face snapshot resolution. The on-disk layout is the standard hub cache
//! (`models--org--name/snapshots/<commit>/...`), so snapshots downloaded by the Python
//! service are reused as they are. Local files win; only missing files are downloaded.
//! Unlike `snapshot_download`, only the files a runtime needs are fetched.

use std::{
    fs,
    path::{Path, PathBuf},
};

use hf_hub::{Repo, RepoType, api::sync::ApiBuilder};

#[derive(Debug, thiserror::Error)]
pub enum HubError {
    #[error("required model file {0} is not available")]
    Missing(String),
    #[error("model hub request failed")]
    Download,
    #[error("snapshot has no immutable commit revision")]
    NoRevision,
}

pub struct Snapshot {
    pub dir: PathBuf,
    /// The 40/64 hex commit id the snapshot directory is named after.
    pub revision: String,
}

impl Snapshot {
    pub fn file(&self, name: &str) -> Option<PathBuf> {
        let path = self.dir.join(name);
        path.is_file().then_some(path)
    }
}

fn repo_dir(cache_dir: &Path, model: &str) -> PathBuf {
    cache_dir.join(format!("models--{}", model.replace('/', "--")))
}

fn is_commit_hash(value: &str) -> bool {
    (40..=64).contains(&value.len()) && value.bytes().all(|b| b.is_ascii_hexdigit())
}

/// The local snapshot directory for `revision` (a commit, a ref name or `main`).
fn local_snapshot(cache_dir: &Path, model: &str, revision: Option<&str>) -> Option<(PathBuf, String)> {
    let repo = repo_dir(cache_dir, model);
    let wanted = revision.unwrap_or("main");
    let commit = if is_commit_hash(wanted) {
        wanted.to_owned()
    } else {
        fs::read_to_string(repo.join("refs").join(wanted)).ok()?.trim().to_owned()
    };
    let dir = repo.join("snapshots").join(&commit);
    dir.is_dir().then_some((dir, commit))
}

fn ensure_file(cache_dir: &Path, model: &str, revision: Option<&str>, name: &str) -> Result<PathBuf, HubError> {
    if let Some((dir, _)) = local_snapshot(cache_dir, model, revision) {
        let path = dir.join(name);
        if path.is_file() {
            return Ok(path);
        }
    }
    let api = ApiBuilder::new()
        .with_cache_dir(cache_dir.to_path_buf())
        .with_progress(false)
        .build()
        .map_err(|_| HubError::Download)?;
    let repo = match revision {
        Some(rev) => Repo::with_revision(model.to_owned(), RepoType::Model, rev.to_owned()),
        None => Repo::new(model.to_owned(), RepoType::Model),
    };
    let path = api.repo(repo).get(name).map_err(|_| HubError::Missing(name.to_owned()))?;
    // A pinned commit means exactly that commit: a file the hub serves from another
    // commit is not part of the pinned snapshot and must not be mixed into it.
    if let Some(pinned) = revision.filter(|r| is_commit_hash(r)) {
        let resolved = snapshot_of(path.clone(), name_depth(name)).ok().map(|s| s.revision);
        if resolved.as_deref() != Some(pinned.to_lowercase().as_str()) {
            return Err(HubError::Missing(name.to_owned()));
        }
    }
    Ok(path)
}

/// Resolves a snapshot containing every file of `required`; `optional` files are
/// fetched when the hub has them. Returns the snapshot of the first required file.
pub fn fetch(
    cache_dir: &Path,
    model: &str,
    revision: Option<&str>,
    required: &[&str],
    optional: &[&str],
) -> Result<Snapshot, HubError> {
    let mut first: Option<PathBuf> = None;
    for name in required {
        let path = ensure_file(cache_dir, model, revision, name)?;
        first.get_or_insert(path);
    }
    for name in optional {
        let _ = ensure_file(cache_dir, model, revision, name);
    }
    snapshot_of(first.ok_or(HubError::Download)?, name_depth(required[0]))
}

fn name_depth(name: &str) -> usize {
    name.matches('/').count()
}

fn snapshot_of(file: PathBuf, depth: usize) -> Result<Snapshot, HubError> {
    let mut dir = file;
    for _ in 0..=depth {
        dir = dir.parent().map(Path::to_path_buf).ok_or(HubError::NoRevision)?;
    }
    let revision = dir
        .file_name()
        .and_then(|n| n.to_str())
        .filter(|n| is_commit_hash(n))
        .map(str::to_lowercase)
        .ok_or(HubError::NoRevision)?;
    Ok(Snapshot { dir, revision })
}

/// Weight files of a snapshot: a single `model.safetensors`, a sharded index, or the
/// legacy `pytorch_model.bin`. Downloads what is missing.
pub struct WeightFiles {
    pub paths: Vec<PathBuf>,
    pub safetensors: bool,
}

pub fn fetch_weights(cache_dir: &Path, model: &str, revision: Option<&str>) -> Result<WeightFiles, HubError> {
    if let Ok(single) = ensure_file(cache_dir, model, revision, "model.safetensors") {
        return Ok(WeightFiles { paths: vec![single], safetensors: true });
    }
    if let Ok(index) = ensure_file(cache_dir, model, revision, "model.safetensors.index.json") {
        let parsed: serde_json::Value = serde_json::from_slice(&fs::read(&index).map_err(|_| HubError::Download)?)
            .map_err(|_| HubError::Download)?;
        let mut names: Vec<String> = parsed["weight_map"]
            .as_object()
            .map(|m| m.values().filter_map(|v| v.as_str().map(str::to_owned)).collect())
            .unwrap_or_default();
        names.sort();
        names.dedup();
        let mut paths = Vec::with_capacity(names.len());
        for name in names {
            paths.push(ensure_file(cache_dir, model, revision, &name)?);
        }
        if !paths.is_empty() {
            return Ok(WeightFiles { paths, safetensors: true });
        }
    }
    let legacy = ensure_file(cache_dir, model, revision, "pytorch_model.bin")?;
    Ok(WeightFiles { paths: vec![legacy], safetensors: false })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn local_snapshot_resolves_commit_and_refs_without_network() {
        let root = std::env::temp_dir().join(format!("hs-hub-test-{}", std::process::id()));
        let commit = "a".repeat(40);
        let snapshot = root.join("models--org--name").join("snapshots").join(&commit);
        fs::create_dir_all(&snapshot).unwrap();
        fs::create_dir_all(root.join("models--org--name").join("refs")).unwrap();
        fs::write(root.join("models--org--name").join("refs").join("main"), &commit).unwrap();
        fs::write(snapshot.join("config.json"), "{}").unwrap();

        let by_commit = fetch(&root, "org/name", Some(&commit), &["config.json"], &[]).unwrap();
        assert_eq!(by_commit.revision, commit);
        let by_ref = fetch(&root, "org/name", None, &["config.json"], &[]).unwrap();
        assert_eq!(by_ref.dir, snapshot);
        assert!(by_ref.file("config.json").is_some());
        let _ = fs::remove_dir_all(root);
    }

    #[test]
    fn commit_hashes_need_hex_of_the_right_length() {
        assert!(is_commit_hash(&"0123456789abcdef".repeat(3)[..40]));
        assert!(!is_commit_hash("main"));
        assert!(!is_commit_hash(&"g".repeat(40)));
    }
}
