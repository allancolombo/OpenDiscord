//! Ícone flutuante nos jogos: o ícone do Concord (quadradinho de cantos arredondados, como o logo
//! no app) aparece por cima do jogo em tela cheia, e só nele. Só mostra: a janela é "transparente"
//! para o mouse (cliques e o botão direito passam direto para o jogo) e nunca rouba o foco. Antes
//! ela pegava os cliques que caíam na área dela (inclusive na parte transparente em volta da lista
//! da chamada): o clique não chegava ao jogo, abria o Concord por cima dele, e o jogo em tela cheia
//! perdia o foco (minimizava), fazendo os cliques seguintes caírem na área de trabalho e abrirem
//! menus de contexto. Liga/desliga e tamanho (24, 36, 48 ou 72 px): Configurações > App desktop, ou
//! a bandeja.
//!
//! "Jogo" = a janela em primeiro plano é de outro programa, cobre o monitor inteiro (tela cheia
//! ou janela sem borda) e não é de um programa conhecido que não é jogo (navegador, player de
//! vídeo, Office, área de trabalho remota…). Jogos em janela (executável numa pasta de jogos: Steam, Epic, Riot…) contam como "jogando",
//! mas não mostram o ícone.
//!
//! A sobreposição tem quatro partes, cada uma numa janela pequena só dela: a chamada (ou o ícone), a
//! música, a live e os avisos. O lugar de cada uma está em overlay_layout.rs; overlay_edit.rs deixa
//! arrumar tudo por cima do jogo.

use std::{
    borrow::Cow,
    path::PathBuf,
    sync::{
        atomic::{AtomicBool, AtomicIsize, AtomicU32, AtomicU64, AtomicU8, Ordering},
        Mutex,
    },
    time::Duration,
};

use serde::{Deserialize, Serialize};
use tauri::{http, menu::CheckMenuItem, webview::PageLoadEvent, AppHandle, LogicalSize, Manager, Runtime, UriSchemeContext, WebviewUrl, WebviewWindowBuilder};
use url::Url;
use windows::{
    core::PWSTR,
    Win32::{
        Foundation::{CloseHandle, HWND, RECT},
        Graphics::Gdi::{GetMonitorInfoW, MonitorFromWindow, MONITORINFO, MONITOR_DEFAULTTONEAREST},
        System::Threading::{
            GetExitCodeProcess, OpenProcess, QueryFullProcessImageNameW, PROCESS_NAME_WIN32,
            PROCESS_QUERY_LIMITED_INFORMATION,
        },
        UI::WindowsAndMessaging::{
            GetClassNameW, GetDesktopWindow, GetForegroundWindow, GetShellWindow, GetWindowLongW, GetWindowRect,
            GetWindowTextW, GetWindowThreadProcessId, IsIconic, IsWindowVisible, IsZoomed, SetWindowLongW, SetWindowPos,
            GWL_EXSTYLE, GWL_STYLE, HWND_TOPMOST, SWP_ASYNCWINDOWPOS, SWP_HIDEWINDOW, SWP_NOACTIVATE, SWP_NOMOVE,
            SWP_NOSIZE, SWP_SHOWWINDOW, WINDOW_EX_STYLE, WS_CAPTION, WS_EX_LAYERED, WS_EX_NOACTIVATE, WS_EX_TOOLWINDOW,
            WS_EX_TRANSPARENT,
        },
    },
};

use crate::overlay_layout::{Layout, Piece, Spot};

pub const LABEL: &str = "overlay";
const MUSIC_LABEL: &str = "overlay-music";
const LIVE_LABEL: &str = "overlay-live";
/// Esquema da página da bolinha (no Windows vira http://concord-overlay.localhost/).
pub const SCHEME: &str = "concord-overlay";
/// Tamanhos do ícone (lado, em pixels lógicos) que dá para escolher nas configurações.
pub const SIZES: [u32; 4] = [24, 36, 48, 72];
const DEFAULT_SIZE: u32 = 48;
/// Folga em volta do ícone para a sombra (a janela tem o ícone + 2 × MARGIN de lado).
const MARGIN: u32 = 4;

/// Lista de quem está na chamada, embaixo do ícone (estilo Discord).
const LIST_WIDTH: u32 = 210;
const ROW: u32 = 32;
/// Mais que isso vira uma linha "+N".
const MAX_ROWS: usize = 8;
/// Cartão da música (200 × 56 + a folga).
const MUSIC_SIZE: (u32, u32) = (208, 64);
/// Cartão da live de alguém (260 × 192 + a folga) e a faixa da minha própria live.
const LIVE_SIZE: (u32, u32) = (268, 200);
const MY_LIVE_SIZE: (u32, u32) = (208, 48);

/// Lembrados em overlay.txt (ex.: "on 48 left").
static ENABLED: AtomicBool = AtomicBool::new(true);
static SIZE: AtomicU32 = AtomicU32::new(DEFAULT_SIZE);
static POSITION: AtomicU8 = AtomicU8::new(Position::Left as u8);
/// Lembrado em overlay.json (nada: ainda não carregou).
static LAYOUT: Mutex<Option<Layout>> = Mutex::new(None);
/// "Reduzir animações" ligado no Concord.
static CALM: AtomicBool = AtomicBool::new(false);

/// Onde o ícone fica no monitor do jogo: cantos, meio de cima/de baixo ou meio das laterais.
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "kebab-case")]
pub enum Position {
    TopLeft,
    Top,
    TopRight,
    /// Meio da borda esquerda (padrão: o canto de cima costuma ter minimapa e radar).
    #[default]
    Left,
    Right,
    BottomLeft,
    Bottom,
    BottomRight,
}

impl Position {
    pub(crate) const ALL: [Position; 8] = [
        Position::TopLeft,
        Position::Top,
        Position::TopRight,
        Position::Left,
        Position::Right,
        Position::BottomLeft,
        Position::Bottom,
        Position::BottomRight,
    ];

    fn name(self) -> &'static str {
        match self {
            Position::TopLeft => "top-left",
            Position::Top => "top",
            Position::TopRight => "top-right",
            Position::Left => "left",
            Position::Right => "right",
            Position::BottomLeft => "bottom-left",
            Position::Bottom => "bottom",
            Position::BottomRight => "bottom-right",
        }
    }

    fn parse(name: &str) -> Option<Position> {
        Position::ALL.into_iter().find(|p| p.name() == name)
    }

    fn load() -> Position {
        Position::ALL.get(usize::from(POSITION.load(Ordering::Relaxed))).copied().unwrap_or_default()
    }

    /// O lugar como fração do espaço livre (0 = esquerda/em cima, 1 = direita/embaixo).
    pub(crate) fn fraction(self) -> (f64, f64) {
        match self {
            Position::TopLeft => (0.0, 0.0),
            Position::Top => (0.5, 0.0),
            Position::TopRight => (1.0, 0.0),
            Position::Left => (0.0, 0.5),
            Position::Right => (1.0, 0.5),
            Position::BottomLeft => (0.0, 1.0),
            Position::Bottom => (0.5, 1.0),
            Position::BottomRight => (1.0, 1.0),
        }
    }

    /// O lugar conhecido mais perto (o que versões antigas do app e da página entendem).
    fn nearest(spot: &Spot) -> Position {
        let far = |p: &Position| {
            let (x, y) = p.fraction();
            (x - spot.x).powi(2) + (y - spot.y).powi(2)
        };
        Position::ALL.into_iter().min_by(|a, b| far(a).total_cmp(&far(b))).unwrap_or_default()
    }
}

/// O que a aba "App desktop" das configurações lê e grava.
#[derive(Clone, Copy, Debug, PartialEq, Serialize, Deserialize)]
pub struct Settings {
    pub enabled: bool,
    pub size: u32,
    pub position: Position,
    /// Lugar de cada parte. Páginas antigas não mandam: vale o `position`.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub layout: Option<Layout>,
}

/// Uma pessoa na chamada, como a página do servidor manda (set_overlay_call).
#[derive(Clone, Debug, Default, PartialEq, Eq, Serialize, Deserialize)]
pub struct CallMember {
    /// Quem (para a linha da pessoa continuar a mesma entre um estado e outro).
    #[serde(default)]
    pub id: Option<String>,
    pub name: String,
    /// URL absoluta da foto (ou nada: mostra as iniciais na cor do perfil).
    #[serde(default)]
    pub avatar: Option<String>,
    #[serde(default)]
    pub color: Option<String>,
    #[serde(default)]
    pub speaking: bool,
    #[serde(default)]
    pub muted: bool,
    #[serde(default)]
    pub deafened: bool,
    /// Transmitindo a tela agora: selo LIVE ao lado do nome.
    #[serde(default)]
    pub live: bool,
    /// Assistindo a live de alguém da chamada: olhinho ao lado do nome.
    #[serde(default)]
    pub watching: bool,
    /// Ouvindo a música do Groove (o fone ao lado do nome).
    #[serde(default)]
    pub listening: bool,
}

/// A música que o usuário está ouvindo na chamada (o Groove, no player do app), como o cartão do
/// Spotify: capa quadrada, nome e artista.
#[derive(Clone, Debug, Default, PartialEq, Eq, Serialize, Deserialize)]
pub struct Music {
    pub title: String,
    #[serde(default)]
    pub artist: Option<String>,
    /// URL https da capa (miniatura do YouTube).
    #[serde(default)]
    pub cover: Option<String>,
    #[serde(default)]
    pub playing: bool,
}

