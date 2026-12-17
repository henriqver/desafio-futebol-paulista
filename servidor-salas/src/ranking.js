/* =========================================================
   Ranking de TESTE do jogo individual (um único Durable Object, "geral", com SQLite)

   Rotas (no mesmo Worker das salas, com CORS):
     GET  /api/ranking                                  -> {ativo, jogos:{carreira:[{apelido,pontos}...], ...}}  (10 melhores de cada jogo)
     POST /api/ranking  {jogo, apelido, pontos, acertos, total, aparelho}
                                                        -> {ok, posicao, melhor, recorde, jogos}
     POST /api/ranking/admin  {chave, acao:'listar'|'apagar'|'zerar', jogo?, id?}
          (só funciona com a chave secreta RANKING_CHAVE; ver LEIA-ME)

   Regras:
     - Cada aparelho tem UMA linha por jogo: fica a melhor pontuação (e o último apelido usado).
     - Pontuações impossíveis são recusadas (máx. 100 por acerto, mín. 10 — no "responder falando", o acerto pelas opções vale de 10 a 25).
     - Apelidos com palavrões ou ofensas são recusados.
     - Limite geral de envios por minuto e intervalo mínimo por aparelho.
     - Guarda só: apelido, pontos, acertos, um código aleatório do aparelho e a data. Nada de IP, nome ou e-mail.

   Ranking por CLUBE (páginas dos clubes do media day, ex.: /juventus/): um Durable Object por clube ("clube:juventus"),
   chamado com ?modo=partida. Diferenças:
     - CADA PARTIDA é uma linha (não fica só a melhor do aparelho): vários atletas jogam no mesmo celular,
       e vários celulares podem jogar ao mesmo tempo, todos no mesmo ranking.
     - Nome ou apelido de até 24 caracteres; partidas com 0 acertos também entram.
     - A listagem da administração (acao:'listar') serve para revisar e levar o ranking ao site principal.
   ========================================================= */

const JOGOS = ['carreira', 'dois-clubes', 'intruso', 'escudo', 'escalacao', 'quiz'];
const TOP = 10;                    // linhas devolvidas por jogo
const GUARDA = 300;                // linhas guardadas por jogo (o resto é apagado)
const ENVIOS_POR_MINUTO = 120;     // limite geral
const INTERVALO_APARELHO = 20000;  // ms entre dois envios do mesmo aparelho, no mesmo jogo
const INTERVALO_PARTIDA = 5000;    // modo partida (clubes): ms entre dois envios do mesmo aparelho
const GUARDA_PARTIDAS = 5000;      // modo partida: linhas guardadas por jogo

/* palavrões/ofensas (comparados sem acento, com números trocados por letras e sem espaços/pontuação) */
const PROIBIDAS = ['porra', 'caralh', 'merda', 'puta', 'puto', 'buceta', 'boceta', 'xoxota', 'xereca', 'foder', 'fodase', 'foda',
  'fdp', 'pqp', 'vsf', 'vtnc', 'tnc', 'cacete', 'piroca', 'bosta', 'arrombad', 'corno', 'viado', 'viadao', 'viadinh', 'veado', 'bicha', 'otario',
  'babaca', 'retardad', 'macaco', 'macaca', 'nazi', 'hitler', 'estupr', 'pedof', 'cuzao', 'krl', 'fuck', 'shit', 'bitch', 'nigg'];
const PALAVRAS_SOLTAS = ['cu', 'pau', 'rola', 'pica', 'prr'];
function normalizar(s) {
  return s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase()
    .replace(/0/g, 'o').replace(/1/g, 'i').replace(/3/g, 'e').replace(/4/g, 'a').replace(/5/g, 's').replace(/7/g, 't')
    .replace(/@/g, 'a').replace(/\$/g, 's');
}
export function apelidoOfensivo(a) {
  /* palavras comuns que contêm um trecho proibido (computador, disputa...) */
  const n = normalizar(a), junto = n.replace(/[^a-z]/g, '').replace(/(com|de|re|im|dis)puta/g, '');
  if (PROIBIDAS.some(p => junto.includes(p))) return true;
  return n.split(/[^a-z]+/).some(w => PALAVRAS_SOLTAS.includes(w));
}

const resposta = (dados, status = 200) =>
  new Response(JSON.stringify(dados), { status, headers: { 'content-type': 'application/json; charset=utf-8' } });

