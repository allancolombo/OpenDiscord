//! Placar do CS2 pela Game State Integration (GSI), a integração oficial da Valve.
//!
//! O CS2 lê, ao abrir, os arquivos `gamestate_integration_*.cfg` da pasta `game/csgo/cfg` e manda o
//! estado da partida (JSON, por HTTP POST) para o endereço de cada um. O app grava o dele
//! (`gamestate_integration_concord.cfg`) em toda biblioteca da Steam que tem o CS2 e escuta em
//! 127.0.0.1. É o mesmo caminho dos overlays de transmissão e das luzes RGB: nada de memória do jogo.
//!
//! Para quem está jogando, o CS2 só manda os dados da própria pessoa (os outros nove jogadores só
//! chegam para quem assiste a partida). Quando ela morre e passa a assistir um colega, o bloco
//! `player` vira o do colega: por isso guardamos os números dela à parte (`mine`).

use serde::Serialize;
use serde_json::Value;
use std::io::{Read, Write};
use std::net::{TcpListener, TcpStream};
use std::path::{Path, PathBuf};
use std::sync::{Mutex, OnceLock};
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};

/// Porta fixa: o CS2 aberto continua mandando para a porta do arquivo que leu ao abrir.
const PORT: u16 = 47_351;
const CFG_NAME: &str = "gamestate_integration_concord.cfg";
/// O CS2 manda pelo menos a cada 10 s (heartbeat); sem notícia por mais que isto, o jogo fechou.
const STALE: Duration = Duration::from_secs(40);
/// Pedido maior que isto não é do CS2.
const MAX_BODY: usize = 1 << 20;

#[derive(Serialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Cs2Match {
    /// MENU, WARMUP (aquecimento), LIVE (inclui o intervalo) ou GAMEOVER.
    pub state: String,
    /// Mapa como o jogo chama ("de_mirage"), vazio no menu.
    pub map: String,
    /// Modo como o jogo chama ("competitive", "casual", "scrimcomp2v2"...), vazio no menu.
    pub mode: String,
    /// Lado da pessoa: "CT", "T" ou vazio (menu ou espectador).
    pub team: String,
    pub ct: i64,
    pub t: i64,
    /// Quem venceu cada rodada, em ordem: "C" (contra-terroristas) ou "T".
    pub rounds: String,
    /// Fase da rodada: freezetime, live, over ou vazio.
    pub round_phase: String,
    /// Bomba na rodada: planted, exploded, defused ou vazio.
    pub bomb: String,
    pub kills: i64,
    pub deaths: i64,
    pub assists: i64,
    pub mvps: i64,
    pub score: i64,
    /// Vida, colete, dinheiro e abates na rodada da própria pessoa; -1 quando ela está assistindo outro.
    pub health: i64,
    pub armor: i64,
    pub money: i64,
    pub round_kills: i64,
    /// Arma na mão sem o "weapon_" ("ak47"), vazio se não souber.
    pub weapon: String,
    /// Nome da pessoa no jogo.
    pub name: String,
    /// Última partida terminada (desde que o app abriu).
    pub last: Option<Cs2Last>,
}

#[derive(Serialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Cs2Last {
    /// None = empate.
    pub won: Option<bool>,
    pub ally: i64,
    pub enemy: i64,
    pub kills: i64,
    pub deaths: i64,
    pub assists: i64,
    pub mvps: i64,
    pub map: String,
    pub mode: String,
    /// Fim da partida (ms desde 1970).
    pub ended_at: i64,
}

#[derive(Default)]
struct Gsi {
    token: String,
    /// Último estado recebido e quando chegou.
    state: Option<(Instant, Value)>,
    /// Último bloco `player` que era da própria pessoa, na partida atual.
    mine: Option<Value>,
    /// Mapa da partida a que `mine` pertence.
    mine_map: String,
    last: Option<Cs2Last>,
    /// A partida atual já virou `last` (o fim de jogo chega várias vezes).
    over: bool,
}

