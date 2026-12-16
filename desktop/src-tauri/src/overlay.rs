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

pub const LABEL: &str = "overlay";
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
/// O cartão da música (capa + nome) ocupa o lugar de tantas linhas da lista.
const MUSIC_ROWS: u32 = 2;

/// Distância da borda do monitor, em pixels.
const EDGE: i32 = 12;

/// Lembrados em overlay.txt (ex.: "on 48 left").
static ENABLED: AtomicBool = AtomicBool::new(true);
static SIZE: AtomicU32 = AtomicU32::new(DEFAULT_SIZE);
static POSITION: AtomicU8 = AtomicU8::new(Position::Left as u8);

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
    const ALL: [Position; 8] = [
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

    /// Canto superior esquerdo do ícone (janela `width` × `height`) no monitor.
    fn place(self, monitor: &RECT, width: i32, height: i32) -> (i32, i32) {
        let left = monitor.left + EDGE;
        let right = monitor.right - width - EDGE;
        let center_x = monitor.left + (monitor.right - monitor.left - width) / 2;
        let top = monitor.top + EDGE;
        let bottom = monitor.bottom - height - EDGE;
        let center_y = monitor.top + (monitor.bottom - monitor.top - height) / 2;
        match self {
            Position::TopLeft => (left, top),
            Position::Top => (center_x, top),
            Position::TopRight => (right, top),
            Position::Left => (left, center_y),
            Position::Right => (right, center_y),
            Position::BottomLeft => (left, bottom),
            Position::Bottom => (center_x, bottom),
            Position::BottomRight => (right, bottom),
        }
    }
}

/// O que a aba "App desktop" das configurações lê e grava.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct Settings {
    pub enabled: bool,
    pub size: u32,
    pub position: Position,
}

/// Uma pessoa na chamada, como a página do servidor manda (set_overlay_call).
#[derive(Clone, Debug, Default, PartialEq, Eq, Serialize, Deserialize)]
pub struct CallMember {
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
}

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
    let music = if call.is_some_and(|c| c.music.is_some()) { MUSIC_ROWS } else { 0 };
    (if n > MAX_ROWS { MAX_ROWS + 1 } else { n }) as u32 + music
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
/// Ouvindo o Groove: em cima da lista, o cartão da música (capa, nome e artista); fone ao lado de quem ouve.
/// O app manda o estado com `render(call, right, size)` (ver `push`).
/// Ícone igual ao logo do app (web/src/components/Logo.tsx e .rail-logo).
const PAGE: &str = r##"<!doctype html>
<html lang="pt-BR"><head><meta charset="utf-8"><title>Concord</title><style>
html{--s:40px}
html,body{margin:0;height:100%;background:transparent;overflow:hidden;user-select:none;-webkit-user-select:none;pointer-events:none;
  font:600 13px/1.2 "Segoe UI",system-ui,sans-serif}
#icon{position:absolute;top:4px;left:4px;width:var(--s);height:var(--s);overflow:hidden;border-radius:28%;
  background:#140c24;box-shadow:0 0 0 1px rgba(255,255,255,.14),0 2px 6px rgba(0,0,0,.55);opacity:.72}