/// A chamada em que o usuário está agora (nenhuma = só o ícone).
#[derive(Clone, Debug, Default, PartialEq, Eq, Serialize, Deserialize)]
pub struct Call {
    #[serde(default)]
    pub channel: String,
    pub members: Vec<CallMember>,
    #[serde(default)]
    pub music: Option<Music>,
    #[serde(default)]
    pub calm: bool,
}

/// A live que aparece na sobreposição: a de alguém da chamada (com a imagem) ou a minha.
#[derive(Clone, Debug, Default, PartialEq, Eq, Serialize, Deserialize)]
pub struct Live {
    /// Quem (os quadros da imagem vêm com o mesmo id).
    pub who: String,
    pub name: String,
    #[serde(default)]
    pub game: Option<String>,
    /// Miniatura pronta (data:).
    #[serde(default)]
    pub avatar: Option<String>,
    #[serde(default)]
    pub color: Option<String>,
    #[serde(default)]
    pub viewers: u32,
    /// Quantas outras lives estão abertas na chamada.
    #[serde(default)]
    pub more: u32,
    /// Sou eu transmitindo: só o tempo no ar e quem assiste.
    #[serde(default)]
    pub mine: bool,
    /// Quando a minha live começou (ms desde 1970).
    #[serde(default)]
    pub since: Option<u64>,
    #[serde(default)]
    pub calm: bool,
}

static LIVE: Mutex<Option<Live>> = Mutex::new(None);

static CALL: Mutex<Option<Call>> = Mutex::new(None);

/// Em chamada agora (a página avisa ao entrar/sair; usado para não atualizar no meio).
pub fn in_call() -> bool {
    CALL.lock().map(|c| c.as_ref().is_some_and(|c| !c.members.is_empty())).unwrap_or(false)
}

/// Jogo aberto agora (o último que ficou em tela cheia, enquanto o processo dele existir).
#[derive(Clone, Debug, PartialEq, Eq, Serialize)]
pub struct Game {
    pub exe: String,
    pub title: String,
    /// Ícone do executável (data:image/png;base64,...), quando deu para ler.
    pub icon: Option<String>,
    /// Cor predominante do ícone (#rrggbb).
    pub color: Option<String>,
    #[serde(skip)]
    pid: u32,
}

static GAME: Mutex<Option<Game>> = Mutex::new(None);

/// Processo do jogo aberto agora (para medir o FPS, perf.rs).
pub(crate) fn current_game_pid() -> Option<u32> {
    GAME.lock().unwrap_or_else(|e| e.into_inner()).as_ref().map(|g| g.pid)
}

/// A página pergunta ao carregar (depois o app avisa a cada troca em `window.__concordGame`).
#[tauri::command]
pub fn current_game() -> Option<Game> {
    GAME.lock().unwrap_or_else(|e| e.into_inner()).clone()
}

/// Há quanto tempo (ms) ninguém mexe no teclado ou no mouse, em qualquer programa. A página usa
/// para parar o contador do jogo quando a pessoa está ausente.
#[tauri::command]
pub fn idle_ms() -> u64 {
    use windows::Win32::System::SystemInformation::GetTickCount;
    use windows::Win32::UI::Input::KeyboardAndMouse::{GetLastInputInfo, LASTINPUTINFO};
    let system = unsafe {
        let mut info = LASTINPUTINFO { cbSize: size_of::<LASTINPUTINFO>() as u32, dwTime: 0 };
        if GetLastInputInfo(&mut info).as_bool() {
            GetTickCount().wrapping_sub(info.dwTime) as u64
        } else {
            u64::MAX
        }
    };
    let hook = match crate::hotkeys::LAST_INPUT.load(Ordering::Relaxed) {
        0 => u64::MAX,
        t => now_ms().saturating_sub(t),
    };
    // Vale o mais recente dos dois.
    let idle = system.min(hook);
    if idle == u64::MAX { 0 } else { idle }
}

fn now_ms() -> u64 {
    std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map(|d| d.as_millis() as u64).unwrap_or(0)
}

/// Ausente agora? Conferido aqui no laço da detecção de jogo (nunca é desacelerado, ao
/// contrário dos timers da página com a janela escondida) e avisado em `window.__concordIdle`.
static AWAY: std::sync::atomic::AtomicBool = std::sync::atomic::AtomicBool::new(false);

fn afk_limit_ms() -> u64 {
    // Servidor local (desenvolvimento): 1 min. Produção (https): 5 min.
    if crate::server_url().scheme() == "https" { 5 * 60_000 } else { 60_000 }
}

fn check_idle() {
    let playing = GAME.lock().map(|g| g.is_some()).unwrap_or(false);
    let idle = idle_ms();
    let away = playing && idle >= afk_limit_ms();
    if AWAY.swap(away, Ordering::SeqCst) == away {
        return;
    }
    if let Some(notify) = IDLE_NOTIFY.get() {
        notify(away, now_ms().saturating_sub(idle));
    }
}

type IdleNotify = Box<dyn Fn(bool, u64) + Send + Sync>;
static IDLE_NOTIFY: std::sync::OnceLock<IdleNotify> = std::sync::OnceLock::new();

/// A página pergunta ao carregar se a pessoa já está ausente.
#[tauri::command]
pub fn idle_state() -> Option<u64> {
    AWAY.load(Ordering::SeqCst).then(|| now_ms().saturating_sub(idle_ms()))
}

type GameNotify = Box<dyn Fn(Option<&Game>) + Send + Sync>;
static GAME_NOTIFY: std::sync::OnceLock<GameNotify> = std::sync::OnceLock::new();

fn set_game(game: Option<Game>) {
    let mut cur = GAME.lock().unwrap_or_else(|e| e.into_inner());
    if *cur == game {
        return;
    }
    *cur = game.clone();
    drop(cur);
    if let Some(notify) = GAME_NOTIFY.get() {
        notify(game.as_ref());
    }
}

fn process_alive(pid: u32) -> bool {
    unsafe {
        let Ok(process) = OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, false, pid) else { return false };
        let mut code = 0u32;
        let ok = GetExitCodeProcess(process, &mut code).is_ok();
        let _ = CloseHandle(process);
        // 259 = STILL_ACTIVE
        ok && code == 259
    }
}

pub(crate) fn window_title(hwnd: HWND) -> String {
    let mut buf = [0u16; 256];
    let n = unsafe { GetWindowTextW(hwnd, &mut buf) };
    String::from_utf16_lossy(&buf[..n.max(0) as usize]).trim().to_string()
}
/// Linhas da lista que a janela tem agora (para só redimensionar quando muda).
static ROWS: AtomicU32 = AtomicU32::new(0);

fn rows_for(call: Option<&Call>) -> u32 {
    let n = call.map_or(0, |c| c.members.len());
    (if n > MAX_ROWS + 1 { MAX_ROWS + 1 } else { n }) as u32
}

/// Item "Ícone flutuante nos jogos" da bandeja, para acompanhar mudanças feitas nas configurações.
pub struct TrayItem<R: Runtime>(pub CheckMenuItem<R>);

/// Programas que ficam em tela cheia sem ser jogo.
const NOT_GAMES: &[&str] = &[
    // navegadores
    "chrome.exe", "msedge.exe", "firefox.exe", "opera.exe", "opera_gx.exe", "brave.exe", "vivaldi.exe", "iexplore.exe",
    "arc.exe", "zen.exe", "librewolf.exe", "waterfox.exe", "yandex.exe",
    // vídeo, música e fotos
    "vlc.exe", "mpc-hc.exe", "mpc-hc64.exe", "mpc-be64.exe", "mpv.exe", "potplayermini.exe", "potplayermini64.exe",
    "wmplayer.exe", "microsoft.media.player.exe", "video.ui.exe", "kodi.exe", "plex.exe", "stremio.exe", "spotify.exe",
    "netflix.exe", "photos.exe", "microsoft.photos.exe", "obs64.exe", "obs32.exe",
    // trabalho, apresentação e acesso remoto
    "powerpnt.exe", "winword.exe", "excel.exe", "outlook.exe", "onenote.exe", "acrord32.exe", "acrobat.exe",
    "sumatrapdf.exe", "code.exe", "devenv.exe", "mstsc.exe", "msrdc.exe", "anydesk.exe", "teamviewer.exe",
    "rustdesk.exe", "vmware.exe", "vmplayer.exe", "virtualboxvm.exe", "vmconnect.exe", "teams.exe", "ms-teams.exe",
    "zoom.exe", "slack.exe", "discord.exe", "whatsapp.exe", "telegram.exe",
    // sistema
    "explorer.exe", "searchhost.exe", "startmenuexperiencehost.exe", "shellexperiencehost.exe", "lockapp.exe",
    "applicationframehost.exe", "taskmgr.exe", "magnify.exe", "screenclippinghost.exe", "snippingtool.exe",
];

/// Classes de janela do próprio Windows (área de trabalho, barra de tarefas, apps da loja).
const SHELL_CLASSES: &[&str] = &[
    "Progman", "WorkerW", "Shell_TrayWnd", "Shell_SecondaryTrayWnd", "Windows.UI.Core.CoreWindow", "ApplicationFrameWindow",
];

/// Fora de chamada, só o ícone. Durante uma chamada o ícone some e fica só a lista de quem está nela: foto, nome e o anel verde enquanto a pessoa fala.
/// O app manda o estado com `render(call, right, size, scale, calm)` (ver `push`).
/// Ícone igual ao logo do app (web/src/components/Logo.tsx e .rail-logo).
const PAGE: &str = include_str!("pages/overlay-call.html");
/// Ouvindo o Groove: o cartão da música (capa, nome e artista).
const MUSIC_PAGE: &str = include_str!("pages/overlay-music.html");
/// A live de alguém da chamada, com a imagem, ou o tempo da minha.
const LIVE_PAGE: &str = include_str!("pages/overlay-live.html");

