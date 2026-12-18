//! Placar do League of Legends.
//!
//! Durante a partida: a Live Client Data API (oficial da Riot, sem senha) em
//! https://127.0.0.1:2999/liveclientdata/allgamedata traz campeão, K/D/A, farm, ouro, tempo e
//! os eventos (abates, torres, dragões). O elo e a fila vêm da API do cliente do LoL (LCU), com
//! porta e senha no `lockfile` da pasta do jogo, igual ao Valorant. Só lemos APIs: nada de memória.

use base64::Engine;
use serde::Serialize;
use serde_json::Value;
use std::collections::HashMap;
use std::sync::{Mutex, OnceLock};
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};

#[derive(Serialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct LolMatch {
    pub champion: String,
    pub level: i64,
    pub kills: i64,
    pub deaths: i64,
    pub assists: i64,
    /// Farm (tropas + monstros).
    pub cs: i64,
    pub gold: i64,
    /// Tempo de jogo em segundos.
    pub time: i64,
    pub ally_kills: i64,
    pub enemy_kills: i64,
    pub ally_towers: i64,
    pub enemy_towers: i64,
    pub ally_dragons: i64,
    pub enemy_dragons: i64,
    /// Fila ou modo em português ("Ranqueada Solo/Duo", "ARAM").
    pub mode: String,
    /// Elo da Solo/Duo ("Ouro II · 54 PdL"), vazio sem ranque ou sem o cliente.
    pub rank: String,
    /// Os jogadores da partida, aliados primeiro.
    pub players: Vec<LolPlayer>,
    /// Última partida terminada (evento GameEnd ou histórico do cliente).
    pub last: Option<LolLast>,
}

#[derive(Serialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct LolLast {
    /// None = empate, remake ou resultado desconhecido.
    pub won: Option<bool>,
    pub champion: String,
    pub kills: i64,
    pub deaths: i64,
    pub assists: i64,
    pub mode: String,
    /// Fim da partida (ms desde 1970).
    pub ended_at: i64,
}

#[derive(Serialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct LolPlayer {
    /// Riot ID ("Nome#BR1").
    pub name: String,
    pub champion: String,
    pub level: i64,
    pub kills: i64,
    pub deaths: i64,
    pub assists: i64,
    pub cs: i64,
    /// Mesmo time que eu.
    pub ally: bool,
    pub me: bool,
    /// Elo da Solo/Duo, vazio sem ranque ou sem o cliente.
    pub rank: String,
    /// Usado só aqui para achar o elo (a Live Client Data às vezes traz).
    #[serde(skip)]
    pub puuid: String,
}

fn agent() -> Option<ureq::Agent> {
    let tls = native_tls::TlsConnector::builder()
        .danger_accept_invalid_certs(true)
        .danger_accept_invalid_hostnames(true)
        .build()
        .ok()?;
    Some(ureq::AgentBuilder::new().tls_connector(std::sync::Arc::new(tls)).timeout(Duration::from_secs(2)).build())
}

fn json(req: ureq::Request) -> Option<Value> {
    req.call().ok()?.into_json().ok()
}

/// Porta e senha do cliente do LoL. A pasta vem do RiotClientInstalls.json (instalação fora do
/// padrão) ou do caminho padrão.
fn lockfile() -> Option<(u16, String)> {
    let mut dirs = vec!["C:/Riot Games/League of Legends/".to_string()];
    if let Ok(text) = std::fs::read_to_string(r"C:\ProgramData\Riot Games\RiotClientInstalls.json") {
        if let Ok(v) = serde_json::from_str::<Value>(&text) {
            if let Some(map) = v.get("associated_client").and_then(Value::as_object) {
                dirs.extend(map.keys().filter(|k| k.to_lowercase().contains("league of legends")).cloned());
            }
        }
    }
    dirs.iter().find_map(|d| {
        let text = std::fs::read_to_string(format!("{}/lockfile", d.trim_end_matches(['/', '\\']))).ok()?;
        let parts: Vec<&str> = text.trim().split(':').collect();
        if parts.len() < 5 {
            return None;
        }
        Some((parts[2].parse().ok()?, parts[3].to_string()))
    })
}

fn tier_name(tier: &str) -> &'static str {
    match tier {
        "IRON" => "Ferro",
        "BRONZE" => "Bronze",
        "SILVER" => "Prata",
        "GOLD" => "Ouro",
        "PLATINUM" => "Platina",
        "EMERALD" => "Esmeralda",
        "DIAMOND" => "Diamante",
        "MASTER" => "Mestre",
        "GRANDMASTER" => "Grão-Mestre",
        "CHALLENGER" => "Desafiante",
        _ => "",
    }
}

fn queue_name(id: i64) -> &'static str {
    match id {
        420 => "Ranqueada Solo/Duo",
        440 => "Ranqueada Flex",
        400 | 430 => "Normal",
        490 => "Partida rápida",
        450 => "ARAM",
        1700 | 1710 => "Arena",
        900 | 1010 | 1900 => "URF",
        830 | 840 | 850 | 870 | 880 | 890 => "Contra IA",
        0 => "Personalizada",
        _ => "",
    }
}

fn mode_name(mode: &str) -> &'static str {
    match mode {
        "CLASSIC" => "Summoner's Rift",
        "ARAM" => "ARAM",
        "CHERRY" => "Arena",
        "URF" | "ARURF" => "URF",
        "PRACTICETOOL" => "Treino",
        "TUTORIAL" => "Tutorial",
        _ => "",
    }
}

