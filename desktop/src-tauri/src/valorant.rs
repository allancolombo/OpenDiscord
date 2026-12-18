//! Placar do Valorant pela API local do cliente da Riot (a mesma que os trackers usam).
//!
//! O cliente da Riot abre um servidor HTTPS em 127.0.0.1 com certificado próprio; a porta e a
//! senha ficam no `lockfile`. A presença da própria pessoa (`/chat/v4/presences`) traz, num JSON
//! em base64, o estado da partida, o mapa, a fila e o placar. Só lemos a API: nada de memória
//! do jogo (o Vanguard bane quem mexe nela).

use base64::Engine;
use serde::Serialize;
use serde_json::Value;
use std::collections::HashMap;
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

#[derive(Serialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct ValorantMatch {
    /// MENUS, PREGAME (escolhendo agente) ou INGAME.
    pub state: String,
    /// Nome do mapa ("Ascent"), vazio no menu.
    pub map: String,
    /// Fila em português ("Competitivo"), vazio se não souber.
    pub queue: String,
    pub ally: i64,
    pub enemy: i64,
    /// Tamanho do grupo (1 = sozinho).
    pub party_size: i64,
    /// Id do grupo: dois amigos do OpenDiscord com o mesmo id estão jogando juntos.
    pub party_id: String,
    /// Nome Riot dos amigos (da Riot) que estão no mesmo grupo.
    pub party: Vec<String>,
    /// Elo atual ("Prata 3"), vazio sem ranque.
    pub rank: String,
    /// Última partida terminada (K/D/A e resultado).
    pub last: Option<LastMatch>,
    /// Jogadores da partida (seleção de agentes ou em jogo), aliados primeiro.
    pub players: Vec<ValorantPlayer>,
}

#[derive(Serialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct ValorantPlayer {
    /// "Nome#TAG", ou "Jogador oculto" para quem está no modo stream.
    pub name: String,
    /// Nome do agente, vazio se ainda não escolheu ou se não conhecemos.
    pub agent: String,
    pub ally: bool,
    pub me: bool,
    /// Elo só dos aliados (a Riot não permite revelar o dos inimigos).
    pub rank: String,
}

#[derive(Serialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct LastMatch {
    /// None = empate ou partida incompleta.
    pub won: Option<bool>,
    pub ally: i64,
    pub enemy: i64,
    pub kills: i64,
    pub deaths: i64,
    pub assists: i64,
    pub map: String,
    pub queue: String,
    /// Partida personalizada (não conta para vitórias e derrotas).
    pub custom: bool,
    /// Fim da partida (ms desde 1970).
    pub ended_at: i64,
}

fn lockfile() -> Option<(u16, String)> {
    let base = std::env::var("LOCALAPPDATA").ok()?;
    let text = std::fs::read_to_string(format!(r"{base}\Riot Games\Riot Client\Config\lockfile")).ok()?;
    // nome:pid:porta:senha:protocolo
    let parts: Vec<&str> = text.trim().split(':').collect();
    if parts.len() < 5 {
        return None;
    }
    Some((parts[2].parse().ok()?, parts[3].to_string()))
}

fn get(agent: &ureq::Agent, port: u16, auth: &str, path: &str) -> Option<Value> {
    agent
        .get(&format!("https://127.0.0.1:{port}{path}"))
        .set("Authorization", auth)
        .call()
        .ok()?
        .into_json()
        .ok()
}

/// Procura a chave no objeto ou em qualquer objeto dentro dele (a Riot já mudou o formato:
/// antes tudo no topo, hoje em `matchPresenceData` / `partyPresenceData`).
fn find<'a>(v: &'a Value, key: &str) -> Option<&'a Value> {
    let obj = v.as_object()?;
    if let Some(x) = obj.get(key) {
        return Some(x);
    }
    obj.values().find_map(|x| find(x, key))
}

fn map_name(path: &str) -> String {
    let code = path.rsplit('/').next().unwrap_or("");
    let name = match code {
        "Ascent" => "Ascent",
        "Bonsai" => "Split",
        "Duality" => "Bind",
        "Triad" => "Haven",
        "Port" => "Icebox",
        "Foxtrot" => "Breeze",
        "Canyon" => "Fracture",
        "Pitt" => "Pearl",
        "Jam" => "Lotus",
        "Juliett" => "Sunset",
        "Infinity" => "Abyss",
        "Rook" => "Corrode",
        "Range" | "PovegliaV2" => "Campo de treino",
        "HURM_Alley" => "District",
        "HURM_Yard" => "Piazza",
        "HURM_Bowl" => "Kasbah",
        "HURM_Helix" => "Drift",
        "HURM_HighTide" => "Glitch",
        "" => "",
        other => other,
    };
    name.to_string()
}

