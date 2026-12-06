/* =========================================================
   RESPONDER FALANDO (teste) — "Quem é o jogador?" e "Adivinhe o escudo"

   1) Reconhecimento: usa o serviço de voz do próprio navegador (Web Speech API).
      No Chrome o áudio é transcrito pelo Google; no Safari, pela Apple. O jogo não grava nem envia o áudio.
   2) Comparação: o que foi ouvido é comparado com TODOS os nomes conhecidos (jogadores ou clubes),
      com tolerância a acento, grafia e pronúncia. Só conta como acerto se o nome mais parecido com
      o que foi falado for a resposta certa — assim "Ronaldo" não vale como "Ronaldão".
   3) Apelidos e formas alternativas: dados/apelidos.csv (Tipo, Nome, Apelidos separados por |),
      mais variações automáticas (sobrenome ou prenome quando são únicos na base, nome sem "-SP").
   ========================================================= */
const VOZ_JOGOS = ['carreira', 'escudo'];
const VOZ_SEG_SO_FALA = 20;  /* segundos só com a pergunta, antes de as opções aparecerem */
const VOZ_SEG_EXTRA = 10;    /* com resposta falada, a rodada ganha 10 s (20 s falando + 10 s com as opções) */
const VOZ_PTS_OPCAO = [10, 25]; /* acerto pelas opções, depois da fase falada: de 10 a 25 pontos, conforme a rapidez */
const VOZ_API = window.SpeechRecognition || window.webkitSpeechRecognition || null;
const OUVIR = {ok: !!VOZ_API, rec: null, ligado: false, ouvido: '', alternativas: [], aoOuvir: null, erro: '', falhas: 0, apelidos: null, vocab: {}};