fn gsi() -> &'static Mutex<Gsi> {
    static GSI: OnceLock<Mutex<Gsi>> = OnceLock::new();
    GSI.get_or_init(|| Mutex::new(Gsi::default()))
}

fn text(v: Option<&Value>) -> String {
    v.and_then(Value::as_str).unwrap_or_default().to_string()
}

fn num(v: Option<&Value>) -> i64 {
    v.and_then(Value::as_i64).unwrap_or(0)
}

fn now_ms() -> i64 {
    SystemTime::now().duration_since(UNIX_EPOCH).map(|d| d.as_millis() as i64).unwrap_or(0)
}

/// O bloco `player` é da própria pessoa (e não de quem ela está assistindo)?
fn own_player(v: &Value) -> Option<&Value> {
    let me = v.pointer("/provider/steamid").and_then(Value::as_str)?;
    let player = v.get("player")?;
    (player.get("steamid").and_then(Value::as_str) == Some(me)).then_some(player)
}

/// Vencedor de cada rodada ("C" ou "T"), na ordem das rodadas.
fn round_winners(map: &Value) -> String {
    let Some(wins) = map.get("round_wins").and_then(Value::as_object) else {
        return String::new();
    };
    let mut list: Vec<(u32, char)> = wins
        .iter()
        .filter_map(|(k, v)| {
            let round = k.parse::<u32>().ok()?;
            let w = v.as_str()?;
            let side = if w.starts_with("ct_") { 'C' } else if w.starts_with("t_") { 'T' } else { return None };
            Some((round, side))
        })
        .collect();
    list.sort_by_key(|(r, _)| *r);
    list.into_iter().map(|(_, s)| s).take(40).collect()
}

/// Placar do lado da pessoa e do outro.
fn sides(map: &Value, team: &str) -> (i64, i64) {
    let ct = num(map.pointer("/team_ct/score"));
    let t = num(map.pointer("/team_t/score"));
    if team == "T" { (t, ct) } else { (ct, t) }
}

/// Guarda um estado novo do CS2.
fn ingest(g: &mut Gsi, v: Value) {
    let map = v.get("map").cloned();
    let map_name = map.as_ref().map(|m| text(m.get("name"))).unwrap_or_default();
    if map_name.is_empty() || map_name != g.mine_map {
        // Menu ou outra partida: os números da anterior não valem mais.
        g.mine = None;
        g.mine_map = map_name.clone();
    }
    if let Some(p) = own_player(&v) {
        if !map_name.is_empty() {
            g.mine = Some(p.clone());
        }
    }
    let phase = map.as_ref().map(|m| text(m.get("phase"))).unwrap_or_default();
    if phase == "gameover" {
        if !g.over {
            if let (Some(m), Some(p)) = (map.as_ref(), g.mine.as_ref()) {
                let team = text(p.get("team"));
                let (ally, enemy) = sides(m, &team);
                let stats = p.get("match_stats");
                g.last = Some(Cs2Last {
                    won: if ally == enemy || team.is_empty() { None } else { Some(ally > enemy) },
                    ally,
                    enemy,
                    kills: num(stats.and_then(|s| s.get("kills"))),
                    deaths: num(stats.and_then(|s| s.get("deaths"))),
                    assists: num(stats.and_then(|s| s.get("assists"))),
                    mvps: num(stats.and_then(|s| s.get("mvps"))),
                    map: map_name.clone(),
                    mode: text(m.get("mode")),
                    ended_at: now_ms(),
                });
            }
            g.over = true;
        }
    } else {
        g.over = false;
    }
    g.state = Some((Instant::now(), v));
}