fn queue_name(id: &str, custom: bool) -> String {
    let name = match id {
        "competitive" => "Competitivo",
        "unrated" => "Sem ranque",
        "swiftplay" => "Partida rápida",
        "spikerush" => "Disputa da Spike",
        "deathmatch" => "Mata-mata",
        "hurm" => "Mata-mata em equipe",
        "ggteam" => "Escalada",
        "premier" => "Premier",
        "newmap" => "Mapa novo",
        _ if custom => "Personalizada",
        _ => "",
    };
    name.to_string()
}

fn rank_name(tier: i64) -> String {
    const NAMES: [&str; 9] = ["Ferro", "Bronze", "Prata", "Ouro", "Platina", "Diamante", "Ascendente", "Imortal", "Radiante"];
    match tier {
        t if t >= 27 => "Radiante".to_string(),
        t if t >= 3 => format!("{} {}", NAMES[((t - 3) / 3) as usize], (t - 3) % 3 + 1),
        _ => String::new(),
    }
}

fn decode_private(p: &Value) -> Option<Value> {
    let raw = p.get("private")?.as_str()?;
    let bytes = base64::engine::general_purpose::STANDARD.decode(raw).ok()?;
    serde_json::from_slice(&bytes).ok()
}

/// Última partida: guardada e só buscada de novo quando uma partida acaba (ou a cada 15 min),
/// porque essa vem dos servidores da Riot e não do cliente local.
struct LastCache {
    at: std::time::Instant,
    state: String,
    last: Option<LastMatch>,
}
static LAST: std::sync::Mutex<Option<LastCache>> = std::sync::Mutex::new(None);

const CLIENT_PLATFORM: &str = "ew0KCSJwbGF0Zm9ybVR5cGUiOiAiUEMiLA0KCSJwbGF0Zm9ybU9TIjogIldpbmRvd3MiLA0KCSJwbGF0Zm9ybU9TVmVyc2lvbiI6ICIxMC4wLjE5MDQyLjEuMjU2LjY0Yml0IiwNCgkicGxhdGZvcm1DaGlwc2V0IjogIlVua25vd24iDQp9";

/// Região (glz) e shard (pd) pelo `-ares-deployment` dos argumentos do jogo. Brasil e América
/// Latina usam a própria região no glz, mas ficam no shard "na".
fn region_shard(deployment: &str) -> (&'static str, &'static str) {
    match deployment {
        "br" => ("br", "na"),
        "latam" => ("latam", "na"),
        "eu" => ("eu", "eu"),
        "ap" => ("ap", "ap"),
        "kr" => ("kr", "kr"),
        _ => ("na", "na"),
    }
}

/// Acesso aos servidores da Riot (pd e glz) com os tokens do cliente local.
struct Remote {
    http: ureq::Agent,
    region: &'static str,
    shard: &'static str,
    access: String,
    jwt: String,
    version: String,
}

impl Remote {
    fn open(local: &ureq::Agent, port: u16, auth: &str, client_version: &str) -> Option<Remote> {
        let ent = get(local, port, auth, "/entitlements/v1/token")?;
        let access = ent.get("accessToken")?.as_str()?.to_string();
        let jwt = ent.get("token")?.as_str()?.to_string();
        // Servidor da conta: -ares-deployment=br nos argumentos do jogo.
        let sessions = get(local, port, auth, "/product-session/v1/external-sessions")?;
        let deployment = sessions
            .as_object()?
            .values()
            .find(|v| v.get("productId").and_then(Value::as_str) == Some("valorant"))?
            .pointer("/launchConfiguration/arguments")?
            .as_array()?
            .iter()
            .filter_map(Value::as_str)
            .find_map(|a| a.strip_prefix("-ares-deployment="))
            .unwrap_or("na")
            .to_string();
        let (region, shard) = region_shard(&deployment);
        let http = ureq::AgentBuilder::new()
            .tls_connector(Arc::new(native_tls::TlsConnector::new().ok()?))
            .timeout(Duration::from_secs(5))
            .build();
        Some(Remote { http, region, shard, access, jwt, version: client_version.to_string() })
    }

    fn headers(&self, req: ureq::Request) -> ureq::Request {
        req.set("Authorization", &format!("Bearer {}", self.access))
            .set("X-Riot-Entitlements-JWT", &self.jwt)
            .set("X-Riot-ClientVersion", &self.version)
            .set("X-Riot-ClientPlatform", CLIENT_PLATFORM)
    }

    fn pd(&self, path: &str) -> Option<Value> {
        self.headers(self.http.get(&format!("https://pd.{}.a.pvp.net{path}", self.shard))).call().ok()?.into_json().ok()
    }

