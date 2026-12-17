/* =========================================================
   Servidor das salas "Jogar com amigos" — Desafio Futebol Paulista
   Cloudflare Worker + Durable Object (uma instância por sala).

   Rotas (todas com CORS):
     POST /api/salas                 {jogo, apelido}      -> {codigo, token}
     GET  /api/salas/:codigo                              -> {jogo, fase, cheia, jogadores:[apelidos]}
     POST /api/salas/:codigo/entrar  {apelido} | {token}  -> {token}
     GET  /api/salas/:codigo/ws?token=...                 -> WebSocket da sala

   Páginas dos clubes (CLUBES no wrangler.toml, ex.: "juventus"):
     GET/POST /api/ranking?clube=juventus        -> ranking do clube, uma linha por partida (ver ranking.js)
     Vídeos das partidas (R2 privado, binding VIDEOS; VIDEOS_ATIVO = "nao" recusa novos envios):
     POST /api/video/iniciar   {arquivo}                          -> {chave, uploadId}   (envio em partes)
     PUT  /api/video/parte?chave=..&uploadId=..&n=1  (bytes)     -> {n, etag}
     POST /api/video/concluir  {chave, uploadId, partes:[{n,etag}]} -> {ok}
     POST /api/video/admin     {chave, clube, acao:'listar'|'apagar', arquivo?}   (página videos.html da equipe)
     GET  /api/video/baixar?arquivo=..   cabeçalho x-chave: <RANKING_CHAVE>
     POST     /api/ranking/admin?clube=juventus  -> listar/apagar/renomear/zerar (página ranking-clubes.html)

   Mensagens do jogo -> servidor: {tipo:'ping'} {tipo:'comecar', rodadas} {tipo:'resposta', i, valor, ms} {tipo:'sair'}
                                  {tipo:'proxima', jogo}  (quem criou a sala, depois do fim: nova partida na mesma sala,
                                                           com o placar geral somando as partidas)
   Mensagens servidor -> jogo:    {tipo:'estado', ...} {tipo:'erro', msg}
                                  {tipo:'aviso', evento:'saiu', apelido, restantes, novoCriador, souCriador}

   Privacidade: só o apelido é guardado, e a sala inteira é apagada sozinha
   (APAGA_DEPOIS_DO_FIM depois do fim da partida, ou ESPERA_MAX se a partida nunca começar).
   ========================================================= */

const MAX_JOGADORES = 8;
const MIN_JOGADORES = 2;
const TEMPO_RODADA = 20;                       // segundos por rodada (igual ao jogo)
const CONTAGEM_MS = 4000;                      // tempo entre "Começar partida" e a 1ª rodada
const ESPERA_MAX = 2 * 60 * 60 * 1000;         // sala que não começa em 2 h é apagada
const APAGA_DEPOIS_DO_FIM = 30 * 60 * 1000;    // ranking fica disponível por 30 min (se ninguém começar outra partida)
const FOLGA_POR_RODADA = 6000;                 // animações entre rodadas
const JOGOS = ['carreira', 'dois-clubes', 'intruso', 'escudo', 'escalacao', 'quiz'];
const PARTE_MAX = 25 * 1024 * 1024;           // vídeos: tamanho máximo de cada parte
const PARTES_MAX = 40;                         // vídeos: até ~1 GB por arquivo
const LETRAS = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'; // sem 0/O e 1/I, que confundem

/* ---------- utilitários ---------- */
function cors(req, env) {
  const origem = req.headers.get('Origin') || '';
  const permitidas = String(env.ORIGENS || '*').split(',').map(s => s.trim()).filter(Boolean);
  const ok = permitidas.includes('*') ? '*' : (permitidas.includes(origem) ? origem : permitidas[0] || '');
  return {
    'Access-Control-Allow-Origin': ok,
    'Access-Control-Allow-Methods': 'GET, POST, PUT, OPTIONS',
    'Access-Control-Allow-Headers': 'content-type, x-chave',
    'Access-Control-Max-Age': '86400',
    'Vary': 'Origin',
  };
}
const json = (dados, status = 200, extra = {}) =>
  new Response(JSON.stringify(dados), { status, headers: { 'content-type': 'application/json; charset=utf-8', ...extra } });