/// Logo do app (o mesmo de web/src/assets/logo.png, em 128 px), gerado por scripts/make-icons.mjs.
const LOGO_PNG: &[u8] = include_bytes!("../icons/overlay.png");

fn page() -> String {
    use base64::Engine;
    let logo = format!("data:image/png;base64,{}", base64::engine::general_purpose::STANDARD.encode(LOGO_PNG));
    PAGE.replace("__MAX__", &MAX_ROWS.to_string()).replace("__LOGO__", &logo)
}

/// Páginas da sobreposição (registradas no Builder com `register_uri_scheme_protocol`).
pub fn serve<R: Runtime>(ctx: UriSchemeContext<'_, R>, request: http::Request<Vec<u8>>) -> http::Response<Cow<'static, [u8]>> {
    let path = request.uri().path();
    if path.starts_with("/ink") {
        return crate::stream_extras::serve_ink();
    }
    if path.starts_with("/edit") {
        return crate::overlay_edit::serve(ctx.app_handle(), ctx.webview_label(), &request)
            .unwrap_or_else(|| http::Response::builder().status(403).body(Cow::Borrowed(&[][..])).expect("resposta 403"));
    }
    let body = match path {
        "/toast" => toast_page(),
        "/music" => MUSIC_PAGE.to_string(),
        "/live" => LIVE_PAGE.to_string(),
        _ => page(),
    };
    http::Response::builder()
        .header("Content-Type", "text/html; charset=utf-8")
        .header("Cache-Control", "no-store")
        .body(Cow::Owned(body.into_bytes()))
        .expect("resposta da bolinha")
}

/// As janelas da sobreposição só abrem as próprias páginas.
pub(crate) fn own_page(url: &Url) -> bool {
    url.scheme() == SCHEME || url.host_str().is_some_and(|h| h == format!("{SCHEME}.localhost"))
}

// --- Aviso "Fulano iniciou tal jogo" por cima do jogo --------------------------------------------

/// Janela dos avisos: transparente e sem mouse, como a da bolinha. Sem ninguém mexer, fica no canto de
/// baixo à direita do monitor do jogo (como os avisos da Steam), com espaço para `TOAST_MAX` empilhados.
pub const TOAST_LABEL: &str = "overlay-toast";
const TOAST_MAX: usize = 3;
const TOAST_WIDTH: u32 = 348;
const TOAST_HEIGHT: u32 = TOAST_MAX as u32 * 78 + 2 * MARGIN;
/// Quanto tempo cada aviso fica na tela.
const TOAST_MS: u64 = 8000;

/// Um aviso, como a página do servidor manda (overlay_toast). Fotos e ícones já vêm como miniatura
/// (data:), porque o servidor só serve imagens para a própria página.
#[derive(Clone, Debug, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Toast {
    /// Gerado aqui: cada aviso novo entra com animação.
    #[serde(default)]
    pub key: u64,
    /// Quem (id): um aviso por pessoa, o novo substitui o anterior.
    #[serde(default)]
    pub who: String,
    pub name: String,
    pub game: String,
    /// "Em Geral · Servidor X" (nada: sem servidor em comum).
    #[serde(default)]
    pub place: Option<String>,
    #[serde(default)]
    pub avatar: Option<String>,
    /// Cor do perfil (fundo das iniciais sem foto).
    #[serde(default)]
    pub color: Option<String>,
    #[serde(default)]
    pub game_icon: Option<String>,
    #[serde(default)]
    pub game_color: Option<String>,
    /// Aviso de live: ícone de tela no lugar do controle.
    #[serde(default)]
    pub live: bool,
}

static TOASTS: Mutex<Vec<Toast>> = Mutex::new(Vec::new());
static TOAST_SEQ: AtomicU64 = AtomicU64::new(1);
/// Monitor do jogo em tela cheia enquanto o ícone está nele (None = nenhum jogo na frente).
static SCREEN: Mutex<Option<RECT>> = Mutex::new(None);
/// As janelas de cada parte, na ordem de `Piece::ALL` (o HWND não é Send; o número dele é).
static HWNDS: [AtomicIsize; 4] = [const { AtomicIsize::new(0) }; 4];
static SHOWN: [AtomicBool; 4] = [const { AtomicBool::new(false) }; 4];

/// Monitor do jogo em que a sobreposição está agora.
pub(crate) fn screen() -> Option<RECT> {
    *SCREEN.lock().unwrap_or_else(|e| e.into_inner())
}

pub(crate) fn layout() -> Layout {
    LAYOUT.lock().unwrap_or_else(|e| e.into_inner()).unwrap_or_default()
}

/// Essa parte tem o que mostrar (e não foi escondida)?
fn wants(piece: Piece) -> bool {
    if !layout().spot(piece).on {
        return false;
    }
    match piece {
        Piece::Call => true,
        Piece::Music => CALL.lock().unwrap_or_else(|e| e.into_inner()).as_ref().is_some_and(|c| c.music.is_some()),
        Piece::Live => LIVE.lock().unwrap_or_else(|e| e.into_inner()).is_some(),
        Piece::Toasts => !TOASTS.lock().unwrap_or_else(|e| e.into_inner()).is_empty(),
    }
}

/// Põe cada parte no lugar dela no monitor do jogo, ou esconde. Repetido a cada leitura do jogo, para
/// continuar por cima de jogos que também ficam "sempre no topo".
pub(crate) fn refresh() {
    let screen = screen().filter(|_| !crate::overlay_edit::editing());
    for (i, piece) in Piece::ALL.into_iter().enumerate() {
        let raw = HWNDS[i].load(Ordering::Relaxed);
        if raw == 0 {
            continue;
        }
        let hwnd = HWND(raw as *mut _);
        match screen.filter(|_| wants(piece)) {
            Some(monitor) => {
                show(hwnd, piece, &monitor);
                SHOWN[i].store(true, Ordering::Relaxed);
            }
            None => {
                if SHOWN[i].swap(false, Ordering::Relaxed) {
                    hide(hwnd);
                }
            }
        }
    }
}

/// `refresh` depois da animação de saída.
fn refresh_later() {
    std::thread::spawn(|| {
        std::thread::sleep(Duration::from_millis(380));
        refresh();
    });
}

/// Terminou de arrumar: a sobreposição volta na próxima leitura do jogo, sem esperar os 3 s.
static RESUME: AtomicBool = AtomicBool::new(false);
pub(crate) fn resume() {
    RESUME.store(true, Ordering::Relaxed);
}

fn clip(text: &str, max: usize) -> String {
    text.trim().chars().take(max).collect()
}

/// Só miniatura pronta (data:image) e de tamanho razoável.
fn picture(url: Option<String>) -> Option<String> {
    url.filter(|u| u.len() <= 200_000 && u.starts_with("data:image/"))
}

/// Só #rrggbb.
fn hex_color(color: Option<String>) -> Option<String> {
    color.filter(|c| c.len() == 7 && c.starts_with('#') && c[1..].chars().all(|ch| ch.is_ascii_hexdigit()))
}

/// Corta textos longos e descarta imagens grandes ou que não sejam data:image.
fn clean(t: Toast) -> Toast {
    Toast {
        key: 0,
        who: clip(&t.who, 64),
        name: clip(&t.name, 64),
        game: clip(&t.game, 120),
        place: t.place.map(|p| clip(&p, 160)).filter(|p| !p.is_empty()),
        avatar: picture(t.avatar),
        color: hex_color(t.color),
        game_icon: picture(t.game_icon),
        game_color: hex_color(t.game_color),
        live: t.live,
    }
}

/// A página do servidor: um amigo numa chamada abriu um jogo. Só aparece com um jogo em tela cheia
/// na frente e o ícone flutuante ligado. Devolve se mostrou (senão a página avisa do jeito dela).
#[tauri::command]
pub fn overlay_toast<R: Runtime>(app: AppHandle<R>, toast: Toast) -> bool {
    let toast = clean(toast);
    if toast.name.is_empty() || toast.game.is_empty() || app.get_webview_window(TOAST_LABEL).is_none() {
        return false;
    }
    if screen().is_none() || crate::overlay_edit::editing() || !layout().toasts.on {
        return false;
    }
    let key = TOAST_SEQ.fetch_add(1, Ordering::Relaxed);
    {
        let mut list = TOASTS.lock().unwrap_or_else(|e| e.into_inner());
        if !toast.who.is_empty() {
            list.retain(|t| t.who != toast.who);
        }
        list.push(Toast { key, ..toast });
        let extra = list.len().saturating_sub(TOAST_MAX);
        list.drain(..extra);
    }
    render_toasts(&app);
    refresh();
    std::thread::spawn(move || {
        std::thread::sleep(Duration::from_millis(TOAST_MS));
        TOASTS.lock().unwrap_or_else(|e| e.into_inner()).retain(|t| t.key != key);
        render_toasts(&app);
        // Deixa a saída animar antes de esconder a janela (se não chegou outro aviso).
        std::thread::sleep(Duration::from_millis(350));
        refresh();
    });
    true
}

/// Manda os avisos atuais para a página (ela anima a entrada dos novos e a saída dos que sumiram).
fn render_toasts<R: Runtime>(app: &AppHandle<R>) {
    let Some(window) = app.get_webview_window(TOAST_LABEL) else { return };
    let list = TOASTS.lock().unwrap_or_else(|e| e.into_inner()).clone();
    let json = serde_json::to_string(&list).unwrap_or_else(|_| "[]".into());
    let spot = layout().toasts;
    let (left, top, scale, calm) = (!spot.right(), spot.y < 0.5, spot.scale, CALM.load(Ordering::Relaxed));
    let _ = window.eval(format!("window.render&&(window.anchor({left},{top},{scale},{calm}),window.render({json}))"));
}