    fn glz(&self, path: &str) -> Option<Value> {
        let url = format!("https://glz-{}-1.{}.a.pvp.net{path}", self.region, self.shard);
        self.headers(self.http.get(&url)).call().ok()?.into_json().ok()
    }

    /// Nome Riot ("Nome#TAG") de cada puuid.
    fn names(&self, puuids: &[String]) -> HashMap<String, String> {
        let url = format!("https://pd.{}.a.pvp.net/name-service/v2/players", self.shard);
        let list: Value = match self.headers(self.http.put(&url)).send_json(serde_json::json!(puuids)).ok().and_then(|r| r.into_json().ok()) {
            Some(v) => v,
            None => return HashMap::new(),
        };
        list.as_array()
            .into_iter()
            .flatten()
            .filter_map(|e| {
                let id = e.get("Subject")?.as_str()?;
                let game = e.get("GameName")?.as_str()?;
                let tag = e.get("TagLine").and_then(Value::as_str).unwrap_or("");
                let name = if tag.is_empty() { game.to_string() } else { format!("{game}#{tag}") };
                Some((id.to_string(), name))
            })
            .collect()
    }
}

/// Tokens e servidor guardados: renovados a cada 20 min (o token dura 1 h) ou quando uma
/// partida nova começa.
static REMOTE: Mutex<Option<(Instant, Arc<Remote>)>> = Mutex::new(None);

fn remote(local: &ureq::Agent, port: u16, auth: &str, client_version: &str, fresh: bool) -> Option<Arc<Remote>> {
    let mut cache = REMOTE.lock().unwrap_or_else(|e| e.into_inner());
    if let Some((at, r)) = cache.as_ref() {
        if !fresh && at.elapsed() < Duration::from_secs(20 * 60) {
            return Some(r.clone());
        }
    }
    let r = Arc::new(Remote::open(local, port, auth, client_version)?);
    *cache = Some((Instant::now(), r.clone()));
    Some(r)
}

/// Extrai a última partida a partir do JSON de `/match-details/v1/matches/{id}`.
fn parse_last(m: &Value, puuid: &str) -> Option<LastMatch> {
    let me = m.get("players")?.as_array()?.iter().find(|p| p.get("subject").and_then(Value::as_str) == Some(puuid))?;
    let team = me.get("teamId")?.as_str()?;
    let teams = m.get("teams")?.as_array()?;
    let my_team = teams.iter().find(|t| t.get("teamId").and_then(Value::as_str) == Some(team));
    let rounds = |mine: bool| {
        teams
            .iter()
            .find(|t| (t.get("teamId").and_then(Value::as_str) == Some(team)) == mine)
            .and_then(|t| t.get("roundsWon"))
            .and_then(Value::as_i64)
            .unwrap_or(0)
    };
    let (ally, enemy) = (rounds(true), rounds(false));
    let stat = |k: &str| me.pointer(&format!("/stats/{k}")).and_then(Value::as_i64).unwrap_or(0);
    let info = m.get("matchInfo")?;
    let start = info.get("gameStartMillis").and_then(Value::as_i64).unwrap_or(0);
    let length = info.get("gameLengthMillis").and_then(Value::as_i64).unwrap_or(0);
    let queue_id = info.get("queueID").and_then(Value::as_str).unwrap_or("");
    let custom = info.get("provisioningFlowID").and_then(Value::as_str) == Some("CustomGame") || queue_id.is_empty();
    let completed = info.get("isCompleted").and_then(Value::as_bool) != Some(false);
    let team_won = my_team.and_then(|t| t.get("won")).and_then(Value::as_bool);
    // Empate em partida de dois times: ambos vêm com won = false e placar igual (> 0).
    let draw = teams.len() == 2
        && ally == enemy
        && ally > 0
        && !teams.iter().any(|t| t.get("won").and_then(Value::as_bool) == Some(true));
    let won = if !completed || draw {
        None
    } else if let Some(w) = team_won {
        Some(w)
    } else if ally == enemy {
        None
    } else {
        Some(ally > enemy)
    };
    Some(LastMatch {
        won,
        ally,
        enemy,
        kills: stat("kills"),
        deaths: stat("deaths"),
        assists: stat("assists"),
        map: map_name(info.get("mapId").and_then(Value::as_str).unwrap_or("")),
        queue: queue_name(queue_id, false),
        custom,
        ended_at: start + length,
    })
}

fn fetch_last(remote: &Remote, puuid: &str) -> Option<LastMatch> {
    let call = |path: &str| remote.pd(path);
    let hist = call(&format!("/match-history/v1/history/{puuid}?startIndex=0&endIndex=1"))?;
    let id = hist.pointer("/History/0/MatchID")?.as_str()?.to_string();
    let m = call(&format!("/match-details/v1/matches/{id}"))?;
    parse_last(&m, puuid)
}