/// Placar para a página, a partir do último estado.
fn build(v: &Value, mine: Option<&Value>, last: Option<Cs2Last>) -> Cs2Match {
    let map = v.get("map");
    let state = match map.map(|m| text(m.get("phase"))).as_deref() {
        None => "MENU",
        Some("warmup") => "WARMUP",
        Some("gameover") => "GAMEOVER",
        Some(_) => "LIVE",
    };
    let own = own_player(v);
    let me = if map.is_some() { own.or(mine) } else { None };
    let team = me.map(|p| text(p.get("team"))).filter(|t| t == "CT" || t == "T").unwrap_or_default();
    let stats = me.and_then(|p| p.get("match_stats"));
    // Vida, dinheiro e arma só quando o bloco é dela agora (morta, ela assiste outro jogador).
    let live = own.filter(|_| map.is_some());
    let st = live.and_then(|p| p.get("state"));
    let weapon = live
        .and_then(|p| p.get("weapons"))
        .and_then(Value::as_object)
        .and_then(|ws| ws.values().find(|w| w.get("state").and_then(Value::as_str) == Some("active")))
        .map(|w| text(w.get("name")).trim_start_matches("weapon_").to_string())
        .unwrap_or_default();
    let round = v.get("round");
    Cs2Match {
        state: state.into(),
        map: map.map(|m| text(m.get("name"))).unwrap_or_default(),
        mode: map.map(|m| text(m.get("mode"))).unwrap_or_default(),
        team,
        ct: num(map.and_then(|m| m.pointer("/team_ct/score"))),
        t: num(map.and_then(|m| m.pointer("/team_t/score"))),
        rounds: map.map(round_winners).unwrap_or_default(),
        round_phase: text(round.and_then(|r| r.get("phase"))),
        bomb: text(round.and_then(|r| r.get("bomb"))),
        kills: num(stats.and_then(|s| s.get("kills"))),
        deaths: num(stats.and_then(|s| s.get("deaths"))),
        assists: num(stats.and_then(|s| s.get("assists"))),
        mvps: num(stats.and_then(|s| s.get("mvps"))),
        score: num(stats.and_then(|s| s.get("score"))),
        health: st.map_or(-1, |s| num(s.get("health"))),
        armor: st.map_or(-1, |s| num(s.get("armor"))),
        money: st.map_or(-1, |s| num(s.get("money"))),
        round_kills: st.map_or(-1, |s| num(s.get("round_kills"))),
        weapon,
        name: own.or(v.get("player")).map(|p| text(p.get("name"))).unwrap_or_default(),
        last,
    }
}

/// Placar do CS2 (None sem o CS2 aberto ou se ele ainda não mandou nada).
#[tauri::command]
pub fn cs2_match() -> Option<Cs2Match> {
    let g = gsi().lock().ok()?;
    let (at, v) = g.state.as_ref()?;
    if at.elapsed() > STALE {
        return None;
    }
    Some(build(v, g.mine.as_ref(), g.last.clone()))
}

// ---------------------------------------------------------------------------
// Arquivo de configuração na pasta do CS2
// ---------------------------------------------------------------------------

/// Pasta da Steam (registro), ou a pasta padrão.
fn steam_dir() -> PathBuf {
    use windows::core::HSTRING;
    use windows::Win32::Foundation::ERROR_SUCCESS;
    use windows::Win32::System::Registry::{RegGetValueW, HKEY_CURRENT_USER, RRF_RT_REG_SZ};
    let key = HSTRING::from(r"Software\Valve\Steam");
    let name = HSTRING::from("SteamPath");
    let mut buf = [0u16; 520];
    let mut len = (buf.len() * 2) as u32;
    let err = unsafe {
        RegGetValueW(HKEY_CURRENT_USER, &key, &name, RRF_RT_REG_SZ, None, Some(buf.as_mut_ptr().cast()), Some(&mut len))
    };
    if err == ERROR_SUCCESS {
        let chars = (len as usize / 2).saturating_sub(1).min(buf.len());
        let path = String::from_utf16_lossy(&buf[..chars]);
        if !path.trim().is_empty() {
            return PathBuf::from(path.trim());
        }
    }
    PathBuf::from(r"C:\Program Files (x86)\Steam")
}