/// Com a chamada no mesmo canto de baixo dos avisos, eles ficam logo acima dela.
fn toast_lift() -> i32 {
    let l = layout();
    let raw = HWNDS[0].load(Ordering::Relaxed);
    if raw == 0 || !l.call.on || !same_bottom_corner(&l.call, &l.toasts) {
        return 0;
    }
    let mut rect = RECT::default();
    unsafe {
        let _ = GetWindowRect(HWND(raw as *mut _), &mut rect);
    }
    rect.bottom - rect.top
}

fn same_bottom_corner(a: &Spot, b: &Spot) -> bool {
    a.y >= 0.99 && b.y >= 0.99 && (a.x - b.x).abs() < 0.05
}

/// Foto + ícone do jogo, "Fulano iniciou", nome do jogo e onde está. Mesmo visual do aviso no app.
const TOAST_PAGE: &str = include_str!("pages/overlay-toast.html");

fn toast_page() -> String {
    TOAST_PAGE.replace("__MS__", &TOAST_MS.to_string())
}

fn setting_file<R: Runtime>(app: &AppHandle<R>) -> Option<PathBuf> {
    app.path().app_config_dir().ok().map(|dir| dir.join("overlay.txt"))
}

pub fn enabled() -> bool {
    ENABLED.load(Ordering::Relaxed)
}

fn layout_file<R: Runtime>(app: &AppHandle<R>) -> Option<PathBuf> {
    app.path().app_config_dir().ok().map(|dir| dir.join("overlay.json"))
}

pub fn settings() -> Settings {
    Settings { enabled: enabled(), size: SIZE.load(Ordering::Relaxed), position: Position::load(), layout: Some(layout()) }
}

/// O tamanho permitido mais perto do pedido.
fn snap_size(size: u32) -> u32 {
    *SIZES.iter().min_by_key(|s| s.abs_diff(size)).expect("SIZES não é vazio")
}

/// "on 48 left", "off 36 bottom-right"… (versões antigas gravavam só "on"/"off" ou "on 48").
fn parse_setting(text: &str) -> Settings {
    let mut words = text.split_whitespace();
    let enabled = words.next() != Some("off");
    let size = words.next().and_then(|w| w.parse().ok()).map_or(DEFAULT_SIZE, snap_size);
    let position = words.next().and_then(Position::parse).unwrap_or_default();
    Settings { enabled, size, position, layout: None }
}

pub fn load_setting<R: Runtime>(app: &AppHandle<R>) {
    let saved = setting_file(app).and_then(|f| std::fs::read_to_string(f).ok());
    let s = parse_setting(saved.as_deref().unwrap_or(""));
    ENABLED.store(s.enabled, Ordering::Relaxed);
    SIZE.store(s.size, Ordering::Relaxed);
    POSITION.store(s.position as u8, Ordering::Relaxed);
    // Quem vem de uma versão sem o overlay.json: tudo em volta do lugar já escolhido.
    let layout = layout_file(app)
        .and_then(|f| std::fs::read_to_string(f).ok())
        .and_then(|text| serde_json::from_str::<Layout>(&text).ok())
        .map_or_else(|| Layout::around(s.position), Layout::clean);
    *LAYOUT.lock().unwrap_or_else(|e| e.into_inner()) = Some(layout);
}

/// Aplica e grava (das configurações ou da bandeja). Devolve o que ficou valendo.
pub fn apply<R: Runtime>(app: &AppHandle<R>, wanted: Settings) -> Settings {
    // Página antiga (só com os 8 lugares): muda o lugar da chamada e deixa o resto como está.
    let mut now = layout();
    if let Some(wanted) = wanted.layout {
        now = wanted.clean();
    } else if wanted.position != Position::load() {
        (now.call.x, now.call.y) = wanted.position.fraction();
    }
    let position = Position::nearest(&now.call);
    let s = Settings { enabled: wanted.enabled, size: snap_size(wanted.size), position, layout: Some(now) };
    SIZE.store(s.size, Ordering::Relaxed);
    ENABLED.store(s.enabled, Ordering::Relaxed);
    POSITION.store(s.position as u8, Ordering::Relaxed);
    *LAYOUT.lock().unwrap_or_else(|e| e.into_inner()) = Some(now);
    resize(app);
    push(app);
    render_toasts(app);
    refresh();
    if let Some(item) = app.try_state::<TrayItem<R>>() {
        let _ = item.0.set_checked(s.enabled);
    }
    if let Some(file) = setting_file(app) {
        if let Some(dir) = file.parent() {
            let _ = std::fs::create_dir_all(dir);
        }
        let _ = std::fs::write(file, format!("{} {} {}", if s.enabled { "on" } else { "off" }, s.size, s.position.name()));
    }
    if let (Some(file), Ok(json)) = (layout_file(app), serde_json::to_string(&now)) {
        let _ = std::fs::write(file, json);
    }
    s
}

/// Arrumado por cima do jogo: grava e avisa a página, para as configurações abertas acompanharem.
pub(crate) fn save_layout<R: Runtime>(app: &AppHandle<R>, layout: Layout) {
    let s = apply(app, Settings { layout: Some(layout), ..settings() });
    if let (Some(main), Ok(json)) = (app.get_webview_window(crate::MAIN), serde_json::to_string(&s)) {
        let _ = main.eval(format!("window.__concordOverlay&&window.__concordOverlay({json})"));
    }
}

/// O que a tela de arrumar precisa: lugares, tamanho de cada parte e a chamada de agora (ou um exemplo).
pub(crate) fn edit_state() -> String {
    let call = CALL.lock().unwrap_or_else(|e| e.into_inner()).clone().unwrap_or_else(|| Call {
        members: [("Você", true), ("Amigo", false), ("Amiga", false)]
            .map(|(name, speaking)| CallMember { name: name.into(), speaking, ..Default::default() })
            .into(),
        ..Default::default()
    });
    let list = window_size(DEFAULT_SIZE, rows_for(Some(&call)), 1.0);
    let toasts = (TOAST_WIDTH, TOAST_HEIGHT);
    let state = serde_json::json!({
        "layout": layout(),
        "standard": Layout::default(),
        "size": SIZE.load(Ordering::Relaxed),
        "calm": CALM.load(Ordering::Relaxed),
        "call": call,
        "sizes": { "call": list, "music": MUSIC_SIZE, "live": LIVE_SIZE, "toasts": toasts },
    });
    // Dentro de um <script>: um nome com "</script>" não pode fechar a tag.
    state.to_string().replace('<', "\\u003c")
}

#[tauri::command]
pub fn overlay_settings() -> Settings {
    settings()
}

/// A página do servidor avisa quem está na chamada (e quem fala) a cada mudança; `None` = saiu.
#[tauri::command]
pub fn set_overlay_call<R: Runtime>(app: AppHandle<R>, call: Option<Call>) {
    let call = call.filter(|c| !c.members.is_empty());
    let rows = rows_for(call.as_ref());
    if let Some(call) = &call {
        CALM.store(call.calm, Ordering::Relaxed);
    }
    let music = |c: &Option<Call>| c.as_ref().is_some_and(|c| c.music.is_some());
    let had = {
        let mut now = CALL.lock().unwrap_or_else(|e| e.into_inner());
        let had = music(&now);
        *now = call.clone();
        had
    };
    let resized = ROWS.swap(rows, Ordering::Relaxed) != rows;
    if resized {
        resize_call(&app);
    }
    push(&app);
    match (had, music(&call)) {
        (true, false) => refresh_later(),
        (had, has) if resized || had != has => refresh(),
        _ => {}
    }
}

/// A live da chamada (de quem eu assisto, de outra pessoa ou a minha); `None` = ninguém ao vivo.
#[tauri::command]
pub fn set_overlay_live<R: Runtime>(app: AppHandle<R>, live: Option<Live>) {
    let live = live.map(|l| Live {
        who: clip(&l.who, 64),
        name: clip(&l.name, 64),
        game: l.game.map(|g| clip(&g, 120)).filter(|g| !g.is_empty()),
        avatar: picture(l.avatar),
        color: hex_color(l.color),
        ..l
    });
    if let Some(live) = &live {
        CALM.store(live.calm, Ordering::Relaxed);
    }
    let gone = live.is_none();
    let resized = {
        let mut now = LIVE.lock().unwrap_or_else(|e| e.into_inner());
        let mine = |l: &Option<Live>| l.as_ref().is_some_and(|l| l.mine);
        let resized = !gone && (now.is_none() || mine(&now) != mine(&live));
        *now = live;
        resized
    };
    if resized {
        resize_live(&app);
    }
    push_live(&app);
    if gone { refresh_later() } else { refresh() }
}

/// Um quadro da live (JPEG pequeno em data:). Devolve se ela está à vista: escondida, a página para de
/// gastar com a imagem.
#[tauri::command]
pub fn overlay_live_frame<R: Runtime>(app: AppHandle<R>, who: String, image: Option<String>) -> bool {
    if !SHOWN[Piece::Live as usize].load(Ordering::Relaxed) {
        return false;
    }
    if let (Some(image), Some(window)) = (picture(image), app.get_webview_window(LIVE_LABEL)) {
        if let (Ok(who), Ok(image)) = (serde_json::to_string(&who), serde_json::to_string(&image)) {
            let _ = window.eval(format!("window.frame&&window.frame({who},{image})"));
        }
    }
    true
}

