/*
 * SDK das atividades do OpenDiscord (jogos web na chamada).
 *
 * No jogo:   <script src="/api/activities/sdk.js"></script>
 *
 *   const od = window.OpenDiscordActivity;
 *   const { me, players, hostId } = await od.ready();
 *   od.on('message', (data, fromId) => { ... });   // o que outro jogador mandou
 *   od.on('players', (players) => { ... });        // alguém entrou ou saiu
 *   od.on('host', (hostId) => { ... });            // o anfitrião mudou
 *   od.send({ tipo: 'jogada', x: 3 });             // para todos os outros jogadores
 *   od.send({ tipo: 'oi' }, outroId);              // só para um
 *   await od.storage.set('save', texto);           // guardado no app de quem joga
 *   const texto = await od.storage.get('save');
 *
 * Jogadores: { id, name, avatar } (id é o id do usuário; avatar é um endereço ou null).
 * O anfitrião (hostId) é quem abriu o jogo; se ele sair, passa para quem entrou depois.
 * Mensagens: qualquer valor que vire JSON, até 16 KB, até 60 por segundo por jogador.
 * Storage: até 512 mil caracteres por chave e 1 milhão por jogo, por pessoa.
 *
 * Aberto fora do OpenDiscord (direto no navegador), o SDK funciona sozinho: um jogador só
 * ("Você"), send não faz nada e o storage usa o localStorage.
 */
(function () {
  'use strict';
  if (window.OpenDiscordActivity) return;

  var MARK = 'opendiscord-activity';
  var framed = window.parent !== window;
  var state = null;
  var listeners = { message: [], players: [], host: [], state: [] };
  var pending = {};
  var seq = 0;
  var resolveReady;
  var readyPromise = new Promise(function (resolve) {
    resolveReady = resolve;
  });

  function post(msg) {
    msg.__od = MARK;
    window.parent.postMessage(msg, '*');
  }

  function emit(event, a, b) {
    var list = listeners[event].slice();
    for (var i = 0; i < list.length; i++) {
      try {
        list[i](a, b);
      } catch (err) {
        console.error('[OpenDiscordActivity]', err);
      }
    }
  }

  // --- Sozinho (fora do app): um jogador e localStorage ---------------------------
  var memory = {};
  function soloStorage(op, key, value) {
    var k = 'opendiscord-activity:' + key;
    try {
      if (op === 'get') return localStorage.getItem(k);
      if (op === 'set') localStorage.setItem(k, value);
      else localStorage.removeItem(k);
      return null;
    } catch (err) {
      if (op === 'get') return Object.prototype.hasOwnProperty.call(memory, k) ? memory[k] : null;
      if (op === 'set') memory[k] = value;
      else delete memory[k];
      return null;
    }
  }
  function goSolo() {
    if (state) return;
    api.inOpenDiscord = false;
    var me = { id: 'solo', name: 'Você', avatar: null };
    state = { sessionId: null, gameId: null, me: me, players: [me], hostId: me.id };
    resolveReady(state);
  }

  // --- Dentro do app ----------------------------------------------------------------
  function onMessage(e) {
    if (e.source !== window.parent) return;
    var m = e.data;
    if (!m || m.__od !== MARK) return;
    if (m.type === 'init' || m.type === 'state') {
      var prev = state;
      state = m.state;
      if (m.type === 'init' && !prev) {
        resolveReady(state);
        return;
      }
      if (!prev) return;
      var ids = function (s) {
        return s.players
          .map(function (p) {
            return p.id;
          })
          .join(',');
      };
      if (ids(prev) !== ids(state)) emit('players', state.players);
      if (prev.hostId !== state.hostId) emit('host', state.hostId);
      emit('state', state);
    } else if (m.type === 'message') {
      emit('message', m.data, m.from);
    } else if (m.type === 'reply') {
      var done = pending[m.id];
      if (!done) return;
      delete pending[m.id];
      if (m.error) done.reject(new Error(m.error));
      else done.resolve(m.value === undefined ? null : m.value);
    }
  }

  function storage(op, key, value) {
    if (typeof key !== 'string' || !key || key.length > 64) return Promise.reject(new Error('Chave inválida (1 a 64 caracteres).'));
    if (op === 'set' && typeof value !== 'string') return Promise.reject(new Error('O valor precisa ser texto (use JSON.stringify).'));
    return readyPromise.then(function () {
      if (!api.inOpenDiscord) return soloStorage(op, key, value);
      return new Promise(function (resolve, reject) {
        var id = ++seq;
        pending[id] = { resolve: resolve, reject: reject };
        post({ type: 'storage', id: id, op: op, key: key, value: value });
        setTimeout(function () {
          if (pending[id]) {
            delete pending[id];
            reject(new Error('O app não respondeu.'));
          }
        }, 10000);
      });
    });
  }

  var api = {
    /** true quando o jogo roda numa chamada do OpenDiscord */
    inOpenDiscord: framed,
    /** Espera o app mandar quem joga. */
    ready: function () {
      return readyPromise;
    },
    get me() {
      return state && state.me;
    },
    get players() {
      return state ? state.players : [];
    },
    get hostId() {
      return state && state.hostId;
    },
    get sessionId() {
      return state && state.sessionId;
    },
    isHost: function () {
      return !!state && state.hostId === state.me.id;
    },
    /** Manda `data` aos outros jogadores (ou só a `to`, o id de um jogador). */
    send: function (data, to) {
      if (!api.inOpenDiscord || !state) return;
      post({ type: 'send', data: data, to: to || null });
    },
    /** Eventos: 'message' (data, fromId), 'players' (players), 'host' (hostId), 'state' (state). Devolve a função que desliga. */
    on: function (event, fn) {
      if (!listeners[event]) throw new Error('Evento desconhecido: ' + event);
      listeners[event].push(fn);
      return function () {
        listeners[event] = listeners[event].filter(function (f) {
          return f !== fn;
        });
      };
    },
    /** Texto guardado no app de quem joga, por jogo (até 512 mil caracteres por chave e 1 milhão por jogo). */
    storage: {
      get: function (key) {
        return storage('get', key);
      },
      set: function (key, value) {
        return storage('set', key, value);
      },
      remove: function (key) {
        return storage('remove', key);
      },
    },
  };
  window.OpenDiscordActivity = api;

  if (framed) {
    window.addEventListener('message', onMessage);
    post({ type: 'hello', version: 1 });
    // Numa moldura que não é o app (outro site), segue sozinho.
    setTimeout(goSolo, 4000);
  } else {
    goSolo();
  }
})();