/// Pastas das bibliotecas da Steam no `libraryfolders.vdf` (linhas `"path"  "D:\\SteamLibrary"`).
fn library_paths(vdf: &str) -> Vec<PathBuf> {
    vdf.lines()
        .filter_map(|line| {
            let mut parts = line.split('"').filter(|s| !s.trim().is_empty());
            (parts.next()? == "path").then(|| PathBuf::from(parts.next().unwrap_or_default().replace("\\\\", "\\")))
        })
        .filter(|p| !p.as_os_str().is_empty())
        .collect()
}

/// Pastas `cfg` do CS2 instalado em alguma biblioteca da Steam.
fn cfg_dirs() -> Vec<PathBuf> {
    let steam = steam_dir();
    let vdf = std::fs::read_to_string(steam.join(r"steamapps\libraryfolders.vdf")).unwrap_or_default();
    let mut libs = vec![steam];
    libs.extend(library_paths(&vdf));
    let mut out: Vec<PathBuf> = Vec::new();
    for lib in libs {
        let dir = lib.join(r"steamapps\common\Counter-Strike Global Offensive\game\csgo\cfg");
        if dir.is_dir() && !out.iter().any(|d| d.as_path() == dir.as_path()) {
            out.push(dir);
        }
    }
    out
}

/// Senha que já está num arquivo nosso (o CS2 aberto continua com a do arquivo que leu).
fn saved_token(dirs: &[PathBuf]) -> Option<String> {
    dirs.iter().find_map(|d| {
        let cfg = std::fs::read_to_string(d.join(CFG_NAME)).ok()?;
        let line = cfg.lines().find(|l| l.contains("\"token\""))?;
        let token = line.split('"').filter(|s| !s.trim().is_empty()).nth(1)?.to_string();
        (token.len() >= 16 && token.chars().all(|c| c.is_ascii_alphanumeric())).then_some(token)
    })
}

fn new_token() -> String {
    use std::hash::{BuildHasher, Hasher};
    let part = |salt: u64| {
        let mut h = std::collections::hash_map::RandomState::new().build_hasher();
        h.write_u64(salt);
        h.write_u128(SystemTime::now().duration_since(UNIX_EPOCH).map(|d| d.as_nanos()).unwrap_or(0));
        h.write_u32(std::process::id());
        h.finish()
    };
    format!("{:016x}{:016x}", part(1), part(2))
}

fn cfg_text(port: u16, token: &str) -> String {
    format!(
        "\"Concord\"\r\n{{\r\n\t\"uri\"\t\t\"http://127.0.0.1:{port}/\"\r\n\t\"timeout\"\t\"5.0\"\r\n\t\"buffer\"\t\"0.5\"\r\n\t\"throttle\"\t\"1.0\"\r\n\t\"heartbeat\"\t\"10.0\"\r\n\t\"auth\"\r\n\t{{\r\n\t\t\"token\"\t\"{token}\"\r\n\t}}\r\n\t\"data\"\r\n\t{{\r\n\t\t\"provider\"\t\"1\"\r\n\t\t\"map\"\t\t\"1\"\r\n\t\t\"map_round_wins\"\t\"1\"\r\n\t\t\"round\"\t\t\"1\"\r\n\t\t\"player_id\"\t\"1\"\r\n\t\t\"player_state\"\t\"1\"\r\n\t\t\"player_match_stats\"\t\"1\"\r\n\t\t\"player_weapons\"\t\"1\"\r\n\t}}\r\n}}\r\n"
    )
}

/// Grava o arquivo nas pastas do CS2 (só se mudou).
fn write_cfgs(dirs: &[PathBuf], port: u16, token: &str) {
    let text = cfg_text(port, token);
    for dir in dirs {
        let path: &Path = &dir.join(CFG_NAME);
        if std::fs::read_to_string(path).ok().as_deref() == Some(text.as_str()) {
            continue;
        }
        if let Err(err) = std::fs::write(path, &text) {
            eprintln!("[cs2] não deu para gravar {}: {err}", path.display());
        }
    }
}