fn push_live<R: Runtime>(app: &AppHandle<R>) {
    let Some(window) = app.get_webview_window(LIVE_LABEL) else { return };
    let live = LIVE.lock().unwrap_or_else(|e| e.into_inner()).clone();
    let json = serde_json::to_string(&live).unwrap_or_else(|_| "null".into());
    let (scale, calm) = (layout().live.scale, CALM.load(Ordering::Relaxed));
    let _ = window.eval(format!("window.render&&window.render({json},{scale},{calm})"));
}

/// Manda o estado atual para as páginas da chamada, da música e da live.
fn push<R: Runtime>(app: &AppHandle<R>) {
    let mut call = CALL.lock().unwrap_or_else(|e| e.into_inner()).clone();
    let music = call.as_mut().and_then(|c| c.music.take());
    let (layout, calm, size) = (layout(), CALM.load(Ordering::Relaxed), SIZE.load(Ordering::Relaxed));
    if let Some(window) = app.get_webview_window(LABEL) {
        let json = serde_json::to_string(&call).unwrap_or_else(|_| "null".into());
        let _ = window.eval(format!("window.render&&window.render({json},{},{size},{},{calm})", layout.call.right(), layout.call.scale));
    }
    if let Some(window) = app.get_webview_window(MUSIC_LABEL) {
        let json = serde_json::to_string(&music).unwrap_or_else(|_| "null".into());
        let _ = window.eval(format!("window.render&&window.render({json},{},{},{calm})", layout.music.right(), layout.music.scale));
    }
    push_live(app);
}

#[tauri::command]
pub fn set_overlay_settings<R: Runtime>(app: AppHandle<R>, settings: Settings) -> Settings {
    apply(&app, settings)
}

fn window_side(size: u32) -> f64 {
    f64::from(size + 2 * MARGIN)
}

/// Janela: só o ícone (fora de chamada) ou só a lista da chamada (`rows` linhas).
fn window_size(size: u32, rows: u32, scale: f64) -> (f64, f64) {
    if rows == 0 {
        return (window_side(size), window_side(size));
    }
    // Em chamada o ícone some: a janela é só a lista.
    scaled((LIST_WIDTH, 2 * MARGIN + rows * ROW), scale)
}

fn scaled((width, height): (u32, u32), scale: f64) -> (f64, f64) {
    ((f64::from(width) * scale).round(), (f64::from(height) * scale).round())
}

fn call_size() -> (f64, f64) {
    window_size(SIZE.load(Ordering::Relaxed), ROWS.load(Ordering::Relaxed), layout().call.scale)
}

fn live_size() -> (f64, f64) {
    let mine = LIVE.lock().unwrap_or_else(|e| e.into_inner()).as_ref().is_some_and(|l| l.mine);
    scaled(if mine { MY_LIVE_SIZE } else { LIVE_SIZE }, layout().live.scale)
}

/// Mínimo e máximo iguais ao tamanho: sem eles o Windows alarga a janela para 136 px.
fn resize_to<R: Runtime>(app: &AppHandle<R>, label: &str, (w, h): (f64, f64)) {
    let Some(window) = app.get_webview_window(label) else { return };
    let side = LogicalSize::new(w, h);
    // Abre o mínimo e o máximo antes, para poder crescer ou encolher; depois trava de novo.
    let _ = window.set_min_size(None::<LogicalSize<f64>>);
    let _ = window.set_max_size(Some(LogicalSize::new(1000.0, 1000.0)));
    let _ = window.set_min_size(Some(side));
    let _ = window.set_size(side);
    let _ = window.set_max_size(Some(side));
}

fn resize_call<R: Runtime>(app: &AppHandle<R>) {
    resize_to(app, LABEL, call_size());
}

fn resize_live<R: Runtime>(app: &AppHandle<R>) {
    resize_to(app, LIVE_LABEL, live_size());
}

fn resize<R: Runtime>(app: &AppHandle<R>) {
    let l = layout();
    resize_call(app);
    resize_live(app);
    resize_to(app, MUSIC_LABEL, scaled(MUSIC_SIZE, l.music.scale));
    resize_to(app, TOAST_LABEL, scaled((TOAST_WIDTH, TOAST_HEIGHT), l.toasts.scale));
}

/// Cria a janela da bolinha (escondida) e começa a observar a janela em primeiro plano.
pub fn start<R: Runtime>(app: &AppHandle<R>, browser_args: &str) -> tauri::Result<()> {
    let notify_app = app.clone();
    let _ = GAME_NOTIFY.set(Box::new(move |game| {
        if let Some(main) = notify_app.get_webview_window(crate::MAIN) {
            let json = serde_json::to_string(&game).unwrap_or_else(|_| "null".into());
            let _ = main.eval(format!("window.__concordGame&&window.__concordGame({json})"));
        }
    }));
    let idle_app = app.clone();
    let _ = IDLE_NOTIFY.set(Box::new(move |away, at| {
        if let Some(main) = idle_app.get_webview_window(crate::MAIN) {
            let _ = main.eval(format!("window.__concordIdle&&window.__concordIdle({away},{at})"));
        }
    }));
    let side = window_side(SIZE.load(Ordering::Relaxed));
    let window = passive_window(app, LABEL, "/", "Concord: ícone flutuante", side, side, browser_args)
        // Recarregou a página (ou acabou de abrir): manda quem está na chamada.
        .on_page_load(|window, payload| {
            if payload.event() == PageLoadEvent::Finished {
                push(window.app_handle());
            }
        })
        .build()?;
    let hwnd = make_passive(&window)?;
    HWNDS[Piece::Call as usize].store(hwnd.0 as isize, Ordering::Relaxed);

    // Música e live: sem elas, a chamada continua aparecendo.
    let l = layout();
    for (piece, label, path, title, (w, h)) in [
        (Piece::Music, MUSIC_LABEL, "/music", "Concord: música", scaled(MUSIC_SIZE, l.music.scale)),
        (Piece::Live, LIVE_LABEL, "/live", "Concord: live", scaled(LIVE_SIZE, l.live.scale)),
    ] {
        let made = passive_window(app, label, path, title, w, h, browser_args)
            .on_page_load(|window, payload| {
                if payload.event() == PageLoadEvent::Finished {
                    push(window.app_handle());
                }
            })
            .build()
            .and_then(|w| make_passive(&w));
        match made {
            Ok(hwnd) => HWNDS[piece as usize].store(hwnd.0 as isize, Ordering::Relaxed),
            Err(err) => eprintln!("{title} desativada: {err}"),
        }
    }

    // Avisos por cima do jogo ("Fulano iniciou tal jogo"). Sem eles, o ícone continua funcionando.
    let (tw, th) = scaled((TOAST_WIDTH, TOAST_HEIGHT), l.toasts.scale);
    let toast = passive_window(app, TOAST_LABEL, "/toast", "Concord: avisos", tw, th, browser_args)
        .on_page_load(|window, payload| {
            if payload.event() == PageLoadEvent::Finished {
                render_toasts(window.app_handle());
            }
        })
        .build()
        .and_then(|w| make_passive(&w));
    match toast {
        Ok(toast) => HWNDS[Piece::Toasts as usize].store(toast.0 as isize, Ordering::Relaxed),
        Err(err) => eprintln!("avisos por cima do jogo desativados: {err}"),
    }
    #[cfg(debug_assertions)]
    demo_toasts(app);

    std::thread::Builder::new()
        .name("concord-overlay".into())
        .spawn(watch)
        .map(|_| ())
        .map_err(tauri::Error::Io)
}

/// Janela "de enfeite" por cima do jogo: sem borda, transparente, sempre no topo, fora da barra de
/// tarefas, nunca com foco e escondida até ter jogo. Mínimo e máximo iguais ao tamanho: sem eles o
/// Windows alarga a janela para 136 px (largura mínima de janela).
pub(crate) fn passive_window<'a, R: Runtime>(
    app: &'a AppHandle<R>,
    label: &str,
    path: &str,
    title: &str,
    width: f64,
    height: f64,
    browser_args: &str,
) -> WebviewWindowBuilder<'a, R, AppHandle<R>> {
    WebviewWindowBuilder::new(app, label, WebviewUrl::CustomProtocol(Url::parse(&format!("{SCHEME}://localhost{path}")).expect("url do overlay")))
        .title(title)
        .inner_size(width, height)
        .min_inner_size(width, height)
        .max_inner_size(width, height)
        .resizable(false)
        .decorations(false)
        .transparent(true)
        .shadow(false)
        .always_on_top(true)
        .skip_taskbar(true)
        .focused(false)
        .focusable(false)
        .visible(false)
        // Todas as janelas usam o mesmo WebView2: os argumentos precisam ser iguais aos da principal.
        .additional_browser_args(browser_args)
        // As páginas não têm links; qualquer outra navegação fica bloqueada.
        .on_navigation(own_page)
}