export class Ranking {
  constructor(ctx, env) {
    this.ctx = ctx; this.env = env; this.sql = ctx.storage.sql; this.envios = [];
    this.sql.exec(`CREATE TABLE IF NOT EXISTS pontos (
      id INTEGER PRIMARY KEY AUTOINCREMENT, jogo TEXT NOT NULL, aparelho TEXT NOT NULL, apelido TEXT NOT NULL,
      pontos INTEGER NOT NULL, acertos INTEGER NOT NULL, total INTEGER NOT NULL, quando INTEGER NOT NULL, UNIQUE(jogo, aparelho))`);
    this.sql.exec('CREATE INDEX IF NOT EXISTS por_jogo ON pontos (jogo, pontos DESC)');
    this.sql.exec(`CREATE TABLE IF NOT EXISTS partidas (
      id INTEGER PRIMARY KEY AUTOINCREMENT, jogo TEXT NOT NULL, aparelho TEXT NOT NULL, apelido TEXT NOT NULL,
      pontos INTEGER NOT NULL, acertos INTEGER NOT NULL, total INTEGER NOT NULL, ref TEXT, quando INTEGER NOT NULL)`);
    this.sql.exec('CREATE INDEX IF NOT EXISTS partidas_jogo ON partidas (jogo, pontos DESC)');
    this.sql.exec('CREATE UNIQUE INDEX IF NOT EXISTS partidas_ref ON partidas (ref)');
    /* vídeo da partida (arquivo no R2): coluna acrescentada depois; em rankings já criados, é incluída aqui */
    if (!this.sql.exec("SELECT name FROM pragma_table_info('partidas') WHERE name = 'video'").toArray().length)
      this.sql.exec('ALTER TABLE partidas ADD COLUMN video TEXT');
  }

  topoPartidas() {
    const jogos = {};
    for (const j of JOGOS)
      jogos[j] = this.sql.exec('SELECT apelido, pontos FROM partidas WHERE jogo = ? ORDER BY pontos DESC, quando ASC LIMIT ?', j, TOP).toArray();
    return jogos;
  }

  /* modo partida: cada envio vira uma linha. "ref" é um código único da partida gerado pelo jogo:
     se o celular reenviar (internet instável), a mesma partida não entra duas vezes */
  enviarPartida(b) {
    const agora = Date.now();
    this.envios = this.envios.filter(t => agora - t < 60000);
    if (this.envios.length >= ENVIOS_POR_MINUTO) return resposta({ erro: 'Muitos envios agora. Tente daqui a pouco.' }, 429);
    const jogo = String(b.jogo || ''), aparelho = String(b.aparelho || ''), ref = String(b.ref || '');
    const apelido = String(b.apelido ?? '').normalize('NFC').replace(/[\u0000-\u001f\u007f-\u009f<>]/g, '').replace(/\s+/g, ' ').trim();
    const total = Number(b.total), acertos = Number(b.acertos), pontos = Number(b.pontos);
    const video = /^[a-z0-9-]{2,30}\/[a-z-]{4,12}\/\d{13}-[a-z0-9]{6}\.(webm|mp4)$/.test(String(b.video || '')) ? String(b.video) : null;
    if (!JOGOS.includes(jogo) || !/^[a-z0-9]{16,40}$/.test(aparelho) || !/^[a-z0-9]{12,40}$/.test(ref)) return resposta({ erro: 'Pedido inválido.' }, 400);
    if (apelido.length < 2 || apelido.length > 24) return resposta({ erro: 'O nome precisa ter de 2 a 24 caracteres.' }, 400);
    if (apelidoOfensivo(apelido)) return resposta({ erro: 'Este nome não é permitido. Escolha outro.' }, 400);
    const inteiros = [total, acertos, pontos].every(Number.isInteger);
    if (!inteiros || total < 4 || total > 15 || acertos < 0 || acertos > total || pontos < acertos * 10 || pontos > acertos * 100)
      return resposta({ erro: 'Pontuação inválida.' }, 400);
    let linha = this.sql.exec('SELECT id, jogo, pontos FROM partidas WHERE ref = ?', ref).toArray()[0];
    if (!linha) {
      const ult = this.sql.exec('SELECT MAX(quando) AS q FROM partidas WHERE aparelho = ?', aparelho).one().q;
      if (ult && agora - ult < INTERVALO_PARTIDA) return resposta({ erro: 'Aguarde alguns segundos para enviar de novo.' }, 429);
      this.envios.push(agora);
      const id = this.sql.exec('INSERT INTO partidas (jogo, aparelho, apelido, pontos, acertos, total, ref, video, quando) VALUES (?,?,?,?,?,?,?,?,?) RETURNING id',
        jogo, aparelho, apelido, pontos, acertos, total, ref, video, agora).one().id;
      this.sql.exec('DELETE FROM partidas WHERE jogo = ? AND id NOT IN (SELECT id FROM partidas WHERE jogo = ? ORDER BY pontos DESC, quando ASC LIMIT ?)', jogo, jogo, GUARDA_PARTIDAS);
      linha = { id, jogo, pontos };
    }
    /* empate: quem jogou antes fica na frente */
    const posicao = this.sql.exec('SELECT COUNT(*) AS n FROM partidas WHERE jogo = ? AND (pontos > ? OR (pontos = ? AND id < ?))', linha.jogo, linha.pontos, linha.pontos, linha.id).one().n + 1;
    return resposta({ ok: true, id: linha.id, posicao, jogos: this.topoPartidas() });
  }