/* ---------- texto ---------- */
const vozNorm = s => String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z0-9 ]/g, ' ').replace(/\s+/g, ' ').trim();
/* chave "fonética" simples do português: aproxima grafias que soam igual (Soteldo/Sotelo não, mas Yeferson/Jeferson, Cebolinha/Sebolinha, Philippe/Felipe sim) */
function vozFone(s) {
  let t = ' ' + vozNorm(s) + ' ';
  t = t.replace(/ph/g, 'f').replace(/th/g, 't').replace(/y/g, 'i').replace(/w/g, 'v').replace(/k/g, 'c').replace(/ck/g, 'c')
    .replace(/sh/g, 'x').replace(/ch/g, 'x').replace(/lh/g, 'li').replace(/nh/g, 'ni')
    .replace(/qu/g, 'c').replace(/gu([ei])/g, 'g$1').replace(/g([ei])/g, 'j$1')
    .replace(/sc([ei])/g, 's$1').replace(/c([ei])/g, 's$1').replace(/z/g, 's').replace(/h/g, '')
    .replace(/([a-z])\1+/g, '$1')
    .replace(/ i([aeou])/g, ' j$1')            /* Yeferson -> Jeferson */
    .replace(/n /g, 'm ').replace(/l /g, 'u ')  /* final: Gil/Giu, Tevez/Teves */
    .replace(/e /g, 'i ').replace(/o /g, 'u ');  /* vogais finais átonas */
  return t.trim();
}
function lev(a, b) {
  if (a === b) return 0; if (!a.length) return b.length; if (!b.length) return a.length;
  let ant = Array.from({length: b.length + 1}, (_, i) => i), cur = new Array(b.length + 1);
  for (let i = 1; i <= a.length; i++) {
    cur[0] = i;
    for (let j = 1; j <= b.length; j++) cur[j] = Math.min(ant[j] + 1, cur[j - 1] + 1, ant[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    [ant, cur] = [cur, ant];
  }
  return ant[b.length];
}
/* parecença de 0 a 1 entre duas chaves fonéticas; nomes curtos precisam ser iguais */
function parecenca(a, b) {
  const n = Math.max(a.length, b.length); if (!n) return 0;
  if (n <= 3) return a === b ? 1 : 0;
  return 1 - lev(a, b) / n;
}
const vozLimiar = n => n <= 3 ? 1 : n <= 5 ? .75 : .8;

/* ---------- vocabulário: cada nome com suas formas aceitas ---------- */
async function vozCarregarApelidos() {
  if (OUVIR.apelidos) return OUVIR.apelidos;
  OUVIR.apelidos = {clube: {}, jogador: {}};
  try {
    const t = await fetch('dados/apelidos.csv', {cache: 'no-cache'}).then(r => r.ok ? r.text() : '');
    lerCSV(t).forEach(r => {
      const tipo = vozNorm(col(r, 'Tipo')), nome = col(r, 'Nome'), ap = String(col(r, 'Apelidos') || '').split('|').map(x => x.trim()).filter(Boolean);
      if (OUVIR.apelidos[tipo] && nome) OUVIR.apelidos[tipo][nome] = ap;
    });
  } catch (e) {}
  OUVIR.vocab = {};
  return OUVIR.apelidos;
}
function vozNomes(tipo) {
  if (tipo === 'jogador') return [...new Set([...DB.jogadores, ...DB.extras].map(j => j.nome))];
  /* só os clubes do próprio jogo (e os da lista de apelidos): "Botafogo" vale para o Botafogo-SP, já que o do Rio não está no jogo */
  const s = new Set([...(POOL.escudo || [])]);
  Object.keys((OUVIR.apelidos || {}).clube || {}).forEach(c => s.add(c));
  return [...s];
}
function vozVocabulario(tipo) {
  if (OUVIR.vocab[tipo]) return OUVIR.vocab[tipo];
  const nomes = vozNomes(tipo), ap = (OUVIR.apelidos || {})[tipo] || {}, formas = new Map();  /* forma fonética -> Set(nomes) */
  const add = (f, nome) => { const k = vozFone(f); if (!k) return; if (!formas.has(k)) formas.set(k, new Set()); formas.get(k).add(nome) };
  const conta = arr => arr.reduce((m, x) => m.set(x, (m.get(x) || 0) + 1), new Map());
  const pal = nomes.map(n => vozNorm(n).split(' ').filter(w => !['de', 'da', 'do', 'dos', 'das', 'e'].includes(w)));
  const primeiros = conta(pal.map(p => p[0])), ultimos = conta(pal.map(p => p.at(-1))), inteiros = new Set(nomes.map(vozNorm));
  nomes.forEach((nome, i) => {
    add(nome, nome);
    (ap[nome] || []).forEach(a => add(a, nome));
    if (tipo === 'clube') { const sem = nome.replace(/-SP$/i, '').trim(); if (sem !== nome && !inteiros.has(vozNorm(sem))) add(sem, nome) }
    const p = pal[i];
    if (tipo === 'jogador' && p.length > 1) {
      /* só o sobrenome (ou só o prenome) vale quando nenhum outro jogador da base tem o mesmo e ele não é o nome inteiro de outro */
      const u = p.at(-1), f = p[0];
      if (u.length >= 4 && ultimos.get(u) === 1 && !inteiros.has(u) && primeiros.get(u) === undefined) add(u, nome);
      if (f.length >= 5 && primeiros.get(f) === 1 && !inteiros.has(f) && ultimos.get(f) === undefined) add(f, nome);
    }
  });
  const lista = [...formas].map(([k, s]) => ({k, nomes: [...s], pal: k.split(' ').length}));
  return (OUVIR.vocab[tipo] = lista);
}

/* o que foi falado (várias transcrições possíveis) bate com a resposta certa?
   Testa trechos de 1 a 4 palavras de cada transcrição contra todas as formas do vocabulário. */
function vozConfere(transcricoes, certa, tipo) {
  const voc = vozVocabulario(tipo);
  /* vence o trecho mais parecido; no empate, o mais longo ("Flaco López" ganha de "Lopes", "XV de Jaú" de "XV") */
  let melhor = {p: 0, tam: 0, nomes: []};
  for (const t of transcricoes) {
    const pal = vozFone(t).split(' ').filter(Boolean);
    for (let n = 1; n <= 4; n++) for (let i = 0; i + n <= pal.length; i++) {
      const trecho = pal.slice(i, i + n).join(' ');
      for (const v of voc) {
        if (Math.abs(v.pal - n) > 1) continue;
        const p = parecenca(trecho, v.k); if (p < vozLimiar(Math.max(trecho.length, v.k.length))) continue;
        const tam = trecho.length;
        if (p > melhor.p + 1e-9 || (Math.abs(p - melhor.p) < 1e-9 && tam > melhor.tam)) melhor = {p, tam, nomes: [...v.nomes]};
        else if (Math.abs(p - melhor.p) < 1e-9 && tam === melhor.tam) v.nomes.forEach(x => { if (!melhor.nomes.includes(x)) melhor.nomes.push(x) });
      }
    }
    if (melhor.p === 1 && melhor.nomes.length === 1 && melhor.nomes[0] === certa) break;
  }
  /* nomes que soam exatamente igual (Kaká/Cacá, López/Lopes) não dá para separar pela voz: vale se a certa está entre eles */
  const ok = melhor.nomes.includes(certa) && (melhor.nomes.length === 1 || melhor.p === 1);
  return {ok, entendeu: melhor.nomes, p: melhor.p};
}

/* ---------- reconhecimento contínuo ---------- */
/* uma sessão de reconhecimento por tentativa (frase): cada vez que a pessoa fala de novo, o texto começa do zero
   ("Catanduva" e depois "Catanduvense" são duas tentativas, não "Catanduva Catanduvense").
   O modo contínuo não é usado porque no Chrome do Android ele repete e acumula o que já foi dito. */
function vozSessao() {
  if (!OUVIR.ligado) return;
  const rec = new VOZ_API(); OUVIR.rec = rec; const ini = performance.now(); let ouviu = false;
  rec.lang = 'pt-BR'; rec.continuous = false; rec.interimResults = true; rec.maxAlternatives = 5;
  rec.onresult = e => {
    if (OUVIR.rec !== rec) return;   /* resultado atrasado de uma sessão anterior */
    ouviu = true; OUVIR.falhas = 0;
    const res = e.results[e.results.length - 1]; if (!res) return;
    const alts = [...res].map(a => a.transcript.trim()).filter(Boolean); if (!alts.length) return;
    OUVIR.ouvido = alts[0]; OUVIR.alternativas = alts;
    if (OUVIR.aoOuvir) OUVIR.aoOuvir(alts, res.isFinal);
  };
  rec.onerror = e => {
    if (OUVIR.rec !== rec) return;
    OUVIR.erro = e.error || 'erro';
    if (e.error === 'not-allowed' || e.error === 'service-not-allowed' || e.error === 'audio-capture') { OUVIR.ligado = false; if (OUVIR.aoOuvir) OUVIR.aoOuvir(null, true) }
  };
  /* terminou a frase (ou o silêncio): abre a próxima sessão enquanto a partida estiver rolando.
     Se as sessões caírem logo de cara várias vezes seguidas, desiste (sem microfone, sem rede...). */
  rec.onend = () => {
    if (OUVIR.rec !== rec || !OUVIR.ligado) return;
    if (!ouviu && performance.now() - ini < 400 && ++OUVIR.falhas > 12) { OUVIR.ligado = false; if (OUVIR.aoOuvir) OUVIR.aoOuvir(null, true); return }
    setTimeout(() => { if (OUVIR.ligado && OUVIR.rec === rec) vozSessao() }, 60);
  };
  try { rec.start() } catch (e) { setTimeout(() => { if (OUVIR.ligado && OUVIR.rec === rec) vozSessao() }, 300) }
}
function vozLigar(aoOuvir) {
  if (!OUVIR.ok) return false;
  OUVIR.aoOuvir = aoOuvir; OUVIR.erro = '';
  if (OUVIR.ligado) return true;
  OUVIR.ligado = true; OUVIR.falhas = 0;
  try { vozSessao() } catch (e) { OUVIR.ligado = false; return false }
  return true;
}
/* nova rodada: descarta a frase em andamento (nada da rodada anterior aparece nem conta) */
function vozNovaTentativa() {
  vozLimpar(); if (!OUVIR.ligado) return;
  const rec = OUVIR.rec; OUVIR.rec = null;
  if (rec) try { rec.abort() } catch (e) {}
  setTimeout(() => { if (OUVIR.ligado && !OUVIR.rec) vozSessao() }, 120);
}
function vozLimpar() { OUVIR.ouvido = ''; OUVIR.alternativas = [] }
function vozDesligar() {
  OUVIR.ligado = false; OUVIR.aoOuvir = null;
  const rec = OUVIR.rec; OUVIR.rec = null; vozLimpar();
  if (rec) try { rec.abort() } catch (e) {}
}
