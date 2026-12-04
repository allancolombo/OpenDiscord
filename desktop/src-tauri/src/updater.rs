//! Atualização automática: o app pergunta ao próprio servidor do Concord se há versão nova
//! (GET /api/desktop/update/<alvo>/<arquitetura>/<versão atual>). Havendo, baixa o instalador
//! assinado, instala em silêncio e reabre. Nunca no meio de uma chamada: espera ela acabar.
//! O instalador só é aceito se a assinatura bater com a chave pública do tauri.conf.json.

use std::{sync::Mutex, time::Duration};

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
    // Já baixada antes (o laço roda de novo a cada 4 h): não baixa outra vez.
    if PENDING.lock().map(|p| p.as_ref().is_some_and(|(u, _)| u.version == version)).unwrap_or(false) {
        return Ok(());
    }
    log(&format!("versão nova {version} (atual {}), baixando", update.current_version));
    let bytes = update.download(|_, _| {}, || {}).await.map_err(|e| e.to_string())?;
    log(&format!("baixado ({} bytes); pronto para instalar", bytes.len()));
    *PENDING.lock().unwrap_or_else(|e| e.into_inner()) = Some((update, bytes));
    // A página mostra o botão "Atualizar" na barra de cima.
    announce(app, Some(&version));
    // Sozinho, só fora de chamada (a pessoa pode instalar antes pelo botão).
    while crate::overlay::in_call() {
        tokio_sleep(Duration::from_secs(15)).await;
    }
    install(app)
}

/// Atualização baixada esperando para instalar (e os bytes do instalador).
static PENDING: Mutex<Option<(tauri_plugin_updater::Update, Vec<u8>)>> = Mutex::new(None);

fn install(app: &AppHandle) -> Result<(), String> {
    let Some((update, bytes)) = PENDING.lock().unwrap_or_else(|e| e.into_inner()).take() else { return Ok(()) };
    log(&format!("instalando {}", update.version));
    notify(app, &format!("Atualizando o Concord para a versão {}…", update.version));
    std::thread::sleep(Duration::from_millis(1200));
    update.install(bytes).map_err(|e| e.to_string())?;
    app.restart();
}

fn announce(app: &AppHandle, version: Option<&str>) {
    if let Some(main) = app.get_webview_window(crate::MAIN) {
        let json = serde_json::to_string(&version).unwrap_or_default();
        let _ = main.eval(format!("window.__concordUpdate&&window.__concordUpdate({json})"));
    }
}

/// Versão do executável instalado e a atualização já baixada (se houver).
#[derive(serde::Serialize)]
pub struct AppInfo {
    version: String,
    update: Option<String>,
}

#[tauri::command]
pub fn app_info(app: AppHandle) -> AppInfo {
    let update = PENDING.lock().ok().and_then(|p| p.as_ref().map(|(u, _)| u.version.clone()));
    AppInfo { version: app.package_info().version.to_string(), update }
}

/// Botão "Atualizar" da barra de cima: instala agora (mesmo em chamada) e reabre.
#[tauri::command]
pub fn install_update(app: AppHandle) -> Result<(), String> {
    std::thread::spawn(move || {
        if let Err(e) = install(&app) {
            log(&format!("erro ao instalar: {e}"));
            notify(&app, &format!("Não foi possível atualizar: {e}"));
        }
    });
    Ok(())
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