const comCabecalhos = (r, extra) => { const n = new Response(r.body, r); Object.entries(extra).forEach(([k, v]) => n.headers.set(k, v)); return n; };
const sorteio = (n, alfabeto) => { const b = crypto.getRandomValues(new Uint8Array(n)); return [...b].map(x => alfabeto[x % alfabeto.length]).join(''); };
const novoCodigo = () => sorteio(5, LETRAS);
const novoToken = () => sorteio(32, 'abcdefghijklmnopqrstuvwxyz0123456789');

function limparApelido(a) {
  const s = String(a ?? '').normalize('NFC').replace(/[\u0000-\u001f\u007f-\u009f<>]/g, '').replace(/\s+/g, ' ').trim();
  return s.length >= 2 && s.length <= 16 ? s : null;
}
/* rodadas montadas por quem criou a sala: guarda só textos, números, sim/não, listas e objetos simples */
function limparValor(v, prof = 0) {
  if (prof > 5) return undefined;
  if (typeof v === 'string') return v.slice(0, 300);
  if (typeof v === 'number') return Number.isFinite(v) ? v : undefined;
  if (typeof v === 'boolean' || v === null) return v;
  if (Array.isArray(v)) return v.slice(0, 40).map(x => limparValor(x, prof + 1)).filter(x => x !== undefined);
  if (typeof v === 'object') {
    const o = {};
    for (const [k, x] of Object.entries(v).slice(0, 40)) { const y = limparValor(x, prof + 1); if (y !== undefined && /^[\w-]{1,30}$/.test(k)) o[k] = y; }
    return o;
  }
  return undefined;
}
function validarRodadas(rod) {
  if (!Array.isArray(rod) || rod.length < 4 || rod.length > 15) return null;
  const limpas = rod.map(r => limparValor(r));
  const ok = limpas.every(r => r && typeof r.certa === 'string' && Array.isArray(r.opcoes) && r.opcoes.length >= 2 && r.opcoes.length <= 6 && r.opcoes.includes(r.certa));
  return ok ? limpas : null;
}
const pontosAcerto = ms => Math.round(50 + 50 * Math.pow(Math.max(0, TEMPO_RODADA - ms / 1000) / TEMPO_RODADA, 1.5));
async function lerCorpo(req) {
  const t = await req.text();
  if (t.length > 200000) return null;
  try { return JSON.parse(t || '{}'); } catch (e) { return null; }
}