  adminPartidas(b) {
    const jogo = b.jogo ? String(b.jogo) : null;
    if (jogo && !JOGOS.includes(jogo)) return resposta({ erro: 'Jogo desconhecido.' }, 400);
    const campos = 'id, jogo, apelido, pontos, acertos, total, quando';
    const conta = () => this.sql.exec('SELECT COUNT(*) AS n FROM partidas').one().n;
    if (b.acao === 'listar') {
      const linhas = jogo
        ? this.sql.exec(`SELECT ${campos} FROM partidas WHERE jogo = ? ORDER BY pontos DESC, quando ASC`, jogo).toArray()
        : this.sql.exec(`SELECT ${campos} FROM partidas ORDER BY jogo, pontos DESC, quando ASC`).toArray();
      return resposta({ ok: true, total: linhas.length, linhas: linhas.map(l => ({ ...l, quando: new Date(l.quando).toISOString() })) });
    }
    if (b.acao === 'videos') {
      /* nome e pontos de cada vídeo (página videos.html da equipe) */
      return resposta({ ok: true, linhas: this.sql.exec('SELECT id, jogo, apelido, pontos, acertos, total, video FROM partidas WHERE video IS NOT NULL').toArray() });
    }
    if (b.acao === 'apagar') { const a = conta(); this.sql.exec('DELETE FROM partidas WHERE id = ?', Number(b.id) | 0); return resposta({ ok: true, apagadas: a - conta() }); }
    if (b.acao === 'renomear') {
      const novo = String(b.apelido ?? '').normalize('NFC').replace(/[\u0000-\u001f\u007f-\u009f<>]/g, '').replace(/\s+/g, ' ').trim();
      if (novo.length < 2 || novo.length > 24) return resposta({ erro: 'O nome precisa ter de 2 a 24 caracteres.' }, 400);
      this.sql.exec('UPDATE partidas SET apelido = ? WHERE id = ?', novo, Number(b.id) | 0); return resposta({ ok: true });
    }
    if (b.acao === 'zerar') { const a = conta(); if (jogo) this.sql.exec('DELETE FROM partidas WHERE jogo = ?', jogo); else this.sql.exec('DELETE FROM partidas'); return resposta({ ok: true, apagadas: a - conta() }); }
    return resposta({ erro: 'Ação desconhecida (use listar, apagar, renomear ou zerar).' }, 400);
  }

  topo() {
    const jogos = {};
    for (const j of JOGOS)
      jogos[j] = this.sql.exec('SELECT apelido, pontos FROM pontos WHERE jogo = ? ORDER BY pontos DESC, quando ASC LIMIT ?', j, TOP).toArray();
    return jogos;
  }