/// Cliques passam direto para o jogo e a janela nunca fica ativa. Devolve o HWND.
pub(crate) fn make_passive<R: Runtime>(window: &tauri::WebviewWindow<R>) -> tauri::Result<HWND> {
    // Cliques passam direto para o jogo (WS_EX_TRANSPARENT | WS_EX_LAYERED). Pelo Tauri, para ele
    // não tirar esses estilos quando mexer na janela.
    window.set_ignore_cursor_events(true)?;
    // E, se algum clique ainda chegar, o WebView2 não abre o menu dele: o "Imprimir" ficava preso
    // em cima do jogo (a janela nunca ganha o foco, então o menu não fechava sozinho).
    let _ = window.with_webview(|webview| unsafe {
        use webview2_com::Microsoft::Web::WebView2::Win32::ICoreWebView2Settings3;
        use windows::core::Interface;
        let Ok(settings) = webview.controller().CoreWebView2().and_then(|core| core.Settings()) else { return };
        let _ = settings.SetAreDefaultContextMenusEnabled(false);
        let _ = settings.SetIsZoomControlEnabled(false);
        if let Ok(settings) = settings.cast::<ICoreWebView2Settings3>() {
            let _ = settings.SetAreBrowserAcceleratorKeysEnabled(false);
        }
    });
    let hwnd = window.hwnd()?;
    ensure_passive(hwnd);
    Ok(hwnd)
}

/// Só no build de desenvolvimento, com CONCORD_OVERLAY_DEMO=1: um aviso de exemplo a cada 15 s.
#[cfg(debug_assertions)]
fn demo_toasts<R: Runtime>(app: &AppHandle<R>) {
    if std::env::var_os("CONCORD_OVERLAY_DEMO").is_none() {
        return;
    }
    let app = app.clone();
    std::thread::spawn(move || loop {
        std::thread::sleep(Duration::from_secs(5));
        overlay_toast(
            app.clone(),
            Toast {
                who: "demo".into(),
                name: "João".into(),
                game: "Counter-Strike 2".into(),
                place: Some("Em Geral · Servidor da Galera".into()),
                color: Some("#e76624".into()),
                game_color: Some("#e76624".into()),
                ..Default::default()
            },
        );
        std::thread::sleep(Duration::from_secs(10));
    });
}

/// Estilos que deixam a janela só "de enfeite": nunca ativa (não tira o foco do jogo), fica fora do
/// Alt+Tab e não recebe mouse. O Tauri reescreve o estilo estendido inteiro quando muda algo na
/// janela, então isso é conferido de novo a cada vez que ela aparece.
const PASSIVE: WINDOW_EX_STYLE = WINDOW_EX_STYLE(WS_EX_NOACTIVATE.0 | WS_EX_TOOLWINDOW.0 | WS_EX_TRANSPARENT.0 | WS_EX_LAYERED.0);

fn ensure_passive(bubble: HWND) {
    unsafe {
        let ex = GetWindowLongW(bubble, GWL_EXSTYLE) as u32;
        if ex & PASSIVE.0 != PASSIVE.0 {
            SetWindowLongW(bubble, GWL_EXSTYLE, (ex | PASSIVE.0) as i32);
        }
    }
}

fn watch() {
    let mut streak = 0u8;
    // Só no build de desenvolvimento: CONCORD_OVERLAY_DEMO=1 mostra a bolinha sem precisar de jogo.
    #[cfg(debug_assertions)]
    let demo = std::env::var_os("CONCORD_OVERLAY_DEMO").is_some();
    #[cfg(not(debug_assertions))]
    let demo = false;
    loop {
        std::thread::sleep(Duration::from_millis(1500));
        check_idle();
        let found = if demo { None } else { foreground_game() };
        // "Jogando": o jogo continua valendo enquanto o processo existir (mesmo com Alt+Tab).
        match &found {
            Some(f) => {
                if let Some(exe) = &f.exe {
                    // O ícone só é lido quando o jogo muda (não a cada leitura).
                    let same = GAME.lock().unwrap_or_else(|e| e.into_inner()).as_ref().is_some_and(|g| g.pid == f.pid && g.title == f.title);
                    if !same {
                        let (icon, color) = process_path(f.pid).and_then(|p| crate::exe_icon::icon_of(&p)).map_or((None, None), |(i, c)| (Some(i), c));
                        set_game(Some(Game { exe: exe.clone(), title: f.title.clone(), icon, color, pid: f.pid }));
                    }
                }
            }
            None => {
                let gone = GAME.lock().unwrap_or_else(|e| e.into_inner()).as_ref().is_some_and(|g| !process_alive(g.pid));
                if gone {
                    set_game(None);
                }
            }
        }
        // Arrumando por cima do jogo: quem está na frente é o Concord, mas o jogo continua lá.
        if crate::overlay_edit::editing() {
            continue;
        }
        if RESUME.swap(false, Ordering::Relaxed) {
            streak = 1;
        }
        let game = if demo { monitor_of(unsafe { GetDesktopWindow() }) } else { found.filter(|f| f.fullscreen && enabled()).map(|f| f.monitor) };
        let screen = match game {
            Some(monitor) => {
                // Só depois de ~3 s no jogo (não pisca ao trocar de janela).
                streak = streak.saturating_add(1);
                (streak >= 2).then_some(monitor)
            }
            None => {
                streak = 0;
                None
            }
        };
        *SCREEN.lock().unwrap_or_else(|e| e.into_inner()) = screen;
        refresh();
    }
}

/// No lugar escolhido do monitor do jogo.
fn show(hwnd: HWND, piece: Piece, monitor: &RECT) {
    ensure_passive(hwnd);
    unsafe {
        // O tamanho muda nas configurações: lê o atual.
        let mut rect = RECT::default();
        let _ = GetWindowRect(hwnd, &mut rect);
        let (x, mut y) = layout().spot(piece).place(monitor, rect.right - rect.left, rect.bottom - rect.top);
        if piece == Piece::Toasts {
            y -= toast_lift();
        }
        let _ = SetWindowPos(hwnd, Some(HWND_TOPMOST), x, y, 0, 0, SWP_NOSIZE | SWP_NOACTIVATE | SWP_SHOWWINDOW | SWP_ASYNCWINDOWPOS);
    }
}

fn hide(bubble: HWND) {
    unsafe {
        let _ = SetWindowPos(bubble, None, 0, 0, 0, 0, SWP_NOMOVE | SWP_NOSIZE | SWP_NOACTIVATE | SWP_HIDEWINDOW | SWP_ASYNCWINDOWPOS);
    }
}

/// Jogo em primeiro plano: monitor, processo, executável (se der para ler) e título da janela.
struct Found {
    monitor: RECT,
    /// Tela cheia / sem borda (só aí aparece o ícone por cima). Em janela conta só como "jogando".
    fullscreen: bool,
    pid: u32,
    exe: Option<String>,
    title: String,
}

fn foreground_game() -> Option<Found> {
    let hwnd = unsafe { GetForegroundWindow() };
    let (monitor, fullscreen) = game_monitor(hwnd)?;
    let mut pid = 0u32;
    unsafe { GetWindowThreadProcessId(hwnd, Some(&mut pid)) };
    let title = window_title(hwnd);
    let exe = process_name(pid).map(|exe| game_exe(exe, &title, pid));
    Some(Found { monitor, fullscreen, pid, exe, title })
}

/// Executáveis que alguém marcou como jogo ("Selecionar processo"), vindos do servidor.
/// Contam como jogo mesmo em janela e mesmo estando na lista dos que não são jogo.
static FORCED: Mutex<Vec<String>> = Mutex::new(Vec::new());

fn is_forced(exe: &str) -> bool {
    FORCED.lock().map(|l| l.iter().any(|e| e == exe)).unwrap_or(false)
}

/// A página manda a lista (ao abrir e quando alguém adiciona um).
#[tauri::command]
pub fn set_game_whitelist(exes: Vec<String>) {
    let list = exes.into_iter().map(|e| e.trim().to_lowercase()).filter(|e| !e.is_empty() && e.len() <= 260).take(5000).collect();
    *FORCED.lock().unwrap_or_else(|e| e.into_inner()) = list;
}

/// Programa aberto agora, para escolher qual é o jogo.
#[derive(Clone, Debug, Serialize)]
pub struct Candidate {
    pub exe: String,
    pub title: String,
    pub icon: Option<String>,
}

/// Janelas abertas de outros programas (uma por executável), para "Selecionar processo".
#[tauri::command]
pub fn game_candidates() -> Vec<Candidate> {
    use windows::{core::BOOL, Win32::Foundation::LPARAM};
    use windows::Win32::UI::WindowsAndMessaging::{EnumWindows, GetWindow, GW_OWNER};
    unsafe extern "system" fn each(hwnd: HWND, data: LPARAM) -> BOOL {
        let list = &mut *(data.0 as *mut Vec<HWND>);
        list.push(hwnd);
        true.into()
    }
    let mut hwnds: Vec<HWND> = Vec::new();
    unsafe {
        let _ = EnumWindows(Some(each), LPARAM(&mut hwnds as *mut _ as isize));
    }
    let me = std::process::id();
    let mut out: Vec<Candidate> = Vec::new();
    for hwnd in hwnds {
        unsafe {
            if !IsWindowVisible(hwnd).as_bool() {
                continue;
            }
            let ex = GetWindowLongW(hwnd, GWL_EXSTYLE) as u32;
            if ex & WS_EX_TOOLWINDOW.0 != 0 || !GetWindow(hwnd, GW_OWNER).unwrap_or_default().is_invalid() {
                continue;
            }
            if SHELL_CLASSES.contains(&class_name(hwnd).as_str()) {
                continue;
            }
            let title = window_title(hwnd);
            if title.is_empty() {
                continue;
            }
            let mut pid = 0u32;
            GetWindowThreadProcessId(hwnd, Some(&mut pid));
            if pid == 0 || pid == me {
                continue;
            }
            let Some(exe) = process_name(pid).map(|e| game_exe(e, &title, pid)) else { continue };
            if exe == "explorer.exe" || out.iter().any(|c| c.exe == exe) {
                continue;
            }
            let icon = process_path(pid).and_then(|p| crate::exe_icon::icon_of(&p)).map(|(i, _)| i);
            out.push(Candidate { exe, title, icon });
        }
    }
    out.sort_by(|a, b| a.title.to_lowercase().cmp(&b.title.to_lowercase()));
    out
}