/// Elo da Solo/Duo a partir de uma entrada de `queueMap` ("Ouro II · 54 PdL").
fn format_rank(q: &Value) -> String {
    let tier = tier_name(q.get("tier").and_then(Value::as_str).unwrap_or(""));
    let div = q.get("division").and_then(Value::as_str).unwrap_or("");
    let lp = q.get("leaguePoints").and_then(Value::as_i64).unwrap_or(0);
    match tier {
        "" => String::new(),
        // Mestre para cima não tem divisão.
        "Mestre" | "Grão-Mestre" | "Desafiante" => format!("{tier} · {lp} PdL"),
        _ if div.is_empty() || div == "NA" => tier.to_string(),
        _ => format!("{tier} {div} · {lp} PdL"),
    }
}

fn solo_rank(stats: &Value) -> String {
    stats.pointer("/queueMap/RANKED_SOLO_5x5").map(format_rank).unwrap_or_default()
}

/// Elo por puuid e puuid por Riot ID. O elo não muda durante a partida, então cada jogador é
/// buscado uma vez só (e não 10 vezes a cada 5 s). Nomes dos campeões por id, para o histórico.
static RANKS: Mutex<Option<HashMap<String, String>>> = Mutex::new(None);
static PUUIDS: Mutex<Option<HashMap<String, String>>> = Mutex::new(None);
static CHAMPIONS: Mutex<Option<HashMap<i64, String>>> = Mutex::new(None);

fn now_ms() -> i64 {
    SystemTime::now().duration_since(UNIX_EPOCH).map(|d| d.as_millis() as i64).unwrap_or(0)
}

/// Modos que não contam nas vitórias e derrotas (Ferramenta de Treino, tutorial e Arena).
fn is_excluded_mode(mode: &str) -> bool {
    let m = mode.to_ascii_uppercase();
    m == "PRACTICETOOL" || m == "CHERRY" || m.starts_with("TUTORIAL")
}

/// Lista de eventos do `/liveclientdata/eventdata` (`Events`) ou do `allgamedata` (`events.Events`).
fn events_array(v: &Value) -> Option<&[Value]> {
    v.get("Events")
        .or_else(|| v.pointer("/events/Events"))
        .and_then(Value::as_array)
        .map(Vec::as_slice)
}

/// Lê o evento `GameEnd` de um JSON de eventos (ou `allgamedata`).
/// Devolve `None` se ainda não houve `GameEnd`; `Some((won, event_time))` se houve.
fn game_end_event(v: &Value) -> Option<(Option<bool>, f64)> {
    let ev = events_array(v)?
        .iter()
        .rev()
        .find(|e| e.get("EventName").and_then(Value::as_str) == Some("GameEnd"))?;
    let won = match ev.get("Result").and_then(Value::as_str) {
        Some("Win") => Some(true),
        Some("Lose" | "Loss") => Some(false),
        _ => None,
    };
    let time = ev.get("EventTime").and_then(Value::as_f64).unwrap_or(0.0);
    Some((won, time))
}

/// Extrai o `LolLast` do `allgamedata` quando há evento `GameEnd`.
/// Ignora espectador (sem `activePlayer`), Treino, tutorial, Arena e personalizada.
fn parse_game_end(all: &Value, session: Option<&Value>, ended_at: i64) -> Option<LolLast> {
    let (won, _) = game_end_event(all)?;
    let active = all.get("activePlayer").and_then(Value::as_object)?;
    let s = |v: &Value, k: &str| v.get(k).and_then(Value::as_str).unwrap_or("").to_string();
    let my_id = active.get("riotId").and_then(Value::as_str).unwrap_or("");
    let my_name = active.get("summonerName").and_then(Value::as_str).unwrap_or("");
    if my_id.is_empty() && my_name.is_empty() {
        return None;
    }
    let players = all.get("allPlayers")?.as_array()?;
    let me = players.iter().find(|p| {
        let id = s(p, "riotId");
        (!my_id.is_empty() && id == my_id)
            || (!my_name.is_empty() && (s(p, "summonerName") == my_name || id.split('#').next() == Some(my_name)))
    })?;
    let live_mode = all.pointer("/gameData/gameMode").and_then(Value::as_str).unwrap_or("");
    if is_excluded_mode(live_mode) {
        return None;
    }
    let mut queue_id: Option<i64> = None;
    let mut sess_mode = "";
    if let Some(sess) = session {
        if sess.pointer("/gameData/isCustomGame").and_then(Value::as_bool) == Some(true) {
            return None;
        }
        if let Some(id) = sess.pointer("/gameData/queue/id").and_then(Value::as_i64) {
            if id <= 0 {
                return None;
            }
            queue_id = Some(id);
        }
        sess_mode = sess
            .pointer("/gameData/queue/gameMode")
            .or_else(|| sess.pointer("/gameData/gameMode"))
            .and_then(Value::as_str)
            .unwrap_or("");
        if is_excluded_mode(sess_mode) {
            return None;
        }
    }
    let score = |k: &str| me.pointer(&format!("/scores/{k}")).and_then(Value::as_f64).unwrap_or(0.0) as i64;
    let queue = queue_id.map(queue_name).unwrap_or("");
    let raw_mode = if !live_mode.is_empty() { live_mode } else { sess_mode };
    let mode = if !queue.is_empty() { queue } else { mode_name(raw_mode) }.to_string();
    Some(LolLast {
        won,
        champion: s(me, "championName"),
        kills: score("kills"),
        deaths: score("deaths"),
        assists: score("assists"),
        mode,
        ended_at,
    })
}