/* ---------- Worker: recebe as chamadas e repassa para a sala ---------- */
export default {
  async fetch(req, env) {
    const url = new URL(req.url), h = cors(req, env);
    if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers: h });
    /* navegador em outro site (Origin fora de ORIGENS): recusa, inclusive o WebSocket */
    const origem = req.headers.get('Origin'), permitidas = String(env.ORIGENS || '*').split(',').map(s => s.trim());
    if (origem && !permitidas.includes('*') && !permitidas.includes(origem)) return json({ erro: 'Origem não autorizada.' }, 403, h);
    if (url.pathname === '/' || url.pathname === '/api') return json({ ok: true, servico: 'salas do Desafio Futebol Paulista' }, 200, h);
    /* ranking de teste do jogo individual (ver ranking.js); RANKING_ATIVO = "nao" desliga sem apagar nada */
    const mr = url.pathname.match(/^\/api\/ranking(\/admin)?\/?$/);
    if (mr) {
      /* ?clube=juventus: ranking da página do clube (uma linha por partida); sem clube: ranking de teste do site principal */
      const clube = url.searchParams.get('clube');
      if (clube && !clubeValido(clube, env)) return json({ erro: 'Clube desconhecido.' }, 404, h);
      if (!clube && String(env.RANKING_ATIVO || 'sim') === 'nao' && !mr[1]) return json({ ativo: false, jogos: {} }, 200, h);
      const rk = env.RANKING.get(env.RANKING.idFromName(clube ? 'clube:' + clube : 'geral')), q = clube ? '?modo=partida' : '';
      if (req.method === 'GET' && !mr[1]) return comCabecalhos(await rk.fetch('https://ranking/topo' + q), { ...h, 'Cache-Control': 'no-store' });
      if (req.method !== 'POST') return json({ erro: 'Use POST.' }, 405, h);
      const t = await req.text();
      if (t.length > 2000) return json({ erro: 'Pedido inválido.' }, 400, h);
      return comCabecalhos(await rk.fetch((mr[1] ? 'https://ranking/admin' : 'https://ranking/enviar') + q, { method: 'POST', body: t }), h);
    }
    if (url.pathname.startsWith('/api/video/')) return comCabecalhos(await rotaVideo(req, env, url), h);
    const m = url.pathname.match(/^\/api\/salas(?:\/([A-Za-z0-9]{5}))?(\/entrar|\/ws)?\/?$/);
    if (!m) return json({ erro: 'Endereço não encontrado.' }, 404, h);
    const codigo = m[1] && m[1].toUpperCase(), acao = m[2] || '';
    const sala = c => env.SALAS.get(env.SALAS.idFromName(c));

    if (!codigo) {
      if (req.method !== 'POST') return json({ erro: 'Use POST para criar uma sala.' }, 405, h);
      const corpo = await lerCorpo(req);
      if (!corpo) return json({ erro: 'Pedido inválido.' }, 400, h);
      for (let t = 0; t < 6; t++) {
        const c = novoCodigo();
        const r = await sala(c).fetch('https://sala/criar', { method: 'POST', body: JSON.stringify({ ...corpo, codigo: c }) });
        if (r.status !== 409) return comCabecalhos(r, h);
      }
      return json({ erro: 'Não foi possível criar a sala agora. Tente de novo.' }, 503, h);
    }
    if (acao === '/ws') {
      if (req.headers.get('Upgrade') !== 'websocket') return json({ erro: 'Esperava uma conexão WebSocket.' }, 426, h);
      return sala(codigo).fetch(new Request('https://sala/ws' + url.search, req));
    }
    if (acao === '/entrar') {
      if (req.method !== 'POST') return json({ erro: 'Use POST para entrar na sala.' }, 405, h);
      const corpo = await lerCorpo(req);
      if (!corpo) return json({ erro: 'Pedido inválido.' }, 400, h);
      return comCabecalhos(await sala(codigo).fetch('https://sala/entrar', { method: 'POST', body: JSON.stringify(corpo) }), h);
    }
    return comCabecalhos(await sala(codigo).fetch('https://sala/info'), h);
  },
};