/// Nome com que o jogo é registrado. Minecraft roda no Java (javaw.exe), que serve para qualquer
/// programa Java: vira "minecraft.exe" para ser reconhecido e não se misturar com outros.
fn game_exe(exe: String, title: &str, pid: u32) -> String {
    if !matches!(exe.as_str(), "javaw.exe" | "java.exe") {
        return exe;
    }
    let by_title = title.to_lowercase().starts_with("minecraft");
    let by_path = process_path(pid).is_some_and(|p| {
        let p = p.to_lowercase();
        MINECRAFT_DIRS.iter().any(|d| p.contains(d))
    });
    if by_title || by_path { "minecraft.exe".into() } else { exe }
}

const MINECRAFT_DIRS: &[&str] = &[
    r"\.minecraft\", r"\modrinthapp\", r"\com.modrinth.theseus\", r"\curseforge\minecraft\", r"\prismlauncher\",
    r"\polymc\", r"\multimc\", r"\atlauncher\", r"\tlauncher\", r"\gdlauncher", r"\feather\", r"\lunarclient\",
    r"\badlion client\", r"\sklauncher\",
];

/// Se `hwnd` for um jogo (ver o topo do arquivo), o retângulo do monitor dele e se está em tela cheia.
/// Em janela, só conta se o executável estiver numa pasta de jogos (Steam, Epic, Riot…).
fn game_monitor(hwnd: HWND) -> Option<(RECT, bool)> {
    unsafe {
        if hwnd.is_invalid() || hwnd == GetShellWindow() || hwnd == GetDesktopWindow() {
            return None;
        }
        if !IsWindowVisible(hwnd).as_bool() || IsIconic(hwnd).as_bool() {
            return None;
        }
        let mut pid = 0u32;
        GetWindowThreadProcessId(hwnd, Some(&mut pid));
        if pid == 0 || pid == std::process::id() {
            return None;
        }
        if SHELL_CLASSES.contains(&class_name(hwnd).as_str()) {
            return None;
        }

        let mut rect = RECT::default();
        GetWindowRect(hwnd, &mut rect).ok()?;
        let monitor = monitor_of(hwnd)?;
        // Programa maximizado com barra de título (ex.: barra de tarefas escondida) não é tela cheia.
        let style = GetWindowLongW(hwnd, GWL_STYLE) as u32;
        let maximized_with_caption = IsZoomed(hwnd).as_bool() && style & WS_CAPTION.0 == WS_CAPTION.0;
        if !is_fullscreen(&rect, &monitor, maximized_with_caption) {
            let forced = process_name(pid).is_some_and(|exe| is_forced(&game_exe(exe, &window_title(hwnd), pid)));
            let windowed_game = forced || process_path(pid).is_some_and(|p| {
                let exe = p.rsplit(['\\', '/']).next().unwrap_or("").to_lowercase();
                // Minecraft com Java instalado fora da pasta do launcher: reconhece pelo título.
                let java_minecraft = matches!(exe.as_str(), "javaw.exe" | "java.exe") && window_title(hwnd).to_lowercase().starts_with("minecraft");
                (java_minecraft || is_game_path(&p)) && !is_known_non_game(&exe)
            });
            return windowed_game.then_some((monitor, false));
        }

        // Sem conseguir ler o nome (alguns jogos com anti-cheat protegem o processo): conta como jogo.
        match process_name(pid) {
            Some(exe) if is_known_non_game(&exe) && !is_forced(&exe) => None,
            _ => Some((monitor, true)),
        }
    }
}

pub(crate) fn monitor_of(hwnd: HWND) -> Option<RECT> {
    let mut info = MONITORINFO { cbSize: size_of::<MONITORINFO>() as u32, ..Default::default() };
    unsafe { GetMonitorInfoW(MonitorFromWindow(hwnd, MONITOR_DEFAULTTONEAREST), &mut info).as_bool() }.then_some(info.rcMonitor)
}

/// Quantos pixels a janela pode ficar sem cobrir em cada borda e ainda contar como tela cheia.
const SLACK: i32 = 4;

/// A janela cobre o monitor inteiro (tela cheia ou janela sem borda)?
fn is_fullscreen(window: &RECT, monitor: &RECT, maximized_with_caption: bool) -> bool {
    // Folga de alguns pixels: o Valorant em "janela tela cheia" fica com 1079 px num monitor de 1080.
    // (Maximizada com a barra de tarefas fica ~40 px menor, bem fora da folga.)
    !maximized_with_caption
        && window.left <= monitor.left + SLACK
        && window.top <= monitor.top + SLACK
        && window.right >= monitor.right - SLACK
        && window.bottom >= monitor.bottom - SLACK
}

/// Pastas onde lojas e launchers instalam jogos (comparadas em minúsculas, com "\").
/// O que roda de dentro delas é jogo mesmo em modo janela.
const GAME_DIRS: &[&str] = &[
    // Steam
    r"\steamapps\common\",
    // Epic Games
    r"\epic games\",
    // Riot (LoL, Valorant, TFT)
    r"\riot games\",
    // Xbox / Game Pass (pasta padrão do app Xbox)
    r"\xboxgames\", r"\modifiablewindowsapps\",
    // GOG
    r"\gog galaxy\games\", r"\gog games\",
    // Ubisoft Connect
    r"\ubisoft game launcher\games\", r"\ubisoft\ubisoft game launcher\games\",
    // EA app / Origin
    r"\ea games\", r"\origin games\", r"\electronic arts\",
    // Battle.net / Blizzard
    r"\battle.net\", r"\blizzard entertainment\", r"\call of duty\", r"\overwatch\", r"\world of warcraft\", r"\diablo",
    // Rockstar
    r"\rockstar games\",
    // Amazon Games
    r"\amazon games\library\",
    // itch.io
    r"\itch\apps\",
    // Garena / Free Fire / outros asiáticos
    r"\garena\", r"\nexon\",
    // Bethesda (antigo launcher)
    r"\bethesda.net launcher\games\",
    // Wargaming (World of Tanks/Warships)
    r"\wargaming.net\", r"\world_of_tanks", r"\world_of_warships",
    // Hoyoverse (Genshin, Honkai, Zenless)
    r"\hoyoplay\games\", r"\genshin impact", r"\star rail", r"\zenless zone zero",
    // Outros launchers
    r"\arc\games\", r"\gameloop\", r"\bluestacks", r"\ldplayer", r"\playnite\",
    r"\heroic\", r"\legacy games\", r"\humble app\", r"\plarium\", r"\pearl abyss\", r"\kakaogames\",
    r"\smilegate\", r"\gameforge\", r"\square enix\", r"\bandai namco\", r"\sega\", r"\capcom\",
    r"\konami\", r"\2k games\", r"\cd projekt red\", r"\paradox interactive\",
    // Jogos avulsos conhecidos
    // Minecraft e launchers dele (o jogo roda como javaw.exe dentro da pasta do launcher)
    r"\minecraft", r"\.minecraft\", r"\modrinthapp\", r"\com.modrinth.theseus\", r"\curseforge\minecraft\",
    r"\prismlauncher\", r"\polymc\", r"\multimc\", r"\atlauncher\", r"\.tlauncher\", r"\tlauncher\",
    r"\gdlauncher", r"\feather\", r"\lunarclient\", r"\.lunarclient\", r"\badlion client\", r"\sklauncher\",
    r"\roblox\versions\", r"\fortnitegame\", r"\counter-strike", r"\dota 2",
    r"\grand theft auto", r"\fivem", r"\ragemp", r"\league of legends\", r"\valorant\",
    r"\apex legends\", r"\pubg\", r"\rainbow six", r"\rocket league\", r"\warframe\",
    r"\path of exile", r"\lost ark\", r"\albion online", r"\tibia\", r"\metin2", r"\ragnarok",
    // Pastas genéricas que as pessoas criam
    r"\games\", r"\jogos\", r"\game\", r"\steamlibrary\",
];

fn is_game_path(path: &str) -> bool {
    let p = path.to_lowercase().replace('/', "\\");
    // Lojas/launchers em si não são jogo.
    const LAUNCHERS: &[&str] = &[
        "steam.exe", "steamwebhelper.exe", "steamservice.exe", "epicgameslauncher.exe", "epicwebhelper.exe",
        "riotclientservices.exe", "riotclientux.exe", "riotclientuxrender.exe", "battle.net.exe", "agent.exe",
        "eadesktop.exe", "eabackgroundservice.exe", "origin.exe", "galaxyclient.exe", "upc.exe", "uplaywebcore.exe",
        "robloxstudiobeta.exe", "robloxplayerlauncher.exe", "launcher.exe", "amazongames.exe", "itch.exe",
        "hoyoplay.exe", "playnite.desktopapp.exe", "heroic.exe", "rockstarservice.exe", "socialclubhelper.exe",
        "modrinth app.exe", "modrinthapp.exe", "theseus.exe", "prismlauncher.exe", "multimc.exe", "curseforge.exe",
        "overwolf.exe", "tlauncher.exe", "gdlauncher.exe", "lunar client.exe", "feather launcher.exe",
        "crashreportclient.exe", "unitycrashhandler64.exe", "unins000.exe", "setup.exe",
    ];
    let exe = p.rsplit('\\').next().unwrap_or("");
    !LAUNCHERS.contains(&exe) && GAME_DIRS.iter().any(|d| p.contains(d))
}