/// Estado do fim da partida detectado pelo evento `GameEnd`.
#[derive(Default)]
struct GameEndState {
    last: Option<LolLast>,
    /// A partida atual já teve o `GameEnd` tratado (evita remarcar `ended_at` a cada leitura).
    recorded: bool,
    /// `EventTime` do último `GameEnd` tratado (para reconhecer partida nova se o tempo voltar).
    recorded_at_time: f64,
}

impl GameEndState {
    /// Porta 2999 parou de responder: libera para a próxima partida sem apagar o último resultado.
    fn on_disconnected(&mut self) {
        self.recorded = false;
        self.recorded_at_time = 0.0;
    }

    /// Confere se o JSON de eventos traz um `GameEnd` ainda não gravado para esta partida.
    fn needs_record(&mut self, events: &Value) -> bool {
        let Some((_, event_time)) = game_end_event(events) else {
            // Sem GameEnd: partida em andamento ou partida nova começou; mantém `last`.
            self.recorded = false;
            self.recorded_at_time = 0.0;
            return false;
        };
        if self.recorded && self.recorded_at_time > 30.0 && event_time + 5.0 < self.recorded_at_time {
            self.recorded = false;
        }
        !self.recorded
    }

    /// Grava o `GameEnd` a partir do `allgamedata` uma única vez por partida.
    fn ingest(&mut self, all: &Value, session: Option<&Value>, now_ms: i64) {
        let Some((_, event_time)) = game_end_event(all) else {
            self.recorded = false;
            self.recorded_at_time = 0.0;
            return;
        };
        if self.recorded && self.recorded_at_time > 30.0 && event_time + 5.0 < self.recorded_at_time {
            self.recorded = false;
        }
        if self.recorded {
            return;
        }
        self.recorded = true;
        self.recorded_at_time = event_time;
        if let Some(candidate) = parse_game_end(all, session, now_ms) {
            if self.last.as_ref().map_or(true, |prev| candidate.ended_at > prev.ended_at) {
                self.last = Some(candidate);
            }
        }
    }
}

static GAME_END: Mutex<GameEndState> = Mutex::new(GameEndState {
    last: None,
    recorded: false,
    recorded_at_time: 0.0,
});

/// Inicia uma vez só (sob demanda) a thread que escuta `/liveclientdata/eventdata` a cada 1 s
/// para não perder o `GameEnd` quando o jogador clica rápido em Continuar.
fn start_watcher() {
    static STARTED: OnceLock<()> = OnceLock::new();
    STARTED.get_or_init(|| {
        let _ = std::thread::Builder::new().name("lol-gameend".into()).spawn(watch_loop);
    });
}

fn watch_loop() {
    let Some(http) = agent() else { return };
    loop {
        let Some(events) = json(http.get("https://127.0.0.1:2999/liveclientdata/eventdata")) else {
            GAME_END.lock().unwrap_or_else(|e| e.into_inner()).on_disconnected();
            std::thread::sleep(Duration::from_secs(5));
            continue;
        };
        let should_read = GAME_END.lock().unwrap_or_else(|e| e.into_inner()).needs_record(&events);
        if should_read {
            if let Some(all) = json(http.get("https://127.0.0.1:2999/liveclientdata/allgamedata")) {
                let session = Lcu::open().and_then(|lcu| lcu.get(&http, "/lol-gameflow/v1/session"));
                GAME_END
                    .lock()
                    .unwrap_or_else(|e| e.into_inner())
                    .ingest(&all, session.as_ref(), now_ms());
            }
        }
        std::thread::sleep(Duration::from_secs(1));
    }
}

/// Escolhe a partida mais nova do histórico do LCU (funciona com a mais nova no começo ou no fim
/// da lista). Devolve também o `championId` caso falte `championName`.
fn parse_history_entry(hist: &Value) -> Option<(LolLast, Option<i64>)> {
    let list = hist
        .pointer("/games/games")
        .or_else(|| hist.get("games"))
        .and_then(Value::as_array)?;
    let game_end_ms = |g: &Value| -> Option<i64> {
        let created = g.get("gameCreation").and_then(Value::as_i64).filter(|&c| c > 0)?;
        let dur = g.get("gameDuration").and_then(Value::as_i64).unwrap_or(0).max(0);
        Some(created.saturating_add(dur.saturating_mul(1000)))
    };
    let (ended_at, g) = list
        .iter()
        .filter_map(|g| Some((game_end_ms(g)?, g)))
        .max_by_key(|(end, _)| *end)?;
    if g.get("endOfGameResult").and_then(Value::as_str) != Some("GameComplete") {
        return None;
    }
    let queue_id = g.get("queueId").and_then(Value::as_i64).unwrap_or(0);
    if queue_id <= 0 {
        return None;
    }
    let game_mode = g.get("gameMode").and_then(Value::as_str).unwrap_or("");
    if is_excluded_mode(game_mode) {
        return None;
    }
    let p = g.pointer("/participants/0")?;
    let won = p.pointer("/stats/win").and_then(Value::as_bool);
    let stat = |k: &str| p.pointer(&format!("/stats/{k}")).and_then(Value::as_i64).unwrap_or(0);
    let champion = p.get("championName").and_then(Value::as_str).unwrap_or("").to_string();
    let champ_id = p.get("championId").and_then(Value::as_i64);
    let q = queue_name(queue_id);
    let mode = if !q.is_empty() { q } else { mode_name(game_mode) }.to_string();
    Some((
        LolLast {
            won,
            champion,
            kills: stat("kills"),
            deaths: stat("deaths"),
            assists: stat("assists"),
            mode,
            ended_at,
        },
        champ_id,
    ))
}

