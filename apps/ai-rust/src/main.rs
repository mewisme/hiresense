use std::process::ExitCode;

use hiresense_ai::{config::AiSettings, http, logging, pdf, services::AiServices};

async fn shutdown_signal() {
    let ctrl_c = async {
        let _ = tokio::signal::ctrl_c().await;
    };
    #[cfg(unix)]
    let terminate = async {
        if let Ok(mut signal) = tokio::signal::unix::signal(tokio::signal::unix::SignalKind::terminate()) {
            signal.recv().await;
        }
    };
    #[cfg(not(unix))]
    let terminate = std::future::pending::<()>();
    tokio::select! {
        () = ctrl_c => {},
        () = terminate => {},
    }
}

async fn serve() -> Result<(), String> {
    let settings = AiSettings::from_environment()?;
    // Invalid production configuration fails here, before any model or worker starts.
    settings.service_auth.validate_for_runtime()?;
    logging::configure(settings.production, &settings.log_level);

    let address = format!("{}:{}", settings.host, settings.port);
    let services = AiServices::build(settings);
    services.start();

    let listener = tokio::net::TcpListener::bind(&address).await.map_err(|e| format!("cannot bind {address}: {e}"))?;
    logging::info("hiresense.ai", &format!("listening on {address}"));
    let served = axum::serve(listener, http::router(services.clone())).with_graceful_shutdown(shutdown_signal()).await;
    // Also runs after a partial start: drain real work, then release models.
    services.aclose().await;
    served.map_err(|e| e.to_string())
}

fn main() -> ExitCode {
    if std::env::args().nth(1).as_deref() == Some("--pdf-worker") {
        return ExitCode::from(pdf::worker::run() as u8);
    }
    let runtime = match tokio::runtime::Builder::new_multi_thread().enable_all().thread_name("hiresense-ai").build() {
        Ok(runtime) => runtime,
        Err(error) => {
            eprintln!("cannot start the async runtime: {error}");
            return ExitCode::FAILURE;
        }
    };
    match runtime.block_on(serve()) {
        Ok(()) => ExitCode::SUCCESS,
        Err(message) => {
            eprintln!("hiresense-ai: {message}");
            ExitCode::FAILURE
        }
    }
}