fn is_known_non_game(exe: &str) -> bool {
    NOT_GAMES.contains(&exe.to_lowercase().as_str())
}

fn class_name(hwnd: HWND) -> String {
    let mut buf = [0u16; 256];
    let n = unsafe { GetClassNameW(hwnd, &mut buf) };
    String::from_utf16_lossy(&buf[..n.max(0) as usize])
}

/// Caminho completo do executável.
pub(crate) fn process_path(pid: u32) -> Option<String> {
    unsafe {
        let process = OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, false, pid).ok()?;
        let mut buf = [0u16; 1024];
        let mut len = buf.len() as u32;
        let read = QueryFullProcessImageNameW(process, PROCESS_NAME_WIN32, PWSTR(buf.as_mut_ptr()), &mut len);
        let _ = CloseHandle(process);
        read.ok()?;
        Some(String::from_utf16_lossy(&buf[..len as usize]))
    }
}

/// Nome do executável em minúsculas (ex.: "cs2.exe").
fn process_name(pid: u32) -> Option<String> {
    unsafe {
        let process = OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, false, pid).ok()?;
        let mut buf = [0u16; 1024];
        let mut len = buf.len() as u32;
        let read = QueryFullProcessImageNameW(process, PROCESS_NAME_WIN32, PWSTR(buf.as_mut_ptr()), &mut len);
        let _ = CloseHandle(process);
        read.ok()?;
        let path = String::from_utf16_lossy(&buf[..len as usize]);
        path.rsplit(['\\', '/']).next().map(str::to_lowercase)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn rect(left: i32, top: i32, right: i32, bottom: i32) -> RECT {
        RECT { left, top, right, bottom }
    }

    #[test]
    fn tela_cheia_e_janela_sem_borda_contam() {
        let monitor = rect(1920, 0, 3840, 1080);
        assert!(is_fullscreen(&rect(1920, 0, 3840, 1080), &monitor, false));
        // alguns jogos passam um pouco da borda
        assert!(is_fullscreen(&rect(1912, -8, 3848, 1088), &monitor, false));
        // Valorant: 1 px a menos embaixo
        assert!(is_fullscreen(&rect(0, 0, 1920, 1079), &rect(0, 0, 1920, 1080), false));
    }

    #[test]
    fn janela_comum_ou_maximizada_nao_conta() {
        let monitor = rect(0, 0, 1920, 1080);
        assert!(!is_fullscreen(&rect(100, 100, 1500, 900), &monitor, false));
        // maximizada: a barra de tarefas fica de fora
        assert!(!is_fullscreen(&rect(-8, -8, 1928, 1040), &monitor, false));
        // maximizada com barra de título e a barra de tarefas escondida
        assert!(!is_fullscreen(&rect(-8, -8, 1928, 1088), &monitor, true));
    }

    #[test]
    fn navegador_video_e_sistema_nao_sao_jogo() {
        for exe in ["chrome.exe", "MSEDGE.EXE", "vlc.exe", "POWERPNT.EXE", "explorer.exe", "mstsc.exe"] {
            assert!(is_known_non_game(exe), "{exe}");
        }
        for exe in ["cs2.exe", "valorant-win64-shipping.exe", "minecraft.exe", "eldenring.exe"] {
            assert!(!is_known_non_game(exe), "{exe}");
        }
    }

    #[test]
    fn configuracao_gravada() {
        let left = Position::Left;
        assert_eq!(parse_setting(""), Settings { enabled: true, size: 48, position: left, layout: None });
        assert_eq!(parse_setting("off"), Settings { enabled: false, size: 48, position: left, layout: None });
        assert_eq!(parse_setting("on 72"), Settings { enabled: true, size: 72, position: left, layout: None });
        assert_eq!(parse_setting("off 24 bottom-right\n"), Settings { enabled: false, size: 24, position: Position::BottomRight, layout: None });
        assert_eq!(parse_setting("on 36 lugar-nenhum").position, left);
        for p in Position::ALL {
            assert_eq!(Position::parse(p.name()), Some(p));
            assert_eq!(Position::ALL[p as usize], p, "ALL na mesma ordem do enum");
        }
        // tamanho fora da lista vai para o mais perto; lixo vira o padrão
        assert_eq!(parse_setting("on 40").size, 36);
        assert_eq!(parse_setting("on 500").size, 72);
        assert_eq!(parse_setting("on abc").size, 48);
    }

    #[test]
    fn avisos_sobem_so_no_mesmo_canto_da_chamada() {
        let at = |p: Position| Layout::around(p).call;
        let toasts = Layout::default().toasts;
        assert!(same_bottom_corner(&at(Position::BottomRight), &toasts));
        assert!(!same_bottom_corner(&at(Position::BottomLeft), &toasts));
        assert!(!same_bottom_corner(&at(Position::Right), &toasts));
    }

    #[test]
    fn lugar_mais_perto() {
        for p in Position::ALL {
            assert_eq!(Position::nearest(&Layout::around(p).call), p);
        }
        assert_eq!(Position::nearest(&Spot { on: true, x: 0.9, y: 0.12, scale: 1.0 }), Position::TopRight);
    }

    #[test]
    fn linhas_da_lista() {
        let call = |n: usize| Call { members: vec![CallMember::default(); n], ..Default::default() };
        // Igual à página: 9 pessoas cabem; com 10, são 8 e "+2".
        assert_eq!([1, 8, 9, 10, 30].map(|n| rows_for(Some(&call(n)))), [1, 8, 9, 9, 9]);
        assert_eq!(rows_for(None), 0);
    }

    #[test]
    fn live_da_pagina() {
        let l: Live = serde_json::from_str(r##"{"who":"s1","name":"Ana","game":null,"viewers":2,"more":1,"mine":false,"since":null}"##).expect("lê a live");
        assert_eq!((l.viewers, l.more, l.mine), (2, 1, false));
        assert_eq!(picture(Some("https://exemplo.com/a.png".into())), None, "só imagem pronta");
        // O estado da tela de arrumar vai dentro de um <script>.
        assert!(!edit_state().contains('<'));
        assert!(serde_json::from_str::<serde_json::Value>(&edit_state()).is_ok());
    }

    #[test]
    fn aviso_limpo() {
        let t = clean(Toast {
            key: 99,
            who: "u1".into(),
            name: format!("  {}  ", "a".repeat(100)),
            game: "Jogo".into(),
            place: Some("   ".into()),
            avatar: Some("https://exemplo.com/foto.png".into()),
            color: Some("#E76624".into()),
            game_icon: Some("data:image/png;base64,AAAA".into()),
            game_color: Some("vermelho".into()),
            live: true,
        });
        assert_eq!(t.key, 0, "a chave é gerada aqui");
        assert_eq!(t.name.chars().count(), 64);
        assert_eq!(t.place, None, "lugar vazio vira nada");
        assert_eq!(t.avatar, None, "só miniatura data:image");
        assert_eq!(t.color.as_deref(), Some("#E76624"));
        assert_eq!(t.game_icon.as_deref(), Some("data:image/png;base64,AAAA"));
        assert_eq!(t.game_color, None, "cor inválida some");
        assert!(t.live, "aviso de live continua de live");
        let json = r##"{"who":"u2","name":"Bia","game":"Valorant","place":"No servidor X","gameIcon":null,"gameColor":"#10b4af"}"##;
        let t: Toast = serde_json::from_str(json).expect("lê o que a página manda");
        assert_eq!((t.game_color.as_deref(), t.place.as_deref()), (Some("#10b4af"), Some("No servidor X")));
    }

    #[test]
    fn chamada_com_live_e_quem_assiste() {
        // Página nova: quem transmite e quem assiste.
        let json = r##"{"channel":"Geral","members":[{"name":"Ana","live":true},{"name":"Bia","watching":true},{"name":"Caio"}]}"##;
        let call: Call = serde_json::from_str(json).expect("lê a chamada");
        let flags: Vec<(bool, bool)> = call.members.iter().map(|m| (m.live, m.watching)).collect();
        assert_eq!(flags, vec![(true, false), (false, true), (false, false)]);
        // Página antiga (sem os campos): ninguém ao vivo nem assistindo.
        let old: Call = serde_json::from_str(r##"{"channel":"Geral","members":[{"name":"Ana","speaking":true}]}"##).expect("lê a chamada antiga");
        assert!(!old.members[0].live && !old.members[0].watching);
    }

    #[test]
    fn posicao_vai_e_volta_da_pagina() {
        let json = r#"{"enabled":true,"size":36,"position":"bottom-left"}"#;
        let s: Settings = serde_json::from_str(json).expect("lê");
        assert_eq!(s.position, Position::BottomLeft);
        assert_eq!(serde_json::to_string(&s).expect("grava"), json);
        assert!(serde_json::from_str::<Settings>(r#"{"enabled":true,"size":36,"position":"meio"}"#).is_err());
    }

    /// Com uma janela de verdade: CONCORD_TEST_HWND=<número> CONCORD_TEST_EXPECT=game|not
    /// cargo test -- --ignored janela_de_verdade
    #[test]
    #[ignore]
    fn janela_de_verdade() {
        let raw: isize = std::env::var("CONCORD_TEST_HWND").expect("CONCORD_TEST_HWND").parse().expect("número");
        let expect_game = std::env::var("CONCORD_TEST_EXPECT").as_deref() == Ok("game");
        let found = game_monitor(HWND(raw as *mut _));
        assert_eq!(found.is_some(), expect_game, "monitor encontrado: {:?}", found.map(|(m, _)| (m.left, m.top, m.right, m.bottom)));
    }
}