fn read() -> Option<ValorantMatch> {
    let (port, password) = lockfile()?;
    let tls = native_tls::TlsConnector::builder()
        .danger_accept_invalid_certs(true)
        .danger_accept_invalid_hostnames(true)
        .build()
        .ok()?;
    let agent = ureq::AgentBuilder::new()
        .tls_connector(std::sync::Arc::new(tls))
        .timeout(Duration::from_secs(3))
        .build();
    let auth = format!("Basic {}", base64::engine::general_purpose::STANDARD.encode(format!("riot:{password}")));
    let me = get(&agent, port, &auth, "/chat/v1/session")?;
    let puuid = me.get("puuid")?.as_str()?.to_string();
    let presences = get(&agent, port, &auth, "/chat/v4/presences")?;
    let list = presences.get("presences")?.as_array()?;
    let is_val = |x: &&Value| x.get("product").and_then(Value::as_str) == Some("valorant");
    let mine = list.iter().filter(is_val).find(|x| x.get("puuid").and_then(Value::as_str) == Some(&puuid))?;
    let p = decode_private(mine)?;
    let s = |k: &str| find(&p, k).and_then(Value::as_str).unwrap_or("").to_string();
    let n = |k: &str| find(&p, k).and_then(Value::as_i64).unwrap_or(0);
    let custom = s("provisioningFlow") == "CustomGame" || s("customGameName") != "";
    let state = s("sessionLoopState");
    let party_id = s("partyId");
    // Amigos da Riot no mesmo grupo (quem não é amigo na Riot só entra na contagem).
    let party: Vec<String> = if party_id.is_empty() {
        Vec::new()
    } else {
        list.iter()
            .filter(is_val)
            .filter(|x| x.get("puuid").and_then(Value::as_str) != Some(&puuid))
            .filter(|x| decode_private(x).and_then(|q| find(&q, "partyId").and_then(Value::as_str).map(|id| id == party_id)).unwrap_or(false))
            .filter_map(|x| x.get("game_name").and_then(Value::as_str).map(str::to_string))
            .take(4)
            .collect()
    };
    // Última partida: busca de novo quando volta ao menu depois de jogar, ou a cada 15 min.
    let last = {
        let mut cache = LAST.lock().unwrap_or_else(|e| e.into_inner());
        let stale = match cache.as_ref() {
            None => true,
            Some(c) => (c.state != "MENUS" && state == "MENUS") || c.at.elapsed() > Duration::from_secs(15 * 60),
        };
        if stale {
            let fresh = remote(&agent, port, &auth, &s("partyClientVersion"), false).and_then(|r| fetch_last(&r, &puuid));
            let keep = cache.as_ref().and_then(|c| c.last.clone());
            *cache = Some(LastCache { at: std::time::Instant::now(), state: state.clone(), last: fresh.or(keep) });
        } else if let Some(c) = cache.as_mut() {
            c.state = state.clone();
        }
        cache.as_ref().and_then(|c| c.last.clone())
    };
    let my_rank = rank_name(n("competitiveTier"));
    let players = if state == "PREGAME" || state == "INGAME" {
        fetch_players(&agent, port, &auth, &puuid, &s("partyClientVersion"), &state, &my_rank)
    } else {
        // Fora da partida: esquece a anterior.
        *ROSTER.lock().unwrap_or_else(|e| e.into_inner()) = None;
        Vec::new()
    };
    Some(ValorantMatch {
        map: map_name(&s("matchMap")),
        queue: queue_name(&s("queueId"), custom),
        ally: n("partyOwnerMatchScoreAllyTeam"),
        enemy: n("partyOwnerMatchScoreEnemyTeam"),
        party_size: n("partySize").max(1),
        party_id,
        party,
        rank: my_rank,
        last,
        state,
        players,
    })
}

