//! Concurrency building blocks shared by the model runtimes.

use std::sync::Mutex;

use futures_util::{
    FutureExt,
    future::{BoxFuture, Shared},
};
use tokio::time::{Instant, timeout_at};
use tokio_util::task::TaskTracker;

type SharedInit<E> = Shared<BoxFuture<'static, Result<(), E>>>;

/// One owned initialisation shared by every waiter. The work runs on a tracked task, so
/// a waiter that times out or disconnects never cancels a load other callers need; a
/// finished (failed) initialisation is cleared so a later caller may retry.
pub struct OwnedInit<E: Clone + Send + Sync + 'static> {
    slot: Mutex<Option<SharedInit<E>>>,
}

impl<E: Clone + Send + Sync + 'static> Default for OwnedInit<E> {
    fn default() -> Self {
        Self { slot: Mutex::new(None) }
    }
}

impl<E: Clone + Send + Sync + 'static> OwnedInit<E> {
    /// Joins the running initialisation or starts `make()`'s future on `tracker`.
    /// `on_start` runs only when this call starts it (state transitions).
    /// `panicked` is reported if the owned task panicked.
    pub async fn wait<F>(
        &self,
        tracker: &TaskTracker,
        deadline: Option<Instant>,
        on_start: impl FnOnce(),
        make: impl FnOnce() -> F,
        panicked: E,
        timed_out: E,
    ) -> Result<(), E>
    where
        F: Future<Output = Result<(), E>> + Send + 'static,
    {
        let shared = {
            let mut slot = self.slot.lock().expect("poisoned");
            match slot.as_ref() {
                Some(existing) => existing.clone(),
                None => {
                    on_start();
                    let handle = tracker.spawn(make());
                    let shared = async move { handle.await.unwrap_or(Err(panicked)) }.boxed().shared();
                    *slot = Some(shared.clone());
                    shared
                }
            }
        };
        match deadline {
            Some(deadline) => timeout_at(deadline, shared).await.map_err(|_| timed_out)?,
            None => shared.await,
        }
    }

    /// Called by the owned task when it ends so the next caller may start over.
    pub fn clear(&self) {
        *self.slot.lock().expect("poisoned") = None;
    }
}

/// Sets a shared flag when dropped while armed: a request that is abandoned (client
/// gone, handler future dropped) asks the blocking work it started to stop.
pub struct CancelOnDrop {
    flag: std::sync::Arc<std::sync::atomic::AtomicBool>,
    armed: bool,
}

impl CancelOnDrop {
    pub fn new(flag: std::sync::Arc<std::sync::atomic::AtomicBool>) -> Self {
        Self { flag, armed: true }
    }

    pub fn disarm(&mut self) {
        self.armed = false;
    }
}

impl Drop for CancelOnDrop {
    fn drop(&mut self) {
        if self.armed {
            self.flag.store(true, std::sync::atomic::Ordering::SeqCst);
        }
    }
}

#[cfg(test)]
mod tests {
    use std::sync::{
        Arc,
        atomic::{AtomicBool, AtomicUsize, Ordering},
    };

    use super::*;

    #[tokio::test]
    async fn concurrent_waiters_share_one_initialisation_and_failures_can_retry() {
        let init: Arc<OwnedInit<&'static str>> = Arc::new(OwnedInit::default());
        let tracker = TaskTracker::new();
        let starts = Arc::new(AtomicUsize::new(0));

        let run = |fail: bool| {
            let init = init.clone();
            let tracker = tracker.clone();
            let starts = starts.clone();
            async move {
                let init2 = init.clone();
                init.wait(
                    &tracker,
                    None,
                    || {},
                    move || {
                        starts.fetch_add(1, Ordering::SeqCst);
                        async move {
                            tokio::time::sleep(std::time::Duration::from_millis(30)).await;
                            init2.clear();
                            if fail { Err("boom") } else { Ok(()) }
                        }
                    },
                    "panic",
                    "timeout",
                )
                .await
            }
        };
        let (a, b) = tokio::join!(run(true), run(true));
        assert_eq!((a, b), (Err("boom"), Err("boom")));
        assert_eq!(starts.load(Ordering::SeqCst), 1, "both waiters joined one load");
        assert_eq!(run(false).await, Ok(()));
        assert_eq!(starts.load(Ordering::SeqCst), 2, "a failed load is retried by the next caller");
    }

    #[tokio::test]
    async fn a_waiter_deadline_does_not_cancel_the_owned_work() {
        let init: OwnedInit<&'static str> = OwnedInit::default();
        let tracker = TaskTracker::new();
        let finished = Arc::new(AtomicBool::new(false));
        let flag = finished.clone();
        let result = init
            .wait(
                &tracker,
                Some(Instant::now() + std::time::Duration::from_millis(10)),
                || {},
                move || async move {
                    tokio::time::sleep(std::time::Duration::from_millis(60)).await;
                    flag.store(true, Ordering::SeqCst);
                    Ok(())
                },
                "panic",
                "timeout",
            )
            .await;
        assert_eq!(result, Err("timeout"));
        tracker.close();
        tracker.wait().await;
        assert!(finished.load(Ordering::SeqCst), "the load ran to completion");
    }

    #[test]
    fn cancel_on_drop_only_fires_while_armed() {
        let flag = Arc::new(AtomicBool::new(false));
        let mut guard = CancelOnDrop::new(flag.clone());
        guard.disarm();
        drop(guard);
        assert!(!flag.load(Ordering::SeqCst));
        drop(CancelOnDrop::new(flag.clone()));
        assert!(flag.load(Ordering::SeqCst));
    }
}