#[cfg(test)]
fn parse_history(hist: &Value) -> Option<LolLast> {
    parse_history_entry(hist).map(|(last, _)| last)
}

/// Devolve o resultado mais novo (maior `ended_at`) entre o `GameEnd` e o histórico do LCU.
fn pick_newest(a: Option<LolLast>, b: Option<LolLast>) -> Option<LolLast> {
    match (a, b) {
        (Some(x), Some(y)) => Some(if x.ended_at >= y.ended_at { x } else { y }),
        (a, b) => a.or(b),
    }
}

/// Última partida do histórico do LCU (lida no máximo uma vez por minuto).
struct HistoryCache {
    at: Instant,
    last: Option<LolLast>,
}
static HISTORY: Mutex<Option<HistoryCache>> = Mutex::new(None);

/// Cliente do LoL aberto: porta e cabeçalho de autenticação.
struct Lcu {
    port: u16,
    auth: String,
}

impl Lcu {
    fn open() -> Option<Lcu> {
        let (port, password) = lockfile()?;
        let auth = format!("Basic {}", base64::engine::general_purpose::STANDARD.encode(format!("riot:{password}")));
        Some(Lcu { port, auth })
    }

    fn get(&self, http: &ureq::Agent, path: &str) -> Option<Value> {
        json(http.get(&format!("https://127.0.0.1:{}{path}", self.port)).set("Authorization", &self.auth))
    }
}

/// Elo e fila pelo cliente do LoL (se ele estiver aberto).
fn from_client(http: &ureq::Agent, lcu: Option<&Lcu>) -> (String, String, Option<Value>) {
    let Some(lcu) = lcu else { return (String::new(), String::new(), None) };
    let rank = lcu.get(http, "/lol-ranked/v1/current-ranked-stats").map(|r| solo_rank(&r)).unwrap_or_default();
    let session = lcu.get(http, "/lol-gameflow/v1/session");
    let queue = session
        .as_ref()
        .and_then(|s| s.pointer("/gameData/queue/id").and_then(Value::as_i64))
        .map(|id| queue_name(id).to_string())
        .unwrap_or_default();
    (rank, queue, session)
}

/// Puuid de um jogador: o que veio na Live Client Data, a sessão do cliente (times com nome) ou
/// a busca pelo Riot ID.
fn find_puuid(http: &ureq::Agent, lcu: &Lcu, session: Option<&Value>, p: &LolPlayer) -> Option<String> {
    if !p.puuid.is_empty() {
        return Some(p.puuid.clone());
    }
    if let Some(id) = PUUIDS.lock().unwrap_or_else(|e| e.into_inner()).as_ref().and_then(|m| m.get(&p.name)) {
        return Some(id.clone());
    }
    let (game, tag) = p.name.split_once('#').unwrap_or((p.name.as_str(), ""));
    let from_session = session.and_then(|s| {
        ["/gameData/teamOne", "/gameData/teamTwo"]
            .iter()
            .filter_map(|k| s.pointer(k).and_then(Value::as_array))
            .flatten()
            .find(|e| {
                let name = |k: &str| e.get(k).and_then(Value::as_str).unwrap_or("");
                (!game.is_empty() && (name("gameName") == game || name("summonerName") == game)) || (!p.name.is_empty() && name("summonerName") == p.name)
            })
            .and_then(|e| e.get("puuid").and_then(Value::as_str))
            .filter(|id| !id.is_empty())
            .map(str::to_string)
    });
    let id = from_session.or_else(|| {
        if game.is_empty() || tag.is_empty() {
            return None;
        }
        let q = |v: &str| v.replace('%', "%25").replace(' ', "%20").replace('&', "%26").replace('#', "%23").replace('+', "%2B");
        lcu.get(http, &format!("/lol-summoner/v1/alias/lookup?gameName={}&tagLine={}", q(game), q(tag)))
            .and_then(|v| v.get("puuid").and_then(Value::as_str).map(str::to_string))
            .filter(|id| !id.is_empty())
    })?;
    PUUIDS.lock().unwrap_or_else(|e| e.into_inner()).get_or_insert_with(HashMap::new).insert(p.name.clone(), id.clone());
    Some(id)
}

/// Elo de cada jogador (Riot ID -> elo), do cache ou do cliente.
fn player_ranks(http: &ureq::Agent, lcu: &Lcu, session: Option<&Value>, players: &[LolPlayer]) -> HashMap<String, String> {
    let mut out = HashMap::new();
    for p in players {
        let Some(puuid) = find_puuid(http, lcu, session, p) else { continue };
        let cached = RANKS.lock().unwrap_or_else(|e| e.into_inner()).as_ref().and_then(|m| m.get(&puuid).cloned());
        let rank = match cached {
            Some(r) => r,
            None => {
                let Some(stats) = lcu.get(http, &format!("/lol-ranked/v1/ranked-stats/{puuid}")) else { continue };
                let r = solo_rank(&stats);
                RANKS.lock().unwrap_or_else(|e| e.into_inner()).get_or_insert_with(HashMap::new).insert(puuid, r.clone());
                r
            }
        };
        out.insert(p.name.clone(), rank);
    }
    out
}

/// Preenche o elo de cada jogador pelo Riot ID. O meu vem do elo atual se faltar.
fn fill_ranks(m: &mut LolMatch, ranks: &HashMap<String, String>) {
    for p in &mut m.players {
        if let Some(r) = ranks.get(&p.name) {
            p.rank = r.clone();
        }
        if p.me && p.rank.is_empty() {
            p.rank = m.rank.clone();
        }
    }
}