/// Nome do agente pelo id (UUID) do personagem. Vazio se não conhecemos (agente novo).
fn agent_name(id: &str) -> &'static str {
    match id.to_lowercase().as_str() {
        "41fb69c1-4189-7b37-f117-bcaf1e96f1bf" => "Astra",
        "5f8d3a7f-467b-97f3-062c-13acf203c006" => "Breach",
        "9f0d8ba9-4140-b941-57d3-a7ad57c6b417" => "Brimstone",
        "22697a3d-45bf-8dd7-4fec-84a9e28c69d7" => "Chamber",
        "1dbf2edd-4729-0984-3115-daa5eed44993" => "Clove",
        "117ed9e3-49f3-6512-3ccf-0cada7e3823b" => "Cypher",
        "cc8b64c8-4b25-4ff9-6e7f-37b4da43d235" => "Deadlock",
        "dade69b4-4f5a-8528-247b-219e5a1facd6" => "Fade",
        "e370fa57-4757-3604-3648-499e1f642d3f" => "Gekko",
        "95b78ed7-4637-86d9-7e41-71ba8c293152" => "Harbor",
        "ddd5a15c-4fbe-42fa-3789-11a55ca5ee04" => "Hush",
        "0e38b510-41a8-5780-5e8f-568b2a4f2d6c" => "Iso",
        "add6443a-41bd-e414-f6ad-e58d267f4e95" => "Jett",
        "601dbbe7-43ce-be57-2a40-4abd24953621" => "KAY/O",
        "1e58de9c-4950-5125-93e9-a0aee9f98746" => "Killjoy",
        "7c8a4701-4de6-9355-b254-e09bc2a34b72" => "Miks",
        "bb2a4828-46eb-8cd1-e765-15848195d751" => "Neon",
        "8e253930-4c05-31dd-1b6c-968525494517" => "Omen",
        "eb93336a-449b-9c1b-0a54-a891f7921d69" => "Phoenix",
        "f94c3b30-42be-e959-889c-5aa313dba261" => "Raze",
        "a3bfb853-43b2-7238-a4f1-ad90e9e46bcc" => "Reyna",
        "569fdd95-4d10-43ab-ca70-79becc718b46" => "Sage",
        "6f2a04ca-43e0-be17-7f36-b3908627744d" => "Skye",
        "320b2a48-4d9b-a075-30f1-1f93a9b638fa" => "Sova",
        "b444168c-4e35-8076-db47-ef9bf368f384" => "Tejo",
        "92eeef5d-43b5-1d4a-8d03-b3927a09034b" => "Veto",
        "707eab51-4836-f488-046a-cda6bf494859" => "Viper",
        "efba5359-4016-a1e5-7626-b1ae76895940" => "Vyse",
        "df1cb487-4902-002e-5c17-d28e83e78588" => "Waylay",
        "7f94d92c-4234-0a36-9646-3a87eb8b5c89" => "Yoru",
        _ => "",
    }
}

/// Um jogador como vem do pregame/core-game.
#[derive(Clone, Debug, PartialEq)]
struct Seat {
    puuid: String,
    ally: bool,
    character: String,
    incognito: bool,
}

/// Jogadores do pregame (`AllyTeam.Players`, só o meu time) ou do core-game (`Players`, todos).
fn parse_seats(m: &Value, me: &str) -> Vec<Seat> {
    let seat = |p: &Value, ally: bool| -> Option<Seat> {
        Some(Seat {
            puuid: p.get("Subject")?.as_str()?.to_string(),
            ally,
            character: p.get("CharacterID").and_then(Value::as_str).unwrap_or("").to_string(),
            incognito: p.pointer("/PlayerIdentity/Incognito").and_then(Value::as_bool).unwrap_or(false),
        })
    };
    if let Some(list) = m.pointer("/AllyTeam/Players").and_then(Value::as_array) {
        return list.iter().filter_map(|p| seat(p, true)).collect();
    }
    let list = m.get("Players").and_then(Value::as_array).cloned().unwrap_or_default();
    let team_of = |p: &Value| p.get("TeamID").and_then(Value::as_str).unwrap_or("").to_string();
    let my_team = list.iter().find(|p| p.get("Subject").and_then(Value::as_str) == Some(me)).map(team_of).unwrap_or_default();
    list.iter().filter_map(|p| seat(p, !my_team.is_empty() && team_of(p) == my_team)).collect()
}

/// Lista final: aliados primeiro (eu no topo), quem está no modo stream fica oculto e o elo
/// só aparece para aliados.
fn build_players(seats: &[Seat], me: &str, names: &HashMap<String, String>, ranks: &HashMap<String, String>, my_rank: &str) -> Vec<ValorantPlayer> {
    let mut out: Vec<ValorantPlayer> = seats
        .iter()
        .map(|s| {
            let is_me = s.puuid == me;
            ValorantPlayer {
                name: if s.incognito && !is_me { "Jogador oculto".to_string() } else { names.get(&s.puuid).cloned().unwrap_or_default() },
                agent: agent_name(&s.character).to_string(),
                ally: s.ally,
                me: is_me,
                rank: match (is_me, s.ally) {
                    (true, _) => my_rank.to_string(),
                    (false, true) => ranks.get(&s.puuid).cloned().unwrap_or_default(),
                    (false, false) => String::new(),
                },
            }
        })
        .collect();
    out.sort_by_key(|p| (!p.ally, !p.me));
    out
}

