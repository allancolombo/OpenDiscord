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
use std::sync::Mutex;
use std::time::Duration;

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
/// buscado uma vez só (e não 10 vezes a cada 5 s).
static RANKS: Mutex<Option<HashMap<String, String>>> = Mutex::new(None);
static PUUIDS: Mutex<Option<HashMap<String, String>>> = Mutex::new(None);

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

fn read() -> Option<LolMatch> {
    let http = agent()?;
    let all = json(http.get("https://127.0.0.1:2999/liveclientdata/allgamedata"))?;
    let lcu = Lcu::open();
    let (rank, queue, session) = from_client(&http, lcu.as_ref());
    let mut m = parse(&all, rank, queue)?;
    let ranks = lcu.as_ref().map(|l| player_ranks(&http, l, session.as_ref(), &m.players)).unwrap_or_default();
    fill_ranks(&mut m, &ranks);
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
    })
}

/// Partida do LoL de quem está neste PC (None fora de uma partida).
#[tauri::command]
pub async fn lol_match() -> Option<LolMatch> {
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
}