/// Nome do campeão pelo id (buscado uma vez no cliente do LoL quando o histórico não traz o nome).
fn champion_name(http: &ureq::Agent, lcu: &Lcu, id: i64) -> Option<String> {
    if let Some(map) = CHAMPIONS.lock().unwrap_or_else(|e| e.into_inner()).as_ref() {
        return map.get(&id).cloned();
    }
    let list = lcu.get(http, "/lol-game-data/assets/v1/champion-summary.json")?;
    let map: HashMap<i64, String> = list
        .as_array()?
        .iter()
        .filter_map(|c| {
            let cid = c.get("id").and_then(Value::as_i64).filter(|&i| i > 0)?;
            let name = c.get("name").and_then(Value::as_str).filter(|n| !n.is_empty())?;
            Some((cid, name.to_string()))
        })
        .collect();
    if map.is_empty() {
        return None;
    }
    let out = map.get(&id).cloned();
    *CHAMPIONS.lock().unwrap_or_else(|e| e.into_inner()) = Some(map);
    out
}

/// Última partida completa do histórico do LCU, com cache de 1 minuto.
fn history_last(http: &ureq::Agent, lcu: &Lcu) -> Option<LolLast> {
    {
        let cache = HISTORY.lock().unwrap_or_else(|e| e.into_inner());
        if let Some(c) = cache.as_ref() {
            if c.at.elapsed() < Duration::from_secs(60) {
                return c.last.clone();
            }
        }
    }
    let fetched = lcu.get(http, "/lol-match-history/v1/products/lol/current-summoner/matches?begIndex=0&endIndex=1");
    let parsed = fetched.as_ref().map(|v| {
        parse_history_entry(v).map(|(mut last, champ_id)| {
            if last.champion.is_empty() {
                if let Some(id) = champ_id.filter(|&id| id > 0) {
                    if let Some(name) = champion_name(http, lcu, id) {
                        last.champion = name;
                    }
                }
            }
            last
        })
    });
    let mut cache = HISTORY.lock().unwrap_or_else(|e| e.into_inner());
    let last = match parsed {
        Some(v) => v,
        None => cache.as_ref().and_then(|c| c.last.clone()),
    };
    *cache = Some(HistoryCache { at: Instant::now(), last: last.clone() });
    last
}

fn read() -> Option<LolMatch> {
    let http = agent()?;
    let all = json(http.get("https://127.0.0.1:2999/liveclientdata/allgamedata"))?;
    let lcu = Lcu::open();
    let (rank, queue, session) = from_client(&http, lcu.as_ref());
    // Se esta leitura pegar o GameEnd antes da thread de 1 s, grava logo.
    let game_end_last = {
        let mut st = GAME_END.lock().unwrap_or_else(|e| e.into_inner());
        st.ingest(&all, session.as_ref(), now_ms());
        st.last.clone()
    };
    let mut m = parse(&all, rank, queue)?;
    let ranks = lcu.as_ref().map(|l| player_ranks(&http, l, session.as_ref(), &m.players)).unwrap_or_default();
    fill_ranks(&mut m, &ranks);
    let hist_last = lcu.as_ref().and_then(|l| history_last(&http, l));
    m.last = pick_newest(game_end_last, hist_last);
    Some(m)
}

fn parse(all: &Value, rank: String, queue: String) -> Option<LolMatch> {
    let active = all.get("activePlayer")?;
    let s = |v: &Value, k: &str| v.get(k).and_then(Value::as_str).unwrap_or("").to_string();
    let my_id = s(active, "riotId");
    let my_name = s(active, "summonerName");
    let players = all.get("allPlayers")?.as_array()?;
    let me = players.iter().find(|p| {
        let id = s(p, "riotId");
        (!my_id.is_empty() && id == my_id) || (!my_name.is_empty() && (s(p, "summonerName") == my_name || id.split('#').next() == Some(my_name.as_str())))
    })?;
    let team = s(me, "team");
    let score = |k: &str| me.pointer(&format!("/scores/{k}")).and_then(Value::as_f64).unwrap_or(0.0) as i64;
    // Placar dos times: soma dos abates de cada lado.
    let (mut ally_kills, mut enemy_kills) = (0, 0);
    // Nome de quem fez o evento -> time (torres e dragões também valem para tropas: "Minion_T100...").
    let mut team_of = std::collections::HashMap::new();
    for p in players {
        let k = p.pointer("/scores/kills").and_then(Value::as_f64).unwrap_or(0.0) as i64;
        if s(p, "team") == team { ally_kills += k } else { enemy_kills += k }
        for key in ["riotId", "summonerName", "riotIdGameName"] {
            let n = s(p, key);
            if !n.is_empty() {
                team_of.insert(n, s(p, "team"));
            }
        }
    }
    let side = |killer: &str| -> Option<bool> {
        if let Some(t) = team_of.get(killer) {
            return Some(*t == team);
        }
        // Tropas e torres: T100 = ORDER (azul), T200 = CHAOS (vermelho).
        let t = if killer.contains("T100") { "ORDER" } else if killer.contains("T200") { "CHAOS" } else { return None };
        Some(t == team)
    };
    let (mut at, mut et, mut ad, mut ed) = (0, 0, 0, 0);
    for e in all.pointer("/events/Events").and_then(Value::as_array).into_iter().flatten() {
        let killer = s(e, "KillerName");
        match (s(e, "EventName").as_str(), side(&killer)) {
            ("TurretKilled", Some(true)) => at += 1,
            ("TurretKilled", Some(false)) => et += 1,
            ("DragonKill", Some(true)) => ad += 1,
            ("DragonKill", Some(false)) => ed += 1,
            _ => {}
        }
    }
    // Lista dos jogadores: aliados primeiro, na ordem da API.
    let my_key = s(me, "riotId");
    let mut list: Vec<LolPlayer> = players
        .iter()
        .map(|p| {
            let sc = |k: &str| p.pointer(&format!("/scores/{k}")).and_then(Value::as_f64).unwrap_or(0.0) as i64;
            let name = Some(s(p, "riotId")).filter(|n| !n.is_empty()).unwrap_or_else(|| s(p, "summonerName"));
            LolPlayer {
                me: std::ptr::eq(p, me) || (!my_key.is_empty() && s(p, "riotId") == my_key),
                name,
                champion: s(p, "championName"),
                level: p.get("level").and_then(Value::as_i64).unwrap_or(0),
                kills: sc("kills"),
                deaths: sc("deaths"),
                assists: sc("assists"),
                cs: sc("creepScore"),
                ally: s(p, "team") == team,
                rank: String::new(),
                puuid: s(p, "puuid"),
            }
        })
        .collect();
    list.sort_by_key(|p| !p.ally);
    let data = all.get("gameData");
    let mode = if !queue.is_empty() { queue } else { mode_name(&data.map(|d| s(d, "gameMode")).unwrap_or_default()).to_string() };
    Some(LolMatch {
        champion: s(me, "championName"),
        level: me.get("level").and_then(Value::as_i64).unwrap_or(0),
        kills: score("kills"),
        deaths: score("deaths"),
        assists: score("assists"),
        cs: score("creepScore"),
        gold: active.get("currentGold").and_then(Value::as_f64).unwrap_or(0.0) as i64,
        time: data.and_then(|d| d.get("gameTime")).and_then(Value::as_f64).unwrap_or(0.0) as i64,
        ally_kills,
        enemy_kills,
        ally_towers: at,
        enemy_towers: et,
        ally_dragons: ad,
        enemy_dragons: ed,
        mode,
        rank,
        players: list,
        last: None,
    })
}

