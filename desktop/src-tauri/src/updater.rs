//! Atualização automática: o app pergunta ao próprio servidor do Concord se há versão nova
//! (GET /api/desktop/update/<alvo>/<arquitetura>/<versão atual>). Havendo, baixa o instalador
//! assinado, instala em silêncio e reabre. Nunca no meio de uma chamada: espera ela acabar.
//! O instalador só é aceito se a assinatura bater com a chave pública do tauri.conf.json.

use std::time::Duration;

use tauri::{AppHandle, Manager};
use tauri_plugin_updater::UpdaterExt;

/// De quanto em quanto tempo procura atualização (além de ao abrir).
const EVERY: Duration = Duration::from_secs(4 * 60 * 60);

pub fn start(app: &AppHandle) {
    let app = app.clone();
    tauri::async_runtime::spawn(async move {
        // Deixa o app abrir e a página carregar antes.
        tokio_sleep(Duration::from_secs(8)).await;
        loop {
            if let Err(e) = check(&app).await {
                log(&format!("erro: {e}"));
            }
            tokio_sleep(EVERY).await;
        }
    });
}

async fn tokio_sleep(d: Duration) {
    let _ = tauri::async_runtime::spawn_blocking(move || std::thread::sleep(d)).await;
}

async fn check(app: &AppHandle) -> Result<(), String> {
    let base = crate::server_url();
    // Só servidores https (produção). Apontando para um servidor local em http, não atualiza.
    if base.scheme() != "https" && !cfg!(feature = "teste-atualizacao") {
        return Ok(());
    }
    let endpoint = base
        .join("/api/desktop/update/{{target}}/{{arch}}/{{current_version}}")
        .map_err(|e| e.to_string())?;
    let updater = app
        .updater_builder()
        .endpoints(vec![endpoint])
        .map_err(|e| e.to_string())?
        .build()
        .map_err(|e| e.to_string())?;
    let Some(update) = updater.check().await.map_err(|e| e.to_string())? else {
        return Ok(());
    };
    let version = update.version.clone();
    log(&format!("versão nova {version} (atual {}), baixando", update.current_version));
    let bytes = update.download(|_, _| {}, || {}).await.map_err(|e| e.to_string())?;
    // Não derruba ninguém de uma chamada: instala quando ela acabar.
    while crate::overlay::in_call() {
        tokio_sleep(Duration::from_secs(15)).await;
    }
    log(&format!("baixado ({} bytes), instalando", bytes.len()));
    notify(app, &format!("Atualizando o Concord para a versão {version}…"));
    tokio_sleep(Duration::from_millis(1500)).await;
    update.install(bytes).map_err(|e| e.to_string())?;
    app.restart();
}

fn notify(app: &AppHandle, text: &str) {
    if let Some(main) = app.get_webview_window(crate::MAIN) {
        let json = serde_json::to_string(text).unwrap_or_default();
        let _ = main.eval(format!("window.__concordToast&&window.__concordToast({json})"));
    }
}

/// %LOCALAPPDATA%\Concordtualizacao.log (últimas linhas), para entender quando algo falha.
fn log(line: &str) {
    use std::io::Write;
    let Some(dir) = std::env::var_os("LOCALAPPDATA").map(|d| std::path::PathBuf::from(d).join("Concord")) else { return };
    let file = dir.join("atualizacao.log");
    if std::fs::metadata(&file).map(|m| m.len() > 64 * 1024).unwrap_or(false) {
        let _ = std::fs::remove_file(&file);
    }
    if let Ok(mut f) = std::fs::OpenOptions::new().create(true).append(true).open(file) {
        let secs = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map(|d| d.as_secs()).unwrap_or(0);
        let _ = writeln!(f, "[{secs}] {line}");
    }
}