// ---------------------------------------------------------------------------
// Servidor local que recebe o estado do CS2
// ---------------------------------------------------------------------------

fn find(hay: &[u8], needle: &[u8]) -> Option<usize> {
    hay.windows(needle.len()).position(|w| w == needle)
}

/// Lê os pedidos de uma conexão (o CS2 reaproveita a mesma) e responde 200 a cada um.
fn serve(mut s: TcpStream) {
    let _ = s.set_read_timeout(Some(Duration::from_secs(30)));
    let mut buf: Vec<u8> = Vec::new();
    let mut chunk = [0u8; 16 * 1024];
    loop {
        let head_end = loop {
            if let Some(i) = find(&buf, b"\r\n\r\n") {
                break i;
            }
            if buf.len() > 64 * 1024 {
                return;
            }
            match s.read(&mut chunk) {
                Ok(0) | Err(_) => return,
                Ok(n) => buf.extend_from_slice(&chunk[..n]),
            }
        };
        let head = String::from_utf8_lossy(&buf[..head_end]).to_string();
        let len = head
            .lines()
            .find_map(|l| {
                let (k, v) = l.split_once(':')?;
                if k.trim().eq_ignore_ascii_case("content-length") { v.trim().parse::<usize>().ok() } else { None }
            })
            .unwrap_or(0);
        if len > MAX_BODY {
            return;
        }
        let start = head_end + 4;
        while buf.len() < start + len {
            match s.read(&mut chunk) {
                Ok(0) | Err(_) => return,
                Ok(n) => buf.extend_from_slice(&chunk[..n]),
            }
        }
        let body: Vec<u8> = buf[start..start + len].to_vec();
        buf.drain(..start + len);
        if s.write_all(b"HTTP/1.1 200 OK\r\nContent-Length: 0\r\nConnection: keep-alive\r\n\r\n").is_err() {
            return;
        }
        if !head.starts_with("POST ") {
            continue;
        }
        let Ok(v) = serde_json::from_slice::<Value>(&body) else { continue };
        let Ok(mut g) = gsi().lock() else { return };
        // Só o CS2 sabe a senha do arquivo: outro programa (ou uma página) não mexe no placar.
        if v.pointer("/auth/token").and_then(Value::as_str) != Some(g.token.as_str()) {
            continue;
        }
        ingest(&mut g, v);
    }
}