/// Partida do LoL de quem está neste PC (None fora de uma partida).
#[tauri::command]
pub async fn lol_match() -> Option<LolMatch> {
    start_watcher();
    tauri::async_runtime::spawn_blocking(read).await.ok().flatten()
}

#[cfg(test)]
mod tests {
    #[test]
    fn parse_partida() {
        // Formato da Live Client Data API (resumido).
        let all: serde_json::Value = serde_json::from_str(r#"{
          "activePlayer": {"riotId": "Eu#BR1", "summonerName": "Eu#BR1", "currentGold": 1234.5},
          "allPlayers": [
            {"riotId": "Eu#BR1", "summonerName": "Eu#BR1", "championName": "Jinx", "level": 12, "team": "ORDER",
             "scores": {"kills": 7, "deaths": 2, "assists": 9, "creepScore": 186}},
            {"riotId": "Amigo#BR1", "championName": "Thresh", "level": 10, "team": "ORDER", "scores": {"kills": 3, "deaths": 4, "assists": 12, "creepScore": 20}},
            {"riotId": "Outro#BR1", "championName": "Zed", "level": 13, "team": "CHAOS", "scores": {"kills": 6, "deaths": 5, "assists": 1, "creepScore": 170}}
          ],
          "events": {"Events": [
            {"EventName": "GameStart"},
            {"EventName": "TurretKilled", "KillerName": "Eu#BR1"},
            {"EventName": "TurretKilled", "KillerName": "Minion_T200L0S04N0006"},
            {"EventName": "DragonKill", "KillerName": "Amigo#BR1"},
            {"EventName": "DragonKill", "KillerName": "Outro#BR1"},
            {"EventName": "DragonKill", "KillerName": "Eu#BR1"}
          ]},
          "gameData": {"gameMode": "CLASSIC", "gameTime": 1453.7}
        }"#).unwrap();
        let m = super::parse(&all, "Ouro II · 54 PdL".into(), String::new()).unwrap();
        assert_eq!((m.champion.as_str(), m.level, m.kills, m.deaths, m.assists, m.cs), ("Jinx", 12, 7, 2, 9, 186));
        assert_eq!((m.ally_kills, m.enemy_kills), (10, 6));
        assert_eq!((m.ally_towers, m.enemy_towers, m.ally_dragons, m.enemy_dragons), (1, 1, 2, 1));
        assert_eq!((m.time, m.gold, m.mode.as_str()), (1453, 1234, "Summoner's Rift"));
        let names: Vec<_> = m.players.iter().map(|p| (p.name.as_str(), p.champion.as_str(), p.ally, p.me)).collect();
        assert_eq!(names, [("Eu#BR1", "Jinx", true, true), ("Amigo#BR1", "Thresh", true, false), ("Outro#BR1", "Zed", false, false)]);
        let amigo = &m.players[1];
        assert_eq!((amigo.level, amigo.kills, amigo.deaths, amigo.assists, amigo.cs), (10, 3, 4, 12, 20));
        // O elo vem depois, de um mapa por Riot ID; o meu cai no elo atual.
        let mut m = m;
        let ranks = std::collections::HashMap::from([("Outro#BR1".to_string(), "Prata I · 10 PdL".to_string())]);
        super::fill_ranks(&mut m, &ranks);
        let elos: Vec<_> = m.players.iter().map(|p| p.rank.as_str()).collect();
        assert_eq!(elos, ["Ouro II · 54 PdL", "", "Prata I · 10 PdL"]);
    }