/// A partida atual: id, jogadores, nomes e elos já buscados.
struct Roster {
    state: String,
    match_id: String,
    seats: Vec<Seat>,
    names: HashMap<String, String>,
    ranks: HashMap<String, String>,
    /// Última tentativa que falhou (para não insistir a cada 5 s).
    failed_at: Option<Instant>,
}
static ROSTER: Mutex<Option<Roster>> = Mutex::new(None);

/// Quantos elos que faltam buscar por leitura (a cada 5 s), para não tomar limite da Riot.
const RANKS_PER_READ: usize = 2;

fn fetch_players(local: &ureq::Agent, port: u16, auth: &str, me: &str, version: &str, state: &str, my_rank: &str) -> Vec<ValorantPlayer> {
    let mut cache = ROSTER.lock().unwrap_or_else(|e| e.into_inner());
    if let Some(r) = cache.as_ref() {
        if r.match_id.is_empty() && r.failed_at.map_or(false, |t| t.elapsed() < Duration::from_secs(15)) && r.state == state {
            return Vec::new();
        }
    }
    let same = cache.as_ref().map_or(false, |r| r.state == state && !r.match_id.is_empty());
    // Partida nova: tokens novos também.
    let Some(remote) = remote(local, port, auth, version, !same && cache.is_none()) else {
        return Vec::new();
    };
    let kind = if state == "PREGAME" { "pregame" } else { "core-game" };
    let match_id = if same {
        cache.as_ref().map(|r| r.match_id.clone()).unwrap_or_default()
    } else {
        remote
            .glz(&format!("/{kind}/v1/players/{me}"))
            .and_then(|v| v.get("MatchID").and_then(Value::as_str).map(str::to_string))
            .unwrap_or_default()
    };
    if match_id.is_empty() {
        let keep = cache.take();
        *cache = Some(Roster {
            state: state.to_string(),
            match_id: String::new(),
            seats: Vec::new(),
            names: keep.as_ref().map(|r| r.names.clone()).unwrap_or_default(),
            ranks: keep.map(|r| r.ranks).unwrap_or_default(),
            failed_at: Some(Instant::now()),
        });
        return Vec::new();
    }
    // Mesma partida (o pregame vira core-game com o mesmo id): mantém nomes e elos.
    let keep = cache.take().filter(|r| r.match_id == match_id);
    let mut roster = keep.unwrap_or(Roster {
        state: state.to_string(),
        match_id: match_id.clone(),
        seats: Vec::new(),
        names: HashMap::new(),
        ranks: HashMap::new(),
        failed_at: None,
    });
    if roster.state != state {
        // Do pregame (só aliados) para o core-game (todos): lê os jogadores de novo.
        roster.seats.clear();
        roster.state = state.to_string();
    }
    // Na seleção os agentes mudam até travar: lê de novo a cada vez. Em jogo, só uma vez.
    if state == "PREGAME" || roster.seats.is_empty() {
        if let Some(m) = remote.glz(&format!("/{kind}/v1/matches/{match_id}")) {
            let seats = parse_seats(&m, me);
            if !seats.is_empty() {
                roster.seats = seats;
            }
        }
    }
    let missing: Vec<String> = roster.seats.iter().map(|s| s.puuid.clone()).filter(|id| !roster.names.contains_key(id)).collect();
    if !missing.is_empty() {
        roster.names.extend(remote.names(&missing));
    }
    let need: Vec<String> = roster
        .seats
        .iter()
        .filter(|s| s.ally && s.puuid != me && !roster.ranks.contains_key(&s.puuid))
        .map(|s| s.puuid.clone())
        .take(RANKS_PER_READ)
        .collect();
    for id in need {
        let path = format!("/mmr/v1/players/{id}/competitiveupdates?startIndex=0&endIndex=1&queue=competitive");
        if let Some(v) = remote.pd(&path) {
            let tier = v.pointer("/Matches/0/TierAfterUpdate").and_then(Value::as_i64).unwrap_or(0);
            roster.ranks.insert(id, rank_name(tier));
        }
    }
    let out = build_players(&roster.seats, me, &roster.names, &roster.ranks, my_rank);
    *cache = Some(roster);
    out
}