  async fetch(req) {
    const u = new URL(req.url), p = u.pathname, partida = u.searchParams.get('modo') === 'partida';
    if (p === '/topo') return resposta({ ativo: true, jogos: partida ? this.topoPartidas() : this.topo() });

    let b = null;
    try { b = JSON.parse(await req.text()); } catch (e) { return resposta({ erro: 'Pedido inválido.' }, 400); }
    if (!b || typeof b !== 'object') return resposta({ erro: 'Pedido inválido.' }, 400);

    if (p === '/enviar' && partida) return this.enviarPartida(b);
    if (p === '/admin' && partida) {
      const chave = this.env.RANKING_CHAVE;
      if (!chave || String(b.chave || '') !== chave) return resposta({ erro: 'Chave inválida.' }, 403);
      return this.adminPartidas(b);
    }
    if (p === '/enviar') {
      const agora = Date.now();
      this.envios = this.envios.filter(t => agora - t < 60000);
      if (this.envios.length >= ENVIOS_POR_MINUTO) return resposta({ erro: 'Muitos envios agora. Tente daqui a pouco.' }, 429);
      const jogo = String(b.jogo || ''), aparelho = String(b.aparelho || '');
      const apelido = String(b.apelido ?? '').normalize('NFC').replace(/[\u0000-\u001f\u007f-\u009f<>]/g, '').replace(/\s+/g, ' ').trim();
      const total = Number(b.total), acertos = Number(b.acertos), pontos = Number(b.pontos);
      if (!JOGOS.includes(jogo) || !/^[a-z0-9]{16,40}$/.test(aparelho)) return resposta({ erro: 'Pedido inválido.' }, 400);
      if (apelido.length < 2 || apelido.length > 16) return resposta({ erro: 'O apelido precisa ter de 2 a 16 caracteres.' }, 400);
      if (apelidoOfensivo(apelido)) return resposta({ erro: 'Este apelido não é permitido. Escolha outro.' }, 400);
      const inteiros = [total, acertos, pontos].every(Number.isInteger);
      if (!inteiros || total < 4 || total > 15 || acertos < 1 || acertos > total || pontos < acertos * 10 || pontos > acertos * 100)
        return resposta({ erro: 'Pontuação inválida.' }, 400);
      const ant = this.sql.exec('SELECT pontos, quando FROM pontos WHERE jogo = ? AND aparelho = ?', jogo, aparelho).toArray()[0];
      if (ant && agora - ant.quando < INTERVALO_APARELHO) return resposta({ erro: 'Aguarde alguns segundos para enviar de novo.' }, 429);
      this.envios.push(agora);
      if (!ant)
        this.sql.exec('INSERT INTO pontos (jogo, aparelho, apelido, pontos, acertos, total, quando) VALUES (?,?,?,?,?,?,?)', jogo, aparelho, apelido, pontos, acertos, total, agora);
      else if (pontos > ant.pontos)
        this.sql.exec('UPDATE pontos SET apelido = ?, pontos = ?, acertos = ?, total = ?, quando = ? WHERE jogo = ? AND aparelho = ?', apelido, pontos, acertos, total, agora, jogo, aparelho);
      else
        this.sql.exec('UPDATE pontos SET apelido = ?, quando = ? WHERE jogo = ? AND aparelho = ?', apelido, agora, jogo, aparelho);
      /* mantém só as GUARDA melhores de cada jogo */
      this.sql.exec('DELETE FROM pontos WHERE jogo = ? AND id NOT IN (SELECT id FROM pontos WHERE jogo = ? ORDER BY pontos DESC, quando ASC LIMIT ?)', jogo, jogo, GUARDA);
      const melhor = Math.max(pontos, ant ? ant.pontos : 0);
      const posicao = this.sql.exec('SELECT COUNT(*) AS n FROM pontos WHERE jogo = ? AND pontos > ?', jogo, melhor).one().n + 1;
      return resposta({ ok: true, posicao, melhor, recorde: !ant || pontos > ant.pontos, jogos: this.topo() });
    }

    if (p === '/admin') {
      const chave = this.env.RANKING_CHAVE;
      if (!chave || String(b.chave || '') !== chave) return resposta({ erro: 'Chave inválida.' }, 403);
      const jogo = b.jogo ? String(b.jogo) : null;
      if (jogo && !JOGOS.includes(jogo)) return resposta({ erro: 'Jogo desconhecido.' }, 400);
      const campos = 'id, jogo, apelido, pontos, acertos, total, quando';
      if (b.acao === 'listar') {
        const linhas = jogo
          ? this.sql.exec(`SELECT ${campos} FROM pontos WHERE jogo = ? ORDER BY pontos DESC`, jogo).toArray()
          : this.sql.exec(`SELECT ${campos} FROM pontos ORDER BY jogo, pontos DESC`).toArray();
        return resposta({ ok: true, total: linhas.length, linhas: linhas.map(l => ({ ...l, quando: new Date(l.quando).toISOString() })) });
      }
      if (b.acao === 'apagar') {
        const antes = this.sql.exec('SELECT COUNT(*) AS n FROM pontos').one().n;
        this.sql.exec('DELETE FROM pontos WHERE id = ?', Number(b.id) | 0);
        return resposta({ ok: true, apagadas: antes - this.sql.exec('SELECT COUNT(*) AS n FROM pontos').one().n });
      }
      if (b.acao === 'zerar') {
        const antes = this.sql.exec('SELECT COUNT(*) AS n FROM pontos').one().n;
        if (jogo) this.sql.exec('DELETE FROM pontos WHERE jogo = ?', jogo); else this.sql.exec('DELETE FROM pontos');
        return resposta({ ok: true, apagadas: antes - this.sql.exec('SELECT COUNT(*) AS n FROM pontos').one().n });
      }
      return resposta({ erro: 'Ação desconhecida (use listar, apagar ou zerar).' }, 400);
    }
    return resposta({ erro: 'Endereço não encontrado.' }, 404);
  }
}