/// Começa a escutar o CS2 e grava o arquivo da integração (numa thread; não atrasa a abertura).
pub fn start() {
    std::thread::spawn(|| {
        let dirs = cfg_dirs();
        if dirs.is_empty() {
            return; // CS2 não instalado (o app tenta de novo na próxima vez que abrir)
        }
        let listener = match TcpListener::bind(("127.0.0.1", PORT)) {
            Ok(l) => l,
            Err(err) => {
                eprintln!("[cs2] porta {PORT} ocupada: {err}");
                return;
            }
        };
        let token = saved_token(&dirs).unwrap_or_else(new_token);
        if let Ok(mut g) = gsi().lock() {
            g.token = token.clone();
        }
        write_cfgs(&dirs, PORT, &token);
        for stream in listener.incoming().flatten() {
            std::thread::spawn(move || serve(stream));
        }
    });
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    fn live() -> Value {
        json!({
            "provider": { "name": "Counter-Strike: Global Offensive", "appid": 730, "steamid": "111", "timestamp": 1 },
            "map": {
                "mode": "competitive", "name": "de_mirage", "phase": "live", "round": 13,
                "team_ct": { "score": 8 }, "team_t": { "score": 5 },
                "round_wins": { "2": "t_win_bomb", "1": "ct_win_elimination", "3": "ct_win_defuse" }
            },
            "round": { "phase": "live", "bomb": "planted" },
            "player": {
                "steamid": "111", "name": "Moita", "team": "T", "activity": "playing",
                "state": { "health": 72, "armor": 100, "money": 4750, "round_kills": 2 },
                "match_stats": { "kills": 21, "assists": 6, "deaths": 14, "mvps": 3, "score": 52 },
                "weapons": {
                    "weapon_0": { "name": "weapon_knife_t", "state": "holstered" },
                    "weapon_1": { "name": "weapon_ak47", "state": "active" }
                }
            }
        })
    }

    #[test]
    fn placar_da_propria_pessoa() {
        let m = build(&live(), None, None);
        assert_eq!(m.state, "LIVE");
        assert_eq!((m.map.as_str(), m.mode.as_str(), m.team.as_str()), ("de_mirage", "competitive", "T"));
        assert_eq!((m.ct, m.t), (8, 5));
        assert_eq!(m.rounds, "CTC");
        assert_eq!((m.kills, m.deaths, m.assists, m.mvps), (21, 14, 6, 3));
        assert_eq!((m.health, m.money, m.round_kills), (72, 4750, 2));
        assert_eq!(m.weapon, "ak47");
        assert_eq!(m.bomb, "planted");
        assert_eq!(m.name, "Moita");
    }

    #[test]
    fn morta_assistindo_um_colega_usa_os_numeros_dela() {
        let mut g = Gsi::default();
        ingest(&mut g, live());
        let mut v = live();
        v["player"] = json!({ "steamid": "222", "name": "Colega", "team": "T", "match_stats": { "kills": 1, "deaths": 1, "assists": 0, "mvps": 0 },
            "state": { "health": 100, "money": 800 } });
        ingest(&mut g, v.clone());
        let m = build(&v, g.mine.as_ref(), None);
        assert_eq!((m.kills, m.deaths, m.team.as_str()), (21, 14, "T"));
        assert_eq!((m.health, m.money), (-1, -1));
        assert_eq!(m.weapon, "");
    }

    #[test]
    fn fim_de_jogo_vira_ultima_partida_uma_vez() {
        let mut g = Gsi::default();
        ingest(&mut g, live());
        let mut over = live();
        over["map"]["phase"] = json!("gameover");
        over["map"]["team_t"]["score"] = json!(13);
        ingest(&mut g, over.clone());
        let first = g.last.clone().expect("última partida");
        assert_eq!((first.won, first.ally, first.enemy, first.kills), (Some(true), 13, 8, 21));
        ingest(&mut g, over);
        assert_eq!(g.last.as_ref().map(|l| l.ended_at), Some(first.ended_at));
        // No menu: sem mapa, sem números da partida, mas a última continua.
        let menu = json!({ "provider": { "steamid": "111" }, "player": { "steamid": "111", "name": "Moita", "activity": "menu" } });
        ingest(&mut g, menu.clone());
        let m = build(&menu, g.mine.as_ref(), g.last.clone());
        assert_eq!((m.state.as_str(), m.team.as_str(), m.kills), ("MENU", "", 0));
        assert!(m.last.is_some());
    }

    #[test]
    fn bibliotecas_da_steam() {
        let vdf = "\"libraryfolders\"\n{\n\t\"0\"\n\t{\n\t\t\"path\"\t\t\"C:\\\\Program Files (x86)\\\\Steam\"\n\t}\n\t\"1\"\n\t{\n\t\t\"path\"\t\t\"D:\\\\SteamLibrary\"\n\t\t\"label\"\t\t\"\"\n\t}\n}";
        assert_eq!(library_paths(vdf), vec![PathBuf::from(r"C:\Program Files (x86)\Steam"), PathBuf::from(r"D:\SteamLibrary")]);
    }

    #[test]
    fn arquivo_de_configuracao() {
        let text = cfg_text(PORT, "abc123abc123abc123");
        assert!(text.contains("\"uri\"\t\t\"http://127.0.0.1:47351/\""));
        assert!(text.contains("\"token\"\t\"abc123abc123abc123\""));
        assert!(text.contains("\"player_match_stats\"\t\"1\""));
    }
}