    #[test]
    fn aliados_primeiro() {
        // Eu no time vermelho (CHAOS), e a API lista o azul primeiro.
        let all = serde_json::json!({
          "activePlayer": {"riotId": "Eu#BR1"},
          "allPlayers": [
            {"riotId": "A#1", "championName": "Ahri", "team": "ORDER", "puuid": "pa"},
            {"riotId": "Eu#BR1", "championName": "Lux", "team": "CHAOS"},
            {"riotId": "B#1", "championName": "Garen", "team": "ORDER"},
            {"riotId": "C#1", "championName": "Leona", "team": "CHAOS"}
          ]
        });
        let m = super::parse(&all, String::new(), String::new()).unwrap();
        let order: Vec<_> = m.players.iter().map(|p| (p.champion.as_str(), p.ally)).collect();
        assert_eq!(order, [("Lux", true), ("Leona", true), ("Ahri", false), ("Garen", false)]);
        assert_eq!(m.players[2].puuid, "pa");
        assert_eq!(m.players.iter().filter(|p| p.me).count(), 1);
    }

    #[test]
    fn formato_do_elo() {
        let q = |t: &str, d: &str, lp: i64| super::format_rank(&serde_json::json!({"tier": t, "division": d, "leaguePoints": lp}));
        assert_eq!(q("GOLD", "II", 54), "Ouro II · 54 PdL");
        assert_eq!(q("MASTER", "I", 120), "Mestre · 120 PdL");
        assert_eq!(q("", "NA", 0), "");
    }

    #[test]
    fn sem_partida() {
        assert!(super::parse(&serde_json::json!({}), String::new(), String::new()).is_none());
    }

    fn sample_all(game_mode: &str, events: serde_json::Value) -> serde_json::Value {
        serde_json::json!({
            "activePlayer": {"riotId": "Eu#BR1", "summonerName": "Eu#BR1"},
            "allPlayers": [
                {"riotId": "Eu#BR1", "championName": "Jinx", "team": "ORDER",
                 "scores": {"kills": 9, "deaths": 3, "assists": 11, "creepScore": 210}}
            ],
            "events": {"Events": events},
            "gameData": {"gameMode": game_mode, "gameTime": 1820.0}
        })
    }

    #[test]
    fn game_end_vitoria_derrota_e_sem_evento() {
        // Lê direto do formato /liveclientdata/eventdata (Win, Lose, Loss, desconhecido e sem GameEnd).
        assert_eq!(
            super::game_end_event(&serde_json::json!({"Events": [{"EventName": "GameEnd", "EventTime": 1500.0, "Result": "Win"}]})),
            Some((Some(true), 1500.0))
        );
        assert_eq!(
            super::game_end_event(&serde_json::json!({"Events": [{"EventName": "GameEnd", "EventTime": 1500.0, "Result": "Lose"}]})),
            Some((Some(false), 1500.0))
        );
        assert_eq!(
            super::game_end_event(&serde_json::json!({"Events": [{"EventName": "GameEnd", "EventTime": 1500.0, "Result": "Loss"}]})),
            Some((Some(false), 1500.0))
        );
        assert_eq!(
            super::game_end_event(&serde_json::json!({"Events": [{"EventName": "GameEnd", "EventTime": 1500.0, "Result": "Outro"}]})),
            Some((None, 1500.0))
        );
        assert_eq!(
            super::game_end_event(&serde_json::json!({"Events": [{"EventName": "GameStart", "EventTime": 0.02}]})),
            None
        );

        let session = serde_json::json!({"gameData": {"isCustomGame": false, "queue": {"id": 420, "gameMode": "CLASSIC"}}});
        let win = super::parse_game_end(
            &sample_all("CLASSIC", serde_json::json!([{"EventName": "GameEnd", "EventTime": 1820.0, "Result": "Win"}])),
            Some(&session),
            1_700_000_000_000,
        )
        .unwrap();
        assert_eq!(
            win,
            super::LolLast {
                won: Some(true),
                champion: "Jinx".into(),
                kills: 9,
                deaths: 3,
                assists: 11,
                mode: "Ranqueada Solo/Duo".into(),
                ended_at: 1_700_000_000_000,
            }
        );
        // Confere a serialização em camelCase (endedAt).
        let serialized = serde_json::to_value(&win).unwrap();
        assert_eq!(serialized.get("endedAt").and_then(serde_json::Value::as_i64), Some(1_700_000_000_000));

        let loss = super::parse_game_end(
            &sample_all("ARAM", serde_json::json!([{"EventName": "GameEnd", "EventTime": 900.0, "Result": "Loss"}])),
            None,
            1_700_000_001_000,
        )
        .unwrap();
        assert_eq!((loss.won, loss.mode.as_str()), (Some(false), "ARAM"));

        // Sem GameEnd -> None.
        assert!(super::parse_game_end(&sample_all("CLASSIC", serde_json::json!([{"EventName": "GameStart"}])), None, 10).is_none());
    }

    #[test]
    fn game_end_ignora_espectador_treino_tutorial_arena_e_personalizada() {
        let end = serde_json::json!([{"EventName": "GameEnd", "EventTime": 1200.0, "Result": "Win"}]);
        // Espectador: sem activePlayer.
        let mut spec = sample_all("CLASSIC", end.clone());
        spec.as_object_mut().unwrap().remove("activePlayer");
        assert!(super::parse_game_end(&spec, None, 100).is_none());

        // Ferramenta de Treino, tutorial e Arena.
        for mode in ["PRACTICETOOL", "TUTORIAL", "TUTORIAL_MODULE_1", "CHERRY"] {
            assert!(super::parse_game_end(&sample_all(mode, end.clone()), None, 100).is_none(), "modo {mode}");
        }

        // Personalizada na sessão do LCU (isCustomGame, fila 0 ou -1).
        let ok = sample_all("CLASSIC", end);
        assert!(super::parse_game_end(&ok, Some(&serde_json::json!({"gameData": {"isCustomGame": true, "queue": {"id": 420}}})), 100).is_none());
        assert!(super::parse_game_end(&ok, Some(&serde_json::json!({"gameData": {"isCustomGame": false, "queue": {"id": 0}}})), 100).is_none());
        assert!(super::parse_game_end(&ok, Some(&serde_json::json!({"gameData": {"isCustomGame": false, "queue": {"id": -1}}})), 100).is_none());
    }