/// Partida do Valorant de quem está neste PC (None sem o cliente da Riot aberto).
#[tauri::command]
pub async fn valorant_match() -> Option<ValorantMatch> {
    tauri::async_runtime::spawn_blocking(read).await.ok().flatten()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn regiao_e_shard() {
        assert_eq!(region_shard("br"), ("br", "na"));
        assert_eq!(region_shard("latam"), ("latam", "na"));
        assert_eq!(region_shard("eu"), ("eu", "eu"));
        assert_eq!(region_shard("kr"), ("kr", "kr"));
        assert_eq!(region_shard(""), ("na", "na"));
    }

    #[test]
    fn nomes_dos_elos() {
        assert_eq!(rank_name(0), "");
        assert_eq!(rank_name(3), "Ferro 1");
        assert_eq!(rank_name(14), "Ouro 3");
        assert_eq!(rank_name(27), "Radiante");
    }

    #[test]
    fn jogadores_em_jogo() {
        let m = serde_json::json!({"Players": [
            {"Subject": "inimigo", "TeamID": "Red", "CharacterID": "ADD6443A-41BD-E414-F6AD-E58D267F4E95", "PlayerIdentity": {"Incognito": true}},
            {"Subject": "amigo", "TeamID": "Blue", "CharacterID": "569fdd95-4d10-43ab-ca70-79becc718b46", "PlayerIdentity": {"Incognito": false}},
            {"Subject": "eu", "TeamID": "Blue", "CharacterID": "8e253930-4c05-31dd-1b6c-968525494517", "PlayerIdentity": {"Incognito": true}},
            {"Subject": "outro", "TeamID": "Red", "CharacterID": "desconhecido"}
        ]});
        let seats = parse_seats(&m, "eu");
        let names = HashMap::from([
            ("inimigo".to_string(), "Segredo#1".to_string()),
            ("amigo".to_string(), "Amigo#BR1".to_string()),
            ("eu".to_string(), "Eu#BR1".to_string()),
            ("outro".to_string(), "Outro#BR1".to_string()),
        ]);
        // Mesmo com elo guardado, inimigo nunca mostra.
        let ranks = HashMap::from([("amigo".to_string(), "Ouro 2".to_string()), ("outro".to_string(), "Imortal 1".to_string())]);
        let list = build_players(&seats, "eu", &names, &ranks, "Prata 3");
        let got: Vec<_> = list.iter().map(|p| (p.name.as_str(), p.agent.as_str(), p.ally, p.me, p.rank.as_str())).collect();
        assert_eq!(
            got,
            [
                ("Eu#BR1", "Omen", true, true, "Prata 3"),
                ("Amigo#BR1", "Sage", true, false, "Ouro 2"),
                ("Jogador oculto", "Jett", false, false, ""),
                ("Outro#BR1", "", false, false, ""),
            ]
        );
    }

    #[test]
    fn jogadores_na_selecao() {
        let m = serde_json::json!({"AllyTeam": {"Players": [
            {"Subject": "amigo", "CharacterID": "", "PlayerIdentity": {"Incognito": false}},
            {"Subject": "eu", "CharacterID": "7f94d92c-4234-0a36-9646-3a87eb8b5c89"}
        ]}});
        let seats = parse_seats(&m, "eu");
        assert!(seats.iter().all(|s| s.ally));
        let list = build_players(&seats, "eu", &HashMap::new(), &HashMap::new(), "");
        assert_eq!((list[0].me, list[0].agent.as_str()), (true, "Yoru"));
        assert_eq!((list[1].me, list[1].agent.as_str()), (false, ""));
    }

    #[test]
    fn ultima_partida_time_normal_e_empate() {
        let m = serde_json::json!({
            "matchInfo": {
                "mapId": "/Game/Maps/Ascent/Ascent",
                "queueID": "competitive",
                "provisioningFlowID": "Matchmaking",
                "isCompleted": true,
                "gameStartMillis": 1_700_000_000_000i64,
                "gameLengthMillis": 2_100_000i64
            },
            "players": [
                {"subject": "eu", "teamId": "Blue", "stats": {"kills": 20, "deaths": 12, "assists": 6}},
                {"subject": "outro", "teamId": "Red", "stats": {"kills": 15, "deaths": 18, "assists": 3}}
            ],
            "teams": [
                {"teamId": "Blue", "won": true, "roundsWon": 13, "numPoints": 13},
                {"teamId": "Red", "won": false, "roundsWon": 9, "numPoints": 9}
            ]
        });
        let win = parse_last(&m, "eu").unwrap();
        assert_eq!((win.won, win.ally, win.enemy, win.custom), (Some(true), 13, 9, false));
        assert_eq!((win.kills, win.deaths, win.assists), (20, 12, 6));
        assert_eq!((win.map.as_str(), win.queue.as_str()), ("Ascent", "Competitivo"));
        assert_eq!(win.ended_at, 1_700_002_100_000);
        let loss = parse_last(&m, "outro").unwrap();
        assert_eq!((loss.won, loss.ally, loss.enemy, loss.custom), (Some(false), 9, 13, false));

        // Empate 14-14: ambos os times vêm com won = false.
        let mut draw = m.clone();
        draw["teams"] = serde_json::json!([
            {"teamId": "Blue", "won": false, "roundsWon": 14},
            {"teamId": "Red", "won": false, "roundsWon": 14}
        ]);
        assert_eq!(parse_last(&draw, "eu").unwrap().won, None);
    }

    #[test]
    fn ultima_partida_mata_mata() {
        // No Mata-mata cada jogador é um time (teamId = puuid); perdedores ficam com roundsWon 0.
        let m = serde_json::json!({
            "matchInfo": {
                "mapId": "/Game/Maps/Triad/Triad",
                "queueID": "deathmatch",
                "provisioningFlowID": "Matchmaking",
                "isCompleted": true,
                "gameStartMillis": 1000,
                "gameLengthMillis": 500
            },
            "players": [
                {"subject": "p1", "teamId": "p1", "stats": {"kills": 40, "deaths": 15, "assists": 2}},
                {"subject": "p2", "teamId": "p2", "stats": {"kills": 31, "deaths": 20, "assists": 4}},
                {"subject": "p3", "teamId": "p3", "stats": {"kills": 18, "deaths": 25, "assists": 1}}
            ],
            "teams": [
                {"teamId": "p3", "won": false, "roundsWon": 0, "numPoints": 18},
                {"teamId": "p2", "won": false, "roundsWon": 0, "numPoints": 31},
                {"teamId": "p1", "won": true, "roundsWon": 1, "numPoints": 40}
            ]
        });
        assert_eq!(parse_last(&m, "p1").unwrap().won, Some(true));
        // Antes, p2 empatava roundsWon (0 == 0) com p3 e virava None; agora vem false de teams[].won.
        assert_eq!(parse_last(&m, "p2").unwrap().won, Some(false));
        assert!(!parse_last(&m, "p1").unwrap().custom);
    }

    #[test]
    fn ultima_partida_sem_campo_won_usa_rounds() {
        let m = serde_json::json!({
            "matchInfo": {"mapId": "Ascent", "queueID": "unrated", "isCompleted": true},
            "players": [
                {"subject": "eu", "teamId": "Blue", "stats": {"kills": 10, "deaths": 10, "assists": 5}},
                {"subject": "outro", "teamId": "Red", "stats": {"kills": 10, "deaths": 10, "assists": 5}}
            ],
            "teams": [
                {"teamId": "Blue", "roundsWon": 13},
                {"teamId": "Red", "roundsWon": 11}
            ]
        });
        assert_eq!(parse_last(&m, "eu").unwrap().won, Some(true));
        assert_eq!(parse_last(&m, "outro").unwrap().won, Some(false));
        let mut draw = m.clone();
        draw["teams"] = serde_json::json!([{"teamId": "Blue", "roundsWon": 12}, {"teamId": "Red", "roundsWon": 12}]);
        assert_eq!(parse_last(&draw, "eu").unwrap().won, None);
    }

    #[test]
    fn ultima_partida_incompleta_e_personalizada() {
        let incomplete = serde_json::json!({
            "matchInfo": {"mapId": "Ascent", "queueID": "competitive", "provisioningFlowID": "Matchmaking", "isCompleted": false},
            "players": [{"subject": "eu", "teamId": "Blue", "stats": {"kills": 1, "deaths": 0, "assists": 0}}],
            "teams": [{"teamId": "Blue", "won": true, "roundsWon": 1}, {"teamId": "Red", "won": false, "roundsWon": 0}]
        });
        assert_eq!(parse_last(&incomplete, "eu").unwrap().won, None);

        // Personalizada por provisioningFlowID = "CustomGame".
        let custom_flow = serde_json::json!({
            "matchInfo": {"mapId": "Ascent", "queueID": "custom", "provisioningFlowID": "CustomGame", "isCompleted": true},
            "players": [{"subject": "eu", "teamId": "Blue", "stats": {"kills": 5, "deaths": 5, "assists": 0}}],
            "teams": [{"teamId": "Blue", "won": true, "roundsWon": 13}, {"teamId": "Red", "won": false, "roundsWon": 5}]
        });
        let c1 = parse_last(&custom_flow, "eu").unwrap();
        assert!(c1.custom);
        assert_eq!(serde_json::to_value(&c1).unwrap().get("custom").and_then(Value::as_bool), Some(true));

        // Personalizada por queueID vazio.
        let custom_empty_q = serde_json::json!({
            "matchInfo": {"mapId": "Ascent", "queueID": "", "provisioningFlowID": "Matchmaking", "isCompleted": true},
            "players": [{"subject": "eu", "teamId": "Blue", "stats": {"kills": 5, "deaths": 5, "assists": 0}}],
            "teams": [{"teamId": "Blue", "won": true, "roundsWon": 13}, {"teamId": "Red", "won": false, "roundsWon": 5}]
        });
        assert!(parse_last(&custom_empty_q, "eu").unwrap().custom);
    }
}