body.right #icon{left:auto;right:4px}
#icon img{display:block;width:100%;height:100%;pointer-events:none}
#list{position:absolute;left:4px;top:calc(var(--s) + 8px);display:flex;flex-direction:column;gap:4px;align-items:flex-start}
body.right #list{left:auto;right:4px;align-items:flex-end}
body.call #icon{display:none}
body.call #list{top:4px}
.m{display:flex;align-items:center;gap:7px;height:28px;max-width:200px;padding:0 9px 0 2px;border-radius:15px;
  background:rgba(17,18,22,.72);color:#dfe1e5;opacity:.78;transition:opacity .12s}
body.right .m{flex-direction:row-reverse;padding:0 2px 0 9px}
.m.on{opacity:1;color:#fff}
.av{flex:none;width:24px;height:24px;border-radius:50%;display:grid;place-items:center;background:#5865f2 center/cover;
  color:#fff;font-size:10px;font-weight:700;box-shadow:0 0 0 2px transparent;transition:box-shadow .08s}
.m.on .av{box-shadow:0 0 0 2px #23a55a}
.n{overflow:hidden;white-space:nowrap;text-overflow:ellipsis;text-shadow:0 1px 2px rgba(0,0,0,.8)}
.x{flex:none;width:14px;height:14px;color:#f23f43}
.more{padding:0 10px;color:#b5bac1}
.ls{flex:none;width:14px;height:14px;color:#c4b5fd}
.mu{display:flex;align-items:center;gap:9px;box-sizing:border-box;width:200px;height:56px;margin-bottom:4px;padding:6px 10px 6px 6px;
  border-radius:10px;background:rgba(17,18,22,.84);color:#fff;opacity:.95}
body.right .mu{flex-direction:row-reverse;padding:6px 6px 6px 10px;text-align:right}
.cv{position:relative;flex:none;width:44px;height:44px;border-radius:6px;background:#2b2d31 center/cover;box-shadow:0 1px 3px rgba(0,0,0,.5)}
.cv i{position:absolute;right:3px;bottom:3px;display:flex;align-items:flex-end;gap:1px;height:10px;padding:2px;border-radius:3px;background:rgba(0,0,0,.6)}
.cv i b{width:2px;height:3px;background:#c4b5fd;border-radius:1px}
.mu.on .cv i b{animation:eq .9s ease-in-out infinite}
.mu.on .cv i b:nth-child(2){animation-delay:-.3s}.mu.on .cv i b:nth-child(3){animation-delay:-.6s}
@keyframes eq{0%,100%{height:3px}50%{height:9px}}
.mt{display:flex;flex-direction:column;gap:2px;min-width:0}
.mt b,.mt span{overflow:hidden;white-space:nowrap;text-overflow:ellipsis;text-shadow:0 1px 2px rgba(0,0,0,.8)}
.mt b{font-size:12.5px}
.mt span{font-size:11px;font-weight:400;color:#b5bac1}
.eye{flex:none;width:14px;height:14px;color:#ff3b6b}
.live{flex:none;padding:1px 5px;border-radius:4px;background:#ff3b6b;color:#fff;font-size:10px;font-weight:800;letter-spacing:.04em}
</style></head>
<body oncontextmenu="return false"><div id="icon"><img src="__LOGO__" alt="" draggable="false"></div><div id="list"></div>
<script>
const MAX=__MAX__;
const MIC='<svg class="x" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round"><path d="M12 3a3 3 0 0 0-3 3v5a3 3 0 0 0 5.1 2.1M15 9.3V6a3 3 0 0 0-5.7-1.3M19 11a7 7 0 0 1-1.2 3.9M5 11a7 7 0 0 0 11.6 5.3M12 18v3M3 3l18 18"/></svg>';
const HEAD='<svg class="x" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round"><path d="M3 18v-6a9 9 0 0 1 14.5-7.1M21 12v6M3 18a2 2 0 0 0 2 2h1v-6H3zM21 18a2 2 0 0 1-2 2h-1v-6h3zM3 3l18 18"/></svg>';
const LISTEN='<svg class="ls" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><path d="M3 18v-6a9 9 0 0 1 18 0v6"/><path d="M21 19a2 2 0 0 1-2 2h-1a2 2 0 0 1-2-2v-3a2 2 0 0 1 2-2h3zM3 19a2 2 0 0 0 2 2h1a2 2 0 0 0 2-2v-3a2 2 0 0 0-2-2H3z"/></svg>';
const EYE='<svg class="eye" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><path d="M2 12s3.6-7 10-7 10 7 10 7-3.6 7-10 7S2 12 2 12z"/><circle cx="12" cy="12" r="3"/></svg>';
function initials(n){return n.trim().split(/\s+/).slice(0,2).map(w=>w[0]||'').join('').toUpperCase()||'?'}
function row(p){
  const d=document.createElement('div');d.className='m'+(p.speaking?' on':'');
  const av=document.createElement('span');av.className='av';
  if(p.avatar&&/^(data:image\/|https?:)/.test(p.avatar))av.style.backgroundImage='url("'+p.avatar.split('"').join('')+'")';else av.textContent=initials(p.name);
  if(p.color)av.style.backgroundColor=p.color;
  const n=document.createElement('span');n.className='n';n.textContent=p.name;
  d.append(av,n);
  if(p.watching)d.insertAdjacentHTML('beforeend',EYE);
  if(p.live){const l=document.createElement('span');l.className='live';l.textContent='LIVE';d.append(l)}
  if(p.deafened)d.insertAdjacentHTML('beforeend',HEAD);else if(p.muted)d.insertAdjacentHTML('beforeend',MIC);else if(p.listening)d.insertAdjacentHTML('beforeend',LISTEN);
  return d;
}
function music(m){
  const d=document.createElement('div');d.className='mu'+(m.playing?' on':'');
  const cv=document.createElement('span');cv.className='cv';
  if(m.cover&&/^(data:image\/|https:)/.test(m.cover))cv.style.backgroundImage='url("'+m.cover.split('"').join('')+'")';
  cv.innerHTML='<i><b></b><b></b><b></b></i>';
  const t=document.createElement('span');t.className='mt';
  const b=document.createElement('b');b.textContent=m.title;t.append(b);
  if(m.artist){const a=document.createElement('span');a.textContent=m.artist;t.append(a)}
  d.append(cv,t);
  return d;
}
window.render=function(call,right,size){
  if(size)document.documentElement.style.setProperty('--s',size+'px');
  document.body.classList.toggle('right',!!right);
  const list=document.getElementById('list');list.replaceChildren();
  document.body.classList.toggle('call',!!(call&&call.members.length));
  if(!call)return;
  if(call.music)list.append(music(call.music));
  const ms=call.members.length>MAX+1?call.members.slice(0,MAX):call.members;
  for(const p of ms)list.append(row(p));
  if(ms.length<call.members.length){const d=document.createElement('div');d.className='m more';d.textContent='+'+(call.members.length-ms.length);list.append(d)}
};
</script></body></html>"##;

/// Logo do app (o mesmo de web/src/assets/logo.png, em 128 px), gerado por scripts/make-icons.mjs.
const LOGO_PNG: &[u8] = include_bytes!("../icons/overlay.png");

fn page() -> String {
    use base64::Engine;
    let logo = format!("data:image/png;base64,{}", base64::engine::general_purpose::STANDARD.encode(LOGO_PNG));
    PAGE.replace("__MAX__", &MAX_ROWS.to_string()).replace("__LOGO__", &logo)
}

/// Página da bolinha e, em /toast, a dos avisos (registrada no Builder com `register_uri_scheme_protocol`).
pub fn serve<R: Runtime>(_ctx: UriSchemeContext<'_, R>, request: http::Request<Vec<u8>>) -> http::Response<Cow<'static, [u8]>> {
    if request.uri().path().starts_with("/ink") {
        return crate::stream_extras::serve_ink();
    }
    let body = if request.uri().path().starts_with("/toast") { toast_page() } else { page() };
    http::Response::builder()
        .header("Content-Type", "text/html; charset=utf-8")
        .header("Cache-Control", "no-store")
        .body(Cow::Owned(body.into_bytes()))
        .expect("resposta da bolinha")
}

// --- Aviso "Fulano iniciou tal jogo" por cima do jogo --------------------------------------------

/// Janela dos avisos: fixa, transparente e sem mouse, como a da bolinha. Fica no canto de baixo à
/// direita do monitor do jogo (como os avisos da Steam), com espaço para `TOAST_MAX` empilhados.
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
/// As duas janelas (o HWND não é Send; o número dele é).
static BUBBLE_HWND: AtomicIsize = AtomicIsize::new(0);
static TOAST_HWND: AtomicIsize = AtomicIsize::new(0);
static TOAST_SHOWN: AtomicBool = AtomicBool::new(false);

fn clip(text: &str, max: usize) -> String {
    text.trim().chars().take(max).collect()
}

/// Corta textos longos e descarta imagens grandes ou que não sejam data:image.
fn clean(t: Toast) -> Toast {
    let image = |u: Option<String>| u.filter(|u| u.len() <= 200_000 && u.starts_with("data:image/"));
    let color = |c: Option<String>| c.filter(|c| c.len() == 7 && c.starts_with('#') && c[1..].chars().all(|ch| ch.is_ascii_hexdigit()));
    Toast {
        key: 0,
        who: clip(&t.who, 64),
        name: clip(&t.name, 64),
        game: clip(&t.game, 120),
        place: t.place.map(|p| clip(&p, 160)).filter(|p| !p.is_empty()),
        avatar: image(t.avatar),
        color: color(t.color),
        game_icon: image(t.game_icon),
        game_color: color(t.game_color),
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
    if SCREEN.lock().map(|s| s.is_none()).unwrap_or(true) {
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
    place_toasts();
    std::thread::spawn(move || {
        std::thread::sleep(Duration::from_millis(TOAST_MS));
        TOASTS.lock().unwrap_or_else(|e| e.into_inner()).retain(|t| t.key != key);
        render_toasts(&app);
        // Deixa a saída animar antes de esconder a janela (se não chegou outro aviso).
        std::thread::sleep(Duration::from_millis(350));
        place_toasts();
    });
    true
}

/// Manda os avisos atuais para a página (ela anima a entrada dos novos e a saída dos que sumiram).
fn render_toasts<R: Runtime>(app: &AppHandle<R>) {
    let Some(window) = app.get_webview_window(TOAST_LABEL) else { return };
    let list = TOASTS.lock().unwrap_or_else(|e| e.into_inner()).clone();
    let json = serde_json::to_string(&list).unwrap_or_else(|_| "[]".into());
    let _ = window.eval(format!("window.render&&window.render({json})"));
}

/// Mostra a janela dos avisos no monitor do jogo, ou esconde (sem aviso ou sem jogo na frente).
fn place_toasts() {
    let raw = TOAST_HWND.load(Ordering::Relaxed);
    if raw == 0 {
        return;
    }
    let hwnd = HWND(raw as *mut _);
    let screen = *SCREEN.lock().unwrap_or_else(|e| e.into_inner());
    let any = !TOASTS.lock().unwrap_or_else(|e| e.into_inner()).is_empty();
    match screen.filter(|_| any) {
        Some(monitor) => {
            ensure_passive(hwnd);
            unsafe {
                let mut rect = RECT::default();
                let _ = GetWindowRect(hwnd, &mut rect);
                let (x, y) = toast_place(&monitor, rect.right - rect.left, rect.bottom - rect.top, bubble_lift());
                let _ = SetWindowPos(hwnd, Some(HWND_TOPMOST), x, y, 0, 0, SWP_NOSIZE | SWP_NOACTIVATE | SWP_SHOWWINDOW | SWP_ASYNCWINDOWPOS);
            }
            TOAST_SHOWN.store(true, Ordering::Relaxed);
        }
        None => {
            if TOAST_SHOWN.swap(false, Ordering::Relaxed) {
                hide(hwnd);
            }
        }
    }
}

/// Com o ícone (ou a lista da chamada) no canto de baixo à direita, os avisos ficam logo acima dele.
fn bubble_lift() -> i32 {
    let raw = BUBBLE_HWND.load(Ordering::Relaxed);
    if raw == 0 || Position::load() != Position::BottomRight {
        return 0;
    }
    let mut rect = RECT::default();
    unsafe {
        let _ = GetWindowRect(HWND(raw as *mut _), &mut rect);
    }
    rect.bottom - rect.top
}

/// Canto de baixo à direita do monitor, subindo `lift` pixels (a altura do ícone, se estiver lá).
fn toast_place(monitor: &RECT, width: i32, height: i32, lift: i32) -> (i32, i32) {
    (monitor.right - width - EDGE, monitor.bottom - height - EDGE - lift.max(0))
}

/// Foto + ícone do jogo, "Fulano iniciou", nome do jogo e onde está. Mesmo visual do aviso no app.
const TOAST_PAGE: &str = r##"<!doctype html>
<html lang="pt-BR"><head><meta charset="utf-8"><title>Concord</title><style>
html,body{margin:0;height:100%;background:transparent;overflow:hidden;user-select:none;-webkit-user-select:none;pointer-events:none;
  font:13px/1.3 "Segoe UI",system-ui,sans-serif}
#list{position:absolute;inset:4px;display:flex;flex-direction:column;justify-content:flex-end;align-items:flex-end;gap:8px}
.t{--c:#5865f2;position:relative;box-sizing:border-box;width:340px;height:70px;display:flex;align-items:center;gap:12px;
  padding:0 14px 0 16px;border-radius:12px;overflow:hidden;color:#eef1f7;
  background:linear-gradient(135deg,rgba(35,43,59,.97),rgba(22,27,37,.97));
  box-shadow:inset 0 0 0 1px rgba(255,255,255,.09),0 6px 18px rgba(0,0,0,.45);animation:in .35s cubic-bezier(.2,1.3,.4,1)}
.t::before{content:"";position:absolute;inset:0 auto 0 0;width:4px;background:var(--c)}
.t::after{content:"";position:absolute;left:0;bottom:0;height:2px;width:100%;background:var(--c);opacity:.55;
  transform-origin:left;animation:time __MS__ms linear forwards}
.t.out{opacity:0;transform:translateX(24px);transition:opacity .3s,transform .3s}
.a{position:relative;flex:none;width:44px;height:44px}
.av{width:44px;height:44px;border-radius:50%;display:grid;place-items:center;background:#5865f2 center/cover;
  color:#fff;font-size:15px;font-weight:700}
.g{position:absolute;right:-5px;bottom:-5px;width:22px;height:22px;border-radius:6px;display:grid;place-items:center;
  background:#5865f2 center/cover;color:#fff;box-shadow:0 0 0 2px #1b2130}
.g svg{width:13px;height:13px}
.tx{min-width:0;display:flex;flex-direction:column;gap:1px}
.l{color:#b5bac1;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.l b{color:#fff;font-weight:700}
.gn{font-size:15px;font-weight:700;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.p{font-size:12px;color:#b5bac1;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
@keyframes in{from{opacity:0;transform:translateX(24px)}}
@keyframes time{to{transform:scaleX(0)}}
</style></head>
<body oncontextmenu="return false"><div id="list"></div>
<script>
const PAD='<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M6 11h4M8 9v4M15 12h.01M18 10h.01"/><path d="M17.3 5H6.7a4 4 0 0 0-4 3.6l-.7 6.6A2.6 2.6 0 0 0 6.5 17l1.8-2h7.4l1.8 2a2.6 2.6 0 0 0 4.5-1.8l-.7-6.6A4 4 0 0 0 17.3 5z"/></svg>';
const SCREEN='<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><rect x="2" y="4" width="20" height="13" rx="2"/><path d="M8 21h8M12 17v4"/></svg>';
const COLOR=/^#[0-9a-fA-F]{6}$/;
function img(u){return u&&/^data:image\//.test(u)?'url("'+u.split('"').join('')+'")':''}
function initials(n){return n.trim().split(/\s+/).slice(0,2).map(w=>w[0]||'').join('').toUpperCase()||'?'}
function el(tag,cls,text){const e=document.createElement(tag);if(cls)e.className=cls;if(text!=null)e.textContent=text;return e}
function card(t){
  const d=el('div','t');if(COLOR.test(t.gameColor||''))d.style.setProperty('--c',t.gameColor);
  const a=el('span','a'),av=el('span','av');
  if(img(t.avatar))av.style.backgroundImage=img(t.avatar);else av.textContent=initials(t.name);
  if(COLOR.test(t.color||''))av.style.backgroundColor=t.color;
  const g=el('span','g');
  if(COLOR.test(t.gameColor||''))g.style.backgroundColor=t.gameColor;
  if(img(t.gameIcon))g.style.backgroundImage=img(t.gameIcon);else g.innerHTML=t.live?SCREEN:PAD;
  a.append(av,g);
  const tx=el('span','tx'),l=el('span','l');l.append(el('b',null,t.name),' iniciou');
  tx.append(l,el('span','gn',t.game));
  if(t.place)tx.append(el('span','p',t.place));
  d.append(a,tx);
  return d;
}
const shown=new Map();
window.render=function(list){
  const keep=new Set(list.map(t=>t.key));
  for(const [k,e] of shown)if(!keep.has(k)){shown.delete(k);e.classList.add('out');setTimeout(()=>e.remove(),320)}
  const box=document.getElementById('list');
  for(const t of list)if(!shown.has(t.key)){const e=card(t);shown.set(t.key,e);box.append(e)}
};
</script></body></html>"##;

fn toast_page() -> String {
    TOAST_PAGE.replace("__MS__", &TOAST_MS.to_string())
}

fn setting_file<R: Runtime>(app: &AppHandle<R>) -> Option<PathBuf> {
    app.path().app_config_dir().ok().map(|dir| dir.join("overlay.txt"))
}

pub fn enabled() -> bool {
    ENABLED.load(Ordering::Relaxed)
}

pub fn settings() -> Settings {
    Settings { enabled: enabled(), size: SIZE.load(Ordering::Relaxed), position: Position::load() }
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
    Settings { enabled, size, position }
}

pub fn load_setting<R: Runtime>(app: &AppHandle<R>) {
    let saved = setting_file(app).and_then(|f| std::fs::read_to_string(f).ok());
    let s = parse_setting(saved.as_deref().unwrap_or(""));
    ENABLED.store(s.enabled, Ordering::Relaxed);
    SIZE.store(s.size, Ordering::Relaxed);
    POSITION.store(s.position as u8, Ordering::Relaxed);
}

/// Aplica e grava (das configurações ou da bandeja). Devolve o que ficou valendo.
pub fn apply<R: Runtime>(app: &AppHandle<R>, wanted: Settings) -> Settings {
    let s = Settings { enabled: wanted.enabled, size: snap_size(wanted.size), position: wanted.position };
    let resized = SIZE.swap(s.size, Ordering::Relaxed) != s.size;
    ENABLED.store(s.enabled, Ordering::Relaxed);
    // A próxima leitura do jogo (até 1,5 s) já posiciona no lugar novo.
    POSITION.store(s.position as u8, Ordering::Relaxed);
    if resized {
        resize(app);
    }
    push(app);
    if let Some(item) = app.try_state::<TrayItem<R>>() {
        let _ = item.0.set_checked(s.enabled);
    }
    if let Some(file) = setting_file(app) {
        if let Some(dir) = file.parent() {
            let _ = std::fs::create_dir_all(dir);
        }
        let _ = std::fs::write(file, format!("{} {} {}", if s.enabled { "on" } else { "off" }, s.size, s.position.name()));
    }
    s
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
    *CALL.lock().unwrap_or_else(|e| e.into_inner()) = call;
    if ROWS.swap(rows, Ordering::Relaxed) != rows {
        resize(&app);
    }
    push(&app);
}

/// Manda o estado atual para a página da bolinha.
fn push<R: Runtime>(app: &AppHandle<R>) {
    let Some(window) = app.get_webview_window(LABEL) else { return };
    let call = CALL.lock().unwrap_or_else(|e| e.into_inner()).clone();
    let json = serde_json::to_string(&call).unwrap_or_else(|_| "null".into());
    let size = SIZE.load(Ordering::Relaxed);
    let right = matches!(Position::load(), Position::TopRight | Position::Right | Position::BottomRight);
    let _ = window.eval(format!("window.render&&window.render({json},{right},{size})"));
}

#[tauri::command]
pub fn set_overlay_settings<R: Runtime>(app: AppHandle<R>, settings: Settings) -> Settings {
    apply(&app, settings)
}

fn window_side(size: u32) -> f64 {
    f64::from(size + 2 * MARGIN)
}

/// Janela: só o ícone (fora de chamada) ou só a lista da chamada (`rows` linhas).
fn window_size(size: u32, rows: u32) -> (f64, f64) {
    let side = size + 2 * MARGIN;
    if rows == 0 {
        return (f64::from(side), f64::from(side));
    }
    // Em chamada o ícone some: a janela é só a lista.
    (f64::from(LIST_WIDTH), f64::from(2 * MARGIN + rows * ROW))
}

/// Mínimo e máximo iguais ao tamanho: sem eles o Windows alarga a janela para 136 px.
fn resize<R: Runtime>(app: &AppHandle<R>) {
    let Some(window) = app.get_webview_window(LABEL) else { return };
    let (w, h) = window_size(SIZE.load(Ordering::Relaxed), ROWS.load(Ordering::Relaxed));
    let side = LogicalSize::new(w, h);
    // Abre o mínimo e o máximo antes, para poder crescer ou encolher; depois trava de novo.
    let _ = window.set_min_size(None::<LogicalSize<f64>>);
    let _ = window.set_max_size(Some(LogicalSize::new(1000.0, 1000.0)));
    let _ = window.set_min_size(Some(side));
    let _ = window.set_size(side);
    let _ = window.set_max_size(Some(side));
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
    BUBBLE_HWND.store(hwnd.0 as isize, Ordering::Relaxed);

    // Avisos por cima do jogo ("Fulano iniciou tal jogo"). Sem eles, o ícone continua funcionando.
    let toast = passive_window(app, TOAST_LABEL, "/toast", "Concord: avisos", f64::from(TOAST_WIDTH), f64::from(TOAST_HEIGHT), browser_args)
        .on_page_load(|window, payload| {
            if payload.event() == PageLoadEvent::Finished {
                render_toasts(window.app_handle());
            }
        })
        .build()
        .and_then(|w| make_passive(&w));
    match toast {
        Ok(toast) => TOAST_HWND.store(toast.0 as isize, Ordering::Relaxed),
        Err(err) => eprintln!("avisos por cima do jogo desativados: {err}"),
    }
    #[cfg(debug_assertions)]
    demo_toasts(app);

    // O HWND não é Send; o número dele é.
    let raw = hwnd.0 as isize;
    std::thread::Builder::new()
        .name("concord-overlay".into())
        .spawn(move || watch(HWND(raw as *mut _)))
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
        .on_navigation(|url| {
            url.scheme() == SCHEME || url.host_str().is_some_and(|h| h == format!("{SCHEME}.localhost"))
        })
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

fn watch(bubble: HWND) {
    let mut streak = 0u8;
    let mut shown = false;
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
        let game = if demo { monitor_of(unsafe { GetDesktopWindow() }) } else { found.filter(|f| f.fullscreen && enabled()).map(|f| f.monitor) };
        let screen = match game {
            Some(monitor) => {
                // Só depois de ~3 s no jogo (não pisca ao trocar de janela).
                streak = streak.saturating_add(1);
                if streak >= 2 {
                    show(bubble, &monitor);
                    shown = true;
                    Some(monitor)
                } else {
                    None
                }
            }
            None => {
                streak = 0;
                if shown {
                    hide(bubble);
                    shown = false;
                }
                None
            }
        };
        // Os avisos aparecem só onde o ícone aparece (e acompanham o jogo, ou somem com ele).
        *SCREEN.lock().unwrap_or_else(|e| e.into_inner()) = screen;
        place_toasts();
    }
}

/// No lugar escolhido do monitor do jogo. Repetido a cada leitura para continuar por cima de jogos
/// que também ficam "sempre no topo" (e para acompanhar mudança de posição nas configurações).
fn show(bubble: HWND, monitor: &RECT) {
    ensure_passive(bubble);
    unsafe {
        // O tamanho muda nas configurações: lê o atual.
        let mut rect = RECT::default();
        let _ = GetWindowRect(bubble, &mut rect);
        let (x, y) = Position::load().place(monitor, rect.right - rect.left, rect.bottom - rect.top);
        let _ = SetWindowPos(bubble, Some(HWND_TOPMOST), x, y, 0, 0, SWP_NOSIZE | SWP_NOACTIVATE | SWP_SHOWWINDOW | SWP_ASYNCWINDOWPOS);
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

fn monitor_of(hwnd: HWND) -> Option<RECT> {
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
        assert_eq!(parse_setting(""), Settings { enabled: true, size: 48, position: left });
        assert_eq!(parse_setting("off"), Settings { enabled: false, size: 48, position: left });
        assert_eq!(parse_setting("on 72"), Settings { enabled: true, size: 72, position: left });
        assert_eq!(parse_setting("off 24 bottom-right\n"), Settings { enabled: false, size: 24, position: Position::BottomRight });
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
    fn posicoes_no_monitor() {
        // 2º monitor, ícone de 56 px (48 + folga)
        let m = rect(1920, 0, 3840, 1080);
        let at = |p: Position| p.place(&m, 56, 56);
        assert_eq!(at(Position::TopLeft), (1932, 12));
        assert_eq!(at(Position::Top), (2852, 12));
        assert_eq!(at(Position::TopRight), (3772, 12));
        assert_eq!(at(Position::Left), (1932, 512));
        assert_eq!(at(Position::Right), (3772, 512));
        assert_eq!(at(Position::BottomLeft), (1932, 1012));
        assert_eq!(at(Position::Bottom), (2852, 1012));
        assert_eq!(at(Position::BottomRight), (3772, 1012));
    }

    #[test]
    fn avisos_no_canto_de_baixo_a_direita() {
        let m = rect(1920, 0, 3840, 1080);
        // janela de 356 × 242: encostada no canto, com a folga da borda
        assert_eq!(toast_place(&m, 356, 242, 0), (3472, 826));
        // ícone de 56 px no mesmo canto: os avisos sobem a altura dele
        assert_eq!(toast_place(&m, 356, 242, 56), (3472, 770));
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