    #[test]
    fn game_end_marca_uma_vez_por_partida_e_nao_apaga_ao_comecar_nova() {
        let mut st = super::GameEndState::default();
        let end1 = sample_all("CLASSIC", serde_json::json!([{"EventName": "GameEnd", "EventTime": 1800.0, "Result": "Win"}]));
        st.ingest(&end1, None, 10_000);
        assert_eq!(st.last.as_ref().map(|l| (l.won, l.ended_at)), Some((Some(true), 10_000)));
        // Nova leitura da mesma partida não troca ended_at.
        st.ingest(&end1, None, 15_000);
        assert_eq!(st.last.as_ref().map(|l| l.ended_at), Some(10_000));
        // Nova partida sem GameEnd não apaga o resultado anterior.
        let live2 = sample_all("CLASSIC", serde_json::json!([{"EventName": "GameStart", "EventTime": 1.0}]));
        assert!(!st.needs_record(&live2));
        assert_eq!(st.last.as_ref().map(|l| l.ended_at), Some(10_000));
        // Quando a nova partida acaba, substitui pelo resultado mais novo.
        let end2 = sample_all("ARAM", serde_json::json!([{"EventName": "GameEnd", "EventTime": 900.0, "Result": "Lose"}]));
        assert!(st.needs_record(&end2));
        st.ingest(&end2, None, 50_000);
        assert_eq!(st.last.as_ref().map(|l| (l.won, l.mode.as_str(), l.ended_at)), Some((Some(false), "ARAM", 50_000)));
    }

    fn hist_game(created: i64, duration: i64, queue_id: i64, mode: &str, result: &str, win: bool) -> serde_json::Value {
        serde_json::json!({
            "gameId": created,
            "gameCreation": created,
            "gameDuration": duration,
            "queueId": queue_id,
            "gameMode": mode,
            "endOfGameResult": result,
            "participants": [{"championName": "Ahri", "stats": {"win": win, "kills": 5, "deaths": 1, "assists": 7}}]
        })
    }

    #[test]
    fn historico_completa_remake_personalizada_arena_e_ordem() {
        let older = hist_game(1_000_000, 1200, 450, "ARAM", "GameComplete", false);
        let newer = hist_game(2_000_000, 1800, 420, "CLASSIC", "GameComplete", true);

        // Mais nova primeiro ou mais nova por último: sempre escolhe a mais nova.
        for games in [vec![newer.clone(), older.clone()], vec![older.clone(), newer.clone()]] {
            let last = super::parse_history(&serde_json::json!({"games": {"games": games}})).unwrap();
            assert_eq!(last.won, Some(true));
            assert_eq!(last.ended_at, 2_000_000 + 1800 * 1000);
            assert_eq!(last.mode, "Ranqueada Solo/Duo");
            assert_eq!((last.champion.as_str(), last.kills, last.deaths, last.assists), ("Ahri", 5, 1, 7));
        }

        // Remake, personalizada, Treino, tutorial e Arena são ignorados.
        let remake = hist_game(3_000_000, 180, 420, "CLASSIC", "Abort_TooFewPlayers", false);
        assert!(super::parse_history(&serde_json::json!({"games": {"games": [remake]}})).is_none());

        let custom = hist_game(3_000_000, 1800, 0, "CLASSIC", "GameComplete", true);
        assert!(super::parse_history(&serde_json::json!({"games": {"games": [custom]}})).is_none());

        let arena = hist_game(3_000_000, 1200, 1700, "CHERRY", "GameComplete", true);
        assert!(super::parse_history(&serde_json::json!({"games": {"games": [arena]}})).is_none());

        let treino = hist_game(3_000_000, 600, 420, "PRACTICETOOL", "GameComplete", true);
        assert!(super::parse_history(&serde_json::json!({"games": {"games": [treino]}})).is_none());

        let tutorial = hist_game(3_000_000, 600, 2000, "TUTORIAL_MODULE_1", "GameComplete", true);
        assert!(super::parse_history(&serde_json::json!({"games": {"games": [tutorial]}})).is_none());
    }

    #[test]
    fn escolhe_mais_novo_entre_game_end_e_historico() {
        let mk = |won, ended_at| super::LolLast {
            won,
            champion: "Lux".into(),
            kills: 1,
            deaths: 2,
            assists: 3,
            mode: "ARAM".into(),
            ended_at,
        };
        let a = mk(Some(true), 1000);
        let b = mk(Some(false), 2000);
        assert_eq!(super::pick_newest(None, None), None);
        assert_eq!(super::pick_newest(Some(a.clone()), None), Some(a.clone()));
        assert_eq!(super::pick_newest(None, Some(b.clone())), Some(b.clone()));
        assert_eq!(super::pick_newest(Some(a.clone()), Some(b.clone())), Some(b.clone()));
        assert_eq!(super::pick_newest(Some(b.clone()), Some(a)), Some(b));
    }
}