/* ---------- Páginas dos clubes: vídeos das partidas no R2 (bucket privado) ---------- */
const ARQUIVO_OK = /^([a-z0-9-]{2,30})\/(carreira|dois-clubes|intruso|escudo|escalacao|quiz)\/(\d{13}-[a-z0-9]{6})\.(webm|mp4)$/;
const chaveAdminOk = (v, env) => !!env.RANKING_CHAVE && String(v || '') === env.RANKING_CHAVE;
async function rotaVideo(req, env, url) {
  if (!env.VIDEOS) return json({ erro: 'Armazenamento de vídeos não configurado.' }, 503);
  const acao = url.pathname.replace(/^\/api\/video\//, '').replace(/\/$/, '');
  const enviosOk = String(env.VIDEOS_ATIVO || 'sim') !== 'nao';

  if (acao === 'parte' && req.method === 'PUT') {
    if (!enviosOk) return json({ erro: 'Envio de vídeos desligado.' }, 403);
    const arq = url.searchParams.get('chave') || '', up = url.searchParams.get('uploadId') || '', n = Number(url.searchParams.get('n'));
    const tam = Number(req.headers.get('content-length') || 0);
    if (!ARQUIVO_OK.test(arq) || !up || !Number.isInteger(n) || n < 1 || n > PARTES_MAX) return json({ erro: 'Pedido inválido.' }, 400);
    if (!tam || tam > PARTE_MAX) return json({ erro: 'Parte grande demais.' }, 413);
    try { const parte = await env.VIDEOS.resumeMultipartUpload(arq, up).uploadPart(n, req.body); return json({ n: parte.partNumber, etag: parte.etag }); }
    catch (e) { return json({ erro: 'Falha ao gravar a parte.' }, 500); }
  }
  if (req.method === 'GET' && acao === 'baixar') {
    if (!chaveAdminOk(req.headers.get('x-chave'), env)) return json({ erro: 'Chave inválida.' }, 403);
    const arq = url.searchParams.get('arquivo') || '';
    if (!ARQUIVO_OK.test(arq)) return json({ erro: 'Pedido inválido.' }, 400);
    const o = await env.VIDEOS.get(arq);
    if (!o) return json({ erro: 'Vídeo não encontrado.' }, 404);
    return new Response(o.body, { headers: { 'content-type': o.httpMetadata?.contentType || 'video/webm', 'content-length': String(o.size), 'cache-control': 'no-store' } });
  }
  if (req.method !== 'POST') return json({ erro: 'Use POST.' }, 405);
  const b = await lerCorpo(req);
  if (!b) return json({ erro: 'Pedido inválido.' }, 400);

  if (acao === 'iniciar') {
    if (!enviosOk) return json({ erro: 'Envio de vídeos desligado.' }, 403);
    const arq = String(b.arquivo || ''), m = arq.match(ARQUIVO_OK);
    if (!m || !clubeValido(m[1], env)) return json({ erro: 'Pedido inválido.' }, 400);
    const up = await env.VIDEOS.createMultipartUpload(arq, {
      httpMetadata: { contentType: m[4] === 'mp4' ? 'video/mp4' : 'video/webm' }, customMetadata: { clube: m[1], jogo: m[2] } });
    return json({ chave: arq, uploadId: up.uploadId });
  }
  if (acao === 'concluir') {
    const arq = String(b.chave || ''), up = String(b.uploadId || '');
    const partes = Array.isArray(b.partes) ? b.partes.slice(0, PARTES_MAX).map(p => ({ partNumber: Number(p.n), etag: String(p.etag || '') })) : [];
    if (!ARQUIVO_OK.test(arq) || !up || !partes.length) return json({ erro: 'Pedido inválido.' }, 400);
    try { await env.VIDEOS.resumeMultipartUpload(arq, up).complete(partes); return json({ ok: true }); }
    catch (e) { return json({ erro: 'Falha ao concluir o envio.' }, 500); }
  }
  if (acao === 'admin') {
    if (!chaveAdminOk(b.chave, env)) return json({ erro: 'Chave inválida.' }, 403);
    const clube = String(b.clube || '');
    if (!clubeValido(clube, env)) return json({ erro: 'Clube desconhecido.' }, 400);
    if (b.acao === 'listar') {
      const objs = []; let cursor;
      do { const r = await env.VIDEOS.list({ prefix: clube + '/', cursor, limit: 1000 }); objs.push(...r.objects); cursor = r.truncated ? r.cursor : null; } while (cursor && objs.length < 5000);
      /* junta com o ranking do clube: nome e pontos de cada vídeo */
      const rk = env.RANKING.get(env.RANKING.idFromName('clube:' + clube));
      const d = await (await rk.fetch('https://ranking/admin?modo=partida', { method: 'POST', body: JSON.stringify({ chave: b.chave, acao: 'videos' }) })).json();
      const porVideo = new Map((d.linhas || []).map(l => [l.video, l]));
      const lista = objs.map(o => { const l = porVideo.get(o.key) || {}, m = o.key.match(ARQUIVO_OK);
        return { arquivo: o.key, jogo: m ? m[2] : '', tamanho: o.size, quando: o.uploaded, apelido: l.apelido || null, pontos: l.pontos ?? null, acertos: l.acertos ?? null, total: l.total ?? null }; })
        .sort((a, b) => String(b.quando).localeCompare(String(a.quando)));
      return json({ ok: true, videos: lista });
    }
    if (b.acao === 'apagar') {
      const arq = String(b.arquivo || '');
      if (!ARQUIVO_OK.test(arq) || !arq.startsWith(clube + '/')) return json({ erro: 'Pedido inválido.' }, 400);
      await env.VIDEOS.delete(arq); return json({ ok: true });
    }
    return json({ erro: 'Ação desconhecida.' }, 400);
  }
  return json({ erro: 'Endereço não encontrado.' }, 404);
}

const clubeValido = (c, env) => /^[a-z0-9-]{2,30}$/.test(c) && String(env.CLUBES || '').split(',').map(s => s.trim()).includes(c);

/* ---------- Durable Object do ranking de teste ---------- */
export { Ranking } from './ranking.js';

/* ---------- Durable Object: uma sala ---------- */
export class Sala {
  constructor(ctx, env) {
    this.ctx = ctx; this.env = env; this.s = null;
    ctx.blockConcurrencyWhile(async () => { this.s = (await ctx.storage.get('sala')) || null; });
  }
  salvar() { return this.ctx.storage.put('sala', this.s); }
  ativos() { return this.s.jogadores.filter(j => !j.saiu); }
  jogador(id) { return this.s.jogadores.find(j => j.id === id && !j.saiu); }
  conectado(id) { return this.ctx.getWebSockets(id).some(ws => ws.readyState === 1); }
  total() { return this.s.rodadas ? this.s.rodadas.length : 0; }

  async fetch(req) {
    const url = new URL(req.url), p = url.pathname;

    if (p === '/criar') {
      if (this.s) return json({}, 409);
      const b = JSON.parse(await req.text());
      const apelido = limparApelido(b.apelido);
      if (!apelido) return json({ erro: 'O apelido precisa ter de 2 a 16 caracteres.' }, 400);
      if (!JOGOS.includes(b.jogo)) return json({ erro: 'Jogo desconhecido.' }, 400);
      const id = novoToken();
      this.s = { codigo: b.codigo, jogo: b.jogo, fase: 'espera', criada: Date.now(), inicio: 0, rodadas: null,
        jogadores: [{ id, apelido, criador: true, saiu: false, respostas: [] }] };
      await this.salvar();
      await this.ctx.storage.setAlarm(Date.now() + ESPERA_MAX);
      return json({ codigo: b.codigo, token: id });
    }

    if (!this.s) return json({ erro: 'Sala não encontrada. Confira o link ou crie uma nova sala.' }, 404);

    if (p === '/info') {
      const at = this.ativos();
      return json({ jogo: this.s.jogo, fase: this.s.fase, cheia: at.length >= MAX_JOGADORES, jogadores: at.map(j => j.apelido) });
    }

    if (p === '/entrar') {
      const b = JSON.parse(await req.text());
      if (b.token) {
        const j = this.jogador(String(b.token));
        return j ? json({ token: j.id }) : json({ erro: 'Você não está mais nesta sala.' }, 403);
      }
      if (this.s.fase !== 'espera') return json({ erro: this.s.fase === 'fim' ? 'Esta partida já terminou.' : 'A partida desta sala já começou.' }, 409);
      const apelido = limparApelido(b.apelido);
      if (!apelido) return json({ erro: 'O apelido precisa ter de 2 a 16 caracteres.' }, 400);
      const at = this.ativos();
      if (at.length >= MAX_JOGADORES) return json({ erro: 'A sala está cheia.' }, 409);
      if (at.some(j => j.apelido.toLowerCase() === apelido.toLowerCase())) return json({ erro: 'Já tem alguém com esse apelido na sala. Escolha outro.' }, 409);
      const id = novoToken();
      this.s.jogadores.push({ id, apelido, criador: false, saiu: false, respostas: [] });
      await this.salvar(); this.transmitir();
      return json({ token: id });
    }

    if (p === '/ws') {
      const j = this.jogador(url.searchParams.get('token') || '');
      if (!j) return new Response('Token inválido', { status: 403 });
      const par = new WebSocketPair(), [cliente, servidor] = Object.values(par);
      this.ctx.acceptWebSocket(servidor, [j.id]);
      this.transmitir();
      return new Response(null, { status: 101, webSocket: cliente });
    }
    return json({ erro: 'Endereço não encontrado.' }, 404);
  }

  /* estado da sala do ponto de vista de um jogador */
  estadoPara(eu) {
    const s = this.s, total = this.total();
    const e = { tipo: 'estado', fase: s.fase, jogo: s.jogo, max: MAX_JOGADORES, min: MIN_JOGADORES, souCriador: !!eu.criador, agora: Date.now(),
      jogadores: this.ativos().map(j => ({ apelido: j.apelido, voce: j.id === eu.id, criador: j.criador, conectado: this.conectado(j.id),
        rodada: j.respostas.length, terminou: total > 0 && j.respostas.length >= total })) };
    if (s.fase === 'jogo') {
      const terminou = eu.respostas.length >= total;
      Object.assign(e, { terminou, inicio: s.inicio, respondidas: eu.respostas.length, pontos: eu.respostas.reduce((a, r) => a + r.pts, 0) });
      if (!terminou) e.rodadas = s.rodadas;
    }
    if (s.fase === 'fim') Object.assign(e, { total, ranking: this.ranking(eu) });
    if (s.partidas) Object.assign(e, { partidas: s.partidas, geral: this.geral(eu) });
    return e;
  }
  /* placar geral: soma de todas as partidas já encerradas nesta sala */
  geral(eu) {
    return this.s.jogadores.filter(j => !j.saiu || j.acumPts > 0)
      .map(j => ({ apelido: j.apelido, voce: j.id === eu.id, pontos: j.acumPts || 0, acertos: j.acumAcertos || 0, partidas: j.partidas || 0 }))
      .sort((a, b) => b.pontos - a.pontos || b.acertos - a.acertos);
  }
  ranking(eu) {
    const total = this.total();
    return this.s.jogadores.filter(j => j.respostas.length > 0 || !j.saiu)
      .map(j => ({ apelido: j.apelido, voce: j.id === eu.id, pontos: j.respostas.reduce((a, r) => a + r.pts, 0),
        acertos: j.respostas.filter(r => r.certo).length, completo: j.respostas.length >= total }))
      .sort((a, b) => b.pontos - a.pontos || b.acertos - a.acertos);
  }
  transmitir() {
    if (!this.s) return;
    for (const ws of this.ctx.getWebSockets()) {
      const j = this.jogador(this.ctx.getTags(ws)[0]);
      if (!j || ws.readyState !== 1) continue;
      try { ws.send(JSON.stringify(this.estadoPara(j))); } catch (e) {}
    }
  }
  avisar(dados) {
    for (const ws of this.ctx.getWebSockets()) {
      const j = this.jogador(this.ctx.getTags(ws)[0]);
      if (!j || ws.readyState !== 1) continue;
      try { ws.send(JSON.stringify({ tipo: 'aviso', ...dados, souCriador: !!j.criador })); } catch (e) {}
    }
  }
  erro(ws, msg) { try { ws.send(JSON.stringify({ tipo: 'erro', msg })); } catch (e) {} }

  async webSocketMessage(ws, texto) {
    if (!this.s) { try { ws.close(4000, 'sala encerrada'); } catch (e) {} return; }
    const j = this.jogador(this.ctx.getTags(ws)[0]);
    if (!j) { try { ws.close(4001, 'sala encerrada'); } catch (e) {} return; }
    if (typeof texto !== 'string' || texto.length > 200000) return;
    let m; try { m = JSON.parse(texto); } catch (e) { return; }

    if (m.tipo === 'ping') { try { ws.send('{"tipo":"pong"}'); } catch (e) {} return; }

    if (m.tipo === 'comecar') {
      if (!j.criador) return this.erro(ws, 'Só quem criou a sala pode começar a partida.');
      if (this.s.fase !== 'espera') return;
      if (this.ativos().length < MIN_JOGADORES) return this.erro(ws, `São necessárias pelo menos ${MIN_JOGADORES} pessoas na sala.`);
      const rod = validarRodadas(m.rodadas);
      if (!rod) return this.erro(ws, 'Não foi possível preparar as rodadas. Tente de novo.');
      this.s.rodadas = rod; this.s.fase = 'jogo'; this.s.inicio = Date.now() + CONTAGEM_MS;
      this.ativos().forEach(x => { x.respostas = []; });
      await this.salvar();
      /* prazo máximo da partida: quem sumiu no meio não segura o ranking dos outros */
      await this.ctx.storage.setAlarm(this.s.inicio + rod.length * (TEMPO_RODADA * 1000 + FOLGA_POR_RODADA) + 60000);
      this.transmitir(); return;
    }

    if (m.tipo === 'resposta') {
      if (this.s.fase !== 'jogo') return;
      const total = this.total(), i = Number(m.i);
      if (i !== j.respostas.length || i >= total) return;          // fora de ordem ou repetida
      const valor = typeof m.valor === 'string' ? m.valor : null;
      const ms = Math.min(TEMPO_RODADA * 1000, Math.max(0, Number(m.ms) || 0));
      const certo = valor !== null && valor === this.s.rodadas[i].certa;
      j.respostas.push({ certo, pts: certo ? pontosAcerto(ms) : 0 });
      await this.verificarFim(); await this.salvar(); this.transmitir(); return;
    }

    if (m.tipo === 'proxima') {
      if (!j.criador) return this.erro(ws, 'Só quem criou a sala pode escolher a próxima partida.');
      if (this.s.fase !== 'fim') return;
      const jogo = JOGOS.includes(m.jogo) ? m.jogo : this.s.jogo;
      this.s.jogadores = this.s.jogadores.filter(x => !x.saiu);
      this.s.jogadores.forEach(x => { x.respostas = []; });
      Object.assign(this.s, { fase: 'espera', jogo, rodadas: null, inicio: 0 });
      await this.salvar();
      await this.ctx.storage.setAlarm(Date.now() + ESPERA_MAX);
      this.transmitir(); return;
    }

    if (m.tipo === 'sair') {
      if (this.s.fase === 'espera') this.s.jogadores = this.s.jogadores.filter(x => x !== j);
      else j.saiu = true;
      /* quem criou a sala saiu: a próxima pessoa da lista passa a comandar */
      let novoCriador = null;
      if (j.criador) { j.criador = false; const prox = this.ativos()[0]; if (prox) { prox.criador = true; novoCriador = prox.apelido; } }
      try { ws.close(1000, 'saiu'); } catch (e) {}
      if (!this.ativos().length) return this.apagar();
      await this.verificarFim(); await this.salvar(); this.transmitir();
      /* avisa quem ficou (o jogo mostra a notificação) */
      this.avisar({ evento: 'saiu', apelido: j.apelido, restantes: this.ativos().length, novoCriador });
      return;
    }
  }
  async verificarFim() {
    if (this.s.fase !== 'jogo') return;
    const total = this.total();
    if (this.ativos().every(x => x.respostas.length >= total)) await this.encerrarPartida();
  }
  async encerrarPartida() {
    this.s.fase = 'fim'; this.s.fimEm = Date.now(); this.s.partidas = (this.s.partidas || 0) + 1;
    for (const j of this.s.jogadores) {
      if (!j.respostas.length) continue;
      j.acumPts = (j.acumPts || 0) + j.respostas.reduce((a, r) => a + r.pts, 0);
      j.acumAcertos = (j.acumAcertos || 0) + j.respostas.filter(r => r.certo).length;
      j.partidas = (j.partidas || 0) + 1;
    }
    await this.ctx.storage.setAlarm(Date.now() + APAGA_DEPOIS_DO_FIM);
  }
  async webSocketClose(ws, code) {
    try { ws.close(code === 1005 ? 1000 : code, 'fechado'); } catch (e) {}
    this.transmitir();
  }
  async webSocketError() { this.transmitir(); }

  async alarm() {
    if (!this.s) return;
    if (this.s.fase === 'jogo') { await this.encerrarPartida(); await this.salvar(); this.transmitir(); return; }
    await this.apagar();
  }
  /* apaga tudo (apelidos, respostas, rodadas) e fecha as conexões */
  async apagar() {
    for (const ws of this.ctx.getWebSockets()) { try { ws.close(4000, 'sala encerrada'); } catch (e) {} }
    this.s = null;
    await this.ctx.storage.deleteAlarm();
    await this.ctx.storage.deleteAll();
  }
}
