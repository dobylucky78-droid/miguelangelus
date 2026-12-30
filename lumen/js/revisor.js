'use strict';
/* MiguelAngelus — 🔍 Revisor de textos importados (1.9.37)
 * Procura os defeitos que a importação costuma deixar (folheto em PDF/Word, cantos .txt ou de lista, orações) e
 * mostra cada um com o antes e o depois. Nada muda sem a pessoa marcar; os "seguros" já vêm marcados.
 *  - palavra partida com hífen no fim da linha (usa a regra do 🔎 Conferir hífens, hifens.js);
 *  - número de versículo grudado na palavra ("6Um dia"), marca quebrada ("<v>26<"), linha de página ("Página 3");
 *  - linha ou parágrafo repetido, quebra no meio da frase, espaços duplos, espaço antes da vírgula;
 *  - caracteres estranhos: ligaduras do PDF (ﬁ, ﬂ), hífen invisível, espaços invisíveis, acentos trocados (Ã§ → ç)
 *    e o � (esse não tem como adivinhar: só avisa);
 *  - leituras com referência: compara com a Bíblia importada (aba Bíblia). A tradução do folheto (Lecionário) NÃO é
 *    a mesma da Bíblia do programa, então palavra diferente nunca é aviso e o texto nunca é trocado pelo da Bíblia:
 *    só aponta a ordem trocada (colunas do PDF embaralhadas) e, se as traduções forem quase iguais, um pedaço grande
 *    (≥ ~1 versículo) que faltou ou sobrou. Só avisa.
 * Roda sozinho depois de importar e a qualquer hora em Editar → 🔍 Revisar textos importados (tudo) ou no botão
 * 🔎 Conferir textos do roteiro (só o roteiro aberto). "↩ Desfazer a última revisão" volta tudo como estava.
 * Usa S, $, $$, esc, toast, abrirDialogo, DB, Biblia, tirarMarcas, semAcento, julgarHifen, palavrasConhecidas,
 * salvarRoteiroAgora, renderSlides, renderRoteiroLista, renderCantos, Oracoes, aposMudarOracoes (em tempo de execução).
 */

const Rev = { lista: [], grupos: [], escopo: null, desfazer: null };
const REV_CHAVE_DESFAZER = 'ma-revisor-desfazer';
const REV_CAMPOS_ITEM = ['texto', 'textoAntes', 'textoDepois', 'textoRezado', 'refraoRezado', 'refrao', 'convite', 'conclusao', 'resposta'];

const REV_TIPOS = {
  hifen:     { ic: '✂', nome: 'Palavra partida com hífen' },
  versiculo: { ic: '🔢', nome: 'Número grudado na palavra' },
  marca:     { ic: '🏷', nome: 'Marca quebrada' },
  pagina:    { ic: '📄', nome: 'Linha de página do PDF' },
  repetido:  { ic: '🔁', nome: 'Repetido' },
  quebra:    { ic: '↵', nome: 'Quebra no meio da frase' },
  espacos:   { ic: '␣', nome: 'Espaços' },
  invisivel: { ic: '👻', nome: 'Caracteres invisíveis ou do PDF' },
  acentos:   { ic: 'Ã', nome: 'Acentos trocados' },
  estranho:  { ic: '�', nome: 'Caractere ilegível' },
  biblia:    { ic: '📖', nome: 'Comparação com a Bíblia' },
};

// ---------- O que revisar ----------

// Junta os campos de texto do escopo. O mesmo texto (folheto distribuído em vários roteiros do dia) é revisado uma
// vez só e a correção vale para todos os que têm o texto igual.
function camposParaRevisar({ roteiros = [], cantos = [], oracoes = [] }) {
  const grupos = new Map();
  const add = (texto, campo, dono, extra) => {
    if (typeof texto !== 'string' || !texto.trim()) return;
    const k = campo + '\u0000' + texto;
    let g = grupos.get(k);
    if (!g) grupos.set(k, g = { texto, campo, donos: [], ...extra });
    if (!g.donos.some(d => d.dono === dono.dono)) g.donos.push(dono);
  };
  const vistosCantos = new Set();
  for (const r of roteiros) {
    for (const it of r.itens || []) {
      const onde = `${r.nome || 'Roteiro'} › ${it.momento || it.titulo || it.tipo}`;
      for (const campo of REV_CAMPOS_ITEM) {
        const prosa = it.tipo === 'texto' && campo === 'texto';
        add(it[campo], campo, { tipo: 'item', dono: it, rot: r }, { onde, prosa, item: it });
      }
      const c = it.tipo === 'canto' && it.cantoId && S.cantos.find(x => x.id === it.cantoId);
      if (c && !cantos.includes(c) && !vistosCantos.has(c.id)) { vistosCantos.add(c.id); cantos = [...cantos, c]; }
    }
  }
  for (const c of cantos) for (const campo of ['letra', 'refrao'])
    add(c[campo], campo, { tipo: 'canto', dono: c }, { onde: `🎵 ${c.titulo || 'Canto'}`, prosa: false, canto: true });
  for (const o of oracoes) add(o.texto, 'texto', { tipo: 'oracao', dono: o }, { onde: `🙏 ${o.titulo || 'Oração'}`, prosa: false, oracao: true });
  return [...grupos.values()];
}

// ---------- Detectores ----------

const RX_REV_HIFEN = /(\p{L}+)(?:-(\p{L}+))+|(\p{L}+)-[ \t]*\n?[ \t]*(\p{Ll}+)/gu;
const SIGLAS_NUM = /^(Sm|Rs|Cr|Mc|Cor|Ts|Tm|Pd|Pe|Jo)\b/;
const LIGADURAS = { 'ﬀ': 'ff', 'ﬁ': 'fi', 'ﬂ': 'fl', 'ﬃ': 'ffi', 'ﬄ': 'ffl', 'ﬅ': 'st', 'ﬆ': 'st' };
const CP1252 = { '€': 0x80, '‚': 0x82, 'ƒ': 0x83, '„': 0x84, '…': 0x85, '†': 0x86, '‡': 0x87, 'ˆ': 0x88, '‰': 0x89, 'Š': 0x8A,
  '‹': 0x8B, 'Œ': 0x8C, 'Ž': 0x8E, '‘': 0x91, '’': 0x92, '“': 0x93, '”': 0x94, '•': 0x95, '–': 0x96, '—': 0x97, '˜': 0x98,
  '™': 0x99, 'š': 0x9A, '›': 0x9B, 'œ': 0x9C, 'ž': 0x9E, 'Ÿ': 0x9F };
const RX_MOJIBAKE = /(?:[\u00C2-\u00F4][\u0080-\u00BF€‚ƒ„…†‡ˆ‰Š‹ŒŽ‘’“”•–—˜™š›œžŸ]{1,3})+/g;

// "Ã§Ã£o" (texto UTF-8 lido como Windows-1252) → "ção"; só aceita se o resultado for letra/pontuação comum
function consertarAcentos(trecho) {
  const bytes = [];
  for (const ch of trecho) {
    const c = ch.codePointAt(0);
    if (c < 256) bytes.push(c); else if (CP1252[ch] != null) bytes.push(CP1252[ch]); else return null;
  }
  let s;
  try { s = new TextDecoder('utf-8', { fatal: true }).decode(new Uint8Array(bytes)); } catch { return null; }
  return s !== trecho && /^[\u00A0-\u00FF\u2010-\u2026€]+$/.test(s) ? s : null;
}

const contexto = (texto, ini, fim) => ({
  antes: texto.slice(Math.max(0, ini - 30), ini).replace(/\s+/g, ' '),
  depois: texto.slice(fim, Math.min(texto.length, fim + 30)).replace(/\s+/g, ' '),
});

// Achados com posição (corrigir = trocar texto[ini..fim) por "para"); "campoTodo" = transformação do campo inteiro
function detectarDefeitos(g, conhecidas) {
  const t = g.texto, out = [];
  const pos = (tipo, ini, de, para, seguro, nota = '') => out.push({ tipo, ini, fim: ini + de.length, de, para, seguro, nota, ...contexto(t, ini, ini + de.length) });
  // exemplo = só a 1ª mudança: aplica a transformação no começo do texto, até logo depois do 1º trecho achado
  const campoTodo = (tipo, n, transf, seguro, nota, rx) => {
    const novo = transf(t);
    if (novo === t) return;
    let ex = exemploMudanca(t, novo);
    if (rx) { let m1 = rx; if (rx instanceof RegExp) { rx.lastIndex = 0; m1 = rx.exec(t); rx.lastIndex = 0; } if (m1) { const p = t.slice(0, m1.index + m1[0].length + 1); ex = exemploMudanca(p, transf(p), t); } }
    out.push({ tipo, campoTodo: true, n, transf, seguro, nota, exemplo: ex });
  };
  let m;

  // ✂ hífen no fim da linha (mesma regra do Conferir hífens)
  if (t.includes('-') && typeof julgarHifen === 'function') {
    RX_REV_HIFEN.lastIndex = 0;
    while ((m = RX_REV_HIFEN.exec(t))) {
      const quebra = !!m[3], partes = quebra ? [m[3], m[4]] : m[0].split('-');
      const j = julgarHifen(partes, conhecidas, quebra);
      if (j) pos('hifen', m.index, m[0], partes.join(''), j.forte, j.forte ? '' : 'talvez');
    }
  }
  // 🏷 marca de versículo quebrada ("<v>26<" no telão)
  // (as marcas boas, <v>17a</v>, são tapadas antes de procurar as quebradas)
  if (t.includes('v>')) {
    const tapado = t.replace(/<v>[^<]*<\/v>/g, x => '\u0001'.repeat(x.length));
    for (m of tapado.matchAll(/<v>[^<\s\u0001]*\s*<?|(?<![\w\u0001])<?\/?v>\s*/g)) pos('marca', m.index, m[0], '', true);
  }
  // 🔢 número de versículo grudado ("6Um dia", "dito.7Então"); não mexe em "1Cor", "2Rs"…
  for (m of t.matchAll(/(^|[\s“"‘'(\[—–.,;:!?])(\d{1,3})(?=[A-ZÀ-Ú“"‘])/gm)) {
    if (SIGLAS_NUM.test(t.slice(m.index + m[0].length))) continue;
    pos('versiculo', m.index + m[1].length, m[2], '', g.prosa, g.prosa ? '' : 'talvez');
  }
  // � ilegível: não dá para adivinhar a letra
  for (m of t.matchAll(/\uFFFD+/g)) out.push({ tipo: 'estranho', info: true, nota: 'corrija à mão (a letra se perdeu na importação)', ...contexto(t, m.index, m.index + m[0].length), de: m[0], ini: m.index, fim: m.index + m[0].length });
  // Ã acentos trocados
  for (m of t.matchAll(RX_MOJIBAKE)) { const c = consertarAcentos(m[0]); if (c) pos('acentos', m.index, m[0], c, true); }

  if (g.prosa) {
    const linhas = t.split('\n');
    // 📄 (1.9.38) bloco de restos do PDF no meio da frase: a frase para sem pontuação, vêm linhas só de números/traços
    // (pedaços do quadro "Leituras da semana", do rodapé…) e, às vezes, uma sigla solta ("Lc"), e a frase continua em
    // minúscula: "…do Salvador e\n— 04\n2 06\n4\n\nLc formados por…" → "…do Salvador e formados por…"
    const blocos = [];
    for (m of t.matchAll(/(?<=[\p{L},])[ \t]*\n((?:[ \t]*(?:[—–-][ \t]*)?[\d][\d\/ \t.,;:ªº°a-]{0,14}\n|[ \t]*\n)*?[ \t]*(?:[—–-][ \t]*)?\d[\d\/ \t.,;:ªº°a-]{0,14}\n(?:[ \t]*\n)*)[ \t]*(?:\d?\p{Lu}\p{Ll}?[ \t]+)?(?=\p{Ll})/gu)) {
      pos('pagina', m.index, m[0], ' ', true, 'restos do PDF no meio da frase');
      blocos.push([m.index, m.index + m[0].length]);
    }
    // 📄 linha só com número de página ("12", "Página 3", "3 / 8")
    let off = 0;
    for (const l of linhas) {
      const dentro = blocos.some(([a, b]) => off >= a && off < b);
      if (!dentro && /^\s*(p[áa]g(ina)?\.?\s*)?\d{1,3}(\s*(\/|de)\s*\d{1,3})?\s*$/i.test(l) && l.trim()) pos('pagina', off, l + (off + l.length < t.length ? '\n' : ''), '', true);
      off += l.length + 1;
    }
    // 🔁 linha repetida logo em seguida
    off = 0;
    for (let i = 0; i < linhas.length; i++) {
      const l = linhas[i];
      if (i > 0 && l.trim().length >= 20 && l.trim() === linhas[i - 1].trim()) pos('repetido', off - 1, '\n' + l, '', true, 'linha repetida');
      off += l.length + 1;
    }
    // 🔁 parágrafo repetido logo em seguida
    for (m of t.matchAll(/(^|\n\n)([^\n][\s\S]{19,}?)(?=\n\n)\n\n\2(?=\n\n|$)/g)) pos('repetido', m.index + m[1].length + m[2].length, '\n\n' + m[2], '', true, 'parágrafo repetido');
    // ↵ quebra no meio da frase: a linha acaba sem pontuação e a outra começa com minúscula
    // (só linha comprida, de prosa cortada pelo PDF; verso curto de hino/antífona é de propósito)
    const rxQ = /([\p{L},])[ \t]*\n(?:[ \t]*\n)*[ \t]*(?=\p{Ll})/gu;
    const linhaLonga = (s, i) => i - s.lastIndexOf('\n', i) >= 45;
    const juntarQ = s => s.replace(rxQ, (x, c, i, str) => linhaLonga(str, i) ? c + ' ' : x);
    const qs = [...t.matchAll(rxQ)].filter(x => linhaLonga(t, x.index));
    if (qs.length) campoTodo('quebra', qs.length, juntarQ, false, 'talvez: confira se a quebra não foi de propósito (slide novo)', qs[0]);
  }
  // ␣ espaços duplos e espaço antes da vírgula/ponto
  const rxE = /\S[ \t]{2,}(?=\S)|\S[ \t]+(?=[,.;](\s|$))/g;
  const nE = [...t.matchAll(rxE)].length;
  if (nE) campoTodo('espacos', nE, s => s.replace(/(\S)[ \t]{2,}(?=\S)/g, '$1 ').replace(/(\S)[ \t]+(?=[,.;](\s|$))/g, '$1'), true, '', rxE);
  // 👻 ligaduras do PDF, hífen invisível, espaços de largura zero, espaço não separável
  const rxInv = /[\uFB00-\uFB06\u00AD\u200B-\u200D\u2060\uFEFF\u00A0]/g;
  const nI = (t.match(rxInv) || []).length;
  if (nI) campoTodo('invisivel', nI, s => s.replace(/[\uFB00-\uFB06]/g, c => LIGADURAS[c] || c).replace(/[\u00AD\u200B-\u200D\u2060\uFEFF]/g, '').replace(/\u00A0/g, ' '), true, '', rxInv);
  return out;
}

function exemploMudanca(a, b, inteiro = a) {
  let i = 0;
  while (i < a.length && a[i] === b[i]) i++;
  let fa = a.length, fb = b.length;
  while (fa > i && fb > i && a[fa - 1] === b[fb - 1]) { fa--; fb--; }
  return { ...contexto(inteiro, i, fa), de: a.slice(i, fa), para: b.slice(i, fb), ini: i, fim: fa };
}

// (1.9.37) 👁 como fica no slide: o parágrafo do slide (entre linhas em branco) antes e depois da mudança,
// com as quebras de linha de verdade, sem as marcas de formatação, e o trecho que muda destacado
function slideAntesDepois(texto, ini, fim, para, info) {
  let a = texto.lastIndexOf('\n\n', ini - 1);
  a = a < 0 ? 0 : a + 2;
  let b = texto.indexOf('\n\n', fim);
  if (b < 0) b = texto.length;
  if (ini < a) a = ini;                  // a mudança começa numa linha em branco (parágrafo repetido…)
  let pre = texto.slice(a, ini), pos = texto.slice(fim, b);
  if (pre.length > 220) pre = '…' + pre.slice(-220).replace(/^\S*\s/, '');
  if (pos.length > 220) pos = pos.slice(0, 220).replace(/\s\S*$/, '') + '…';
  const html = (de, cls) => {
    const s = (pre + '\u0002' + de + '\u0003' + pos).replace(/<v>[^<]*<\/v>\s*/gi, '').replace(RX_MARCAS, '');
    return esc(s).replace(/\n/g, '<br>').replace('\u0002', `<mark class="${cls}">`).replace('\u0003', '</mark>')
      .replace(/<mark class="[^"]+"><\/mark>/, `<mark class="${cls} rev-vazio">${cls === 'rev-de' ? '' : '‸'}</mark>`);
  };
  const de = texto.slice(ini, fim);
  const vis = s => s.replace(/\n/g, '↵\n');          // a quebra que some aparece como ↵ no Antes
  return `<div class="rev-slides"><div><small class="sutil">Antes, no slide</small><div class="rev-slide">${html(vis(de), 'rev-de')}</div></div>` +
    (info ? '' : `<div><small class="sutil">Depois</small><div class="rev-slide">${html(para, 'rev-para')}</div></div>`) + '</div>';
}

// ---------- 📖 Comparar com a Bíblia ----------

const palavrasNorm = s => (semAcento(tirarMarcas(s).toLowerCase()).match(/[a-z0-9]+/g) || []);
const N_GRAMA = 4, TRECHO_MIN = 15;   // pedaço de pelo menos ~1 versículo (diferença de palavra não conta)

function refDaLeitura(it) {
  const ref = it.ref || (it.titulo || '').match(/\(([^)]*\d[^)]*)\)\s*$/)?.[1] || '';
  if (!ref) return [];
  if (/\s+ou\s+/i.test(ref) && typeof refsDasFormas === 'function') { const f = refsDasFormas(ref); return [f.completa, f.breve]; }
  return [ref];
}

function compararComBiblia(g) {
  if (!S.biblia || !g.prosa || !g.item) return null;
  const refs = refDaLeitura(g.item);
  if (!refs.length) return null;
  const imp = palavrasNorm(g.texto);
  if (imp.length < 15) return null;
  let melhor = null;
  for (const ref of refs) {
    const r = Biblia.resolver(S.biblia, ref);
    if (r.erro) continue;
    const B = [];
    for (const v of r.versos) for (const w of (v.t.match(/[\p{L}\p{N}]+/gu) || [])) { const n = palavrasNorm(w)[0]; if (n) B.push({ n, w, v: v.n, c: v.c }); }
    if (B.length < N_GRAMA) continue;
    const gramB = new Map();
    for (let j = 0; j + N_GRAMA <= B.length; j++) { const k = B.slice(j, j + N_GRAMA).map(x => x.n).join(' '); if (!gramB.has(k)) gramB.set(k, j); }
    const gramI = new Set(), posI = [];
    let achadas = 0, total = 0;
    const cobertaI = new Array(imp.length).fill(false);
    for (let i = 0; i + N_GRAMA <= imp.length; i++) {
      const k = imp.slice(i, i + N_GRAMA).join(' ');
      gramI.add(k); total++;
      if (gramB.has(k)) { achadas++; posI.push(gramB.get(k)); for (let d = 0; d < N_GRAMA; d++) cobertaI[i + d] = true; }
    }
    const cobertaB = new Array(B.length).fill(false);
    for (let j = 0; j + N_GRAMA <= B.length; j++) if (gramI.has(B.slice(j, j + N_GRAMA).map(x => x.n).join(' '))) for (let d = 0; d < N_GRAMA; d++) cobertaB[j + d] = true;
    const cobB = cobertaB.filter(Boolean).length / B.length;
    const cand = { ref, r, B, imp, precisao: total ? achadas / total : 0, cobB, cobertaB, cobertaI, posI };
    if (!melhor || cand.precisao + cand.cobB > melhor.precisao + melhor.cobB) melhor = cand;
  }
  if (!melhor) return null;
  // A Bíblia do programa não é a mesma tradução do folheto (Lecionário): palavras diferentes são normais e NUNCA viram
  // aviso. Muito diferente → nem compara. Parecida → só a ordem trocada. Quase igual → também o pedaço grande que faltou/sobrou.
  if (melhor.precisao < 0.5) return { outraTraducao: true };
  const avisos = [];
  // (palavras do texto importado que aparecem na mesma sequência na Bíblia; o título "Leitura do…" e as emendas pesam pouco)
  const quaseIgual = melhor.cobertaI.filter(Boolean).length / melhor.imp.length >= 0.85;
  const trechos = (cob, n) => { const out = []; let ini = -1; for (let k = 0; k <= n; k++) { if (k < n && !cob[k]) { if (ini < 0) ini = k; } else if (ini >= 0) { if (k - ini >= TRECHO_MIN) out.push([ini, k]); ini = -1; } } return out; };
  // pedaço da Bíblia que não está no texto importado (só quando a tradução é quase a mesma)
  if (quaseIgual) for (const [a, b] of trechos(melhor.cobertaB, melhor.B.length)) {
    const vs = melhor.B.slice(a, b), v1 = vs[0], v2 = vs[vs.length - 1];
    avisos.push(`Pode ter faltado um pedaço (${v1.c},${v1.v}${v2.v !== v1.v || v2.c !== v1.c ? `–${v2.v}` : ''}): “${vs.slice(0, 8).map(x => x.w).join(' ')}${vs.length > 8 ? '…' : ''}”`);
  }
  // pedaço do texto importado que não está na Bíblia (fora o título "Leitura do…" e o "Palavra do Senhor")
  const orig = tirarMarcas(g.texto).match(/[\p{L}\p{N}]+/gu) || [];
  if (quaseIgual) for (const [a, b] of trechos(melhor.cobertaI, melhor.imp.length)) {
    const ws = orig.slice(a, b), junto = semAcento(ws.join(' ').toLowerCase());
    if ((a === 0 && /^(leitura|proclama|anuncio|inicio|\+)/.test(junto)) || (b === melhor.imp.length && /palavra d/.test(junto))) continue;
    avisos.push(`Trecho que não está na Bíblia nesta referência: “${ws.slice(0, 8).join(' ')}${ws.length > 8 ? '…' : ''}”`);
  }
  // ordem trocada (colunas do PDF embaralhadas): maior sequência crescente das posições achadas
  // (só com tradução parecida: com outra tradução, as poucas frases iguais caem em qualquer lugar e dariam alarme falso)
  if (melhor.precisao >= 0.5 && melhor.posI.length >= 30) {
    const lis = [];
    for (const p of melhor.posI) { let lo = 0, hi = lis.length; while (lo < hi) { const md = (lo + hi) >> 1; if (lis[md] < p) lo = md + 1; else hi = md; } lis[lo] = p; }
    if (lis.length / melhor.posI.length < 0.85) avisos.unshift('A ordem do texto não bate com a da Bíblia: pode ter vindo com as colunas do PDF embaralhadas. Importe o folheto de novo ou confira o texto.');
  }
  return { ref: melhor.ref, parecido: Math.round(melhor.precisao * 100), avisos };
}

// ---------- Revisar ----------

function revisarTextos(escopo) {
  const conhecidas = typeof palavrasConhecidas === 'function' ? palavrasConhecidas() : new Set();
  const grupos = camposParaRevisar(escopo), achados = [];
  let outraTraducao = 0, conferidas = 0;
  grupos.forEach((g, gi) => {
    for (const a of detectarDefeitos(g, conhecidas)) achados.push({ ...a, g: gi });
    const cmp = compararComBiblia(g);
    if (cmp?.outraTraducao) outraTraducao++;
    else if (cmp) { conferidas++; for (const av of cmp.avisos) achados.push({ tipo: 'biblia', info: true, g: gi, nota: av, ref: cmp.ref, parecido: cmp.parecido }); }
  });
  return { grupos, achados, outraTraducao, conferidas };
}

// janela; auto = depois de importar (só abre se achar algo para corrigir)
function abrirRevisor(escopo, { auto = false, titulo = '' } = {}) {
  if (!escopo) escopo = { roteiros: S.roteiros.slice(), cantos: S.cantos.slice(), oracoes: (typeof Oracoes !== 'undefined' ? Oracoes.lista : []).slice() };
  const res = revisarTextos(escopo);
  if (auto) {
    if (!res.achados.some(a => !a.info || a.tipo === 'biblia')) return;
    const aberto = document.querySelector('dialog[open]');
    if (aberto) {    // outra janela aberta (nomear cantos, distribuição…): abre quando ela fechar
      const tent = (Rev.tentativas = (Rev.tentativas || 0) + 1);
      if (tent > 6) { Rev.tentativas = 0; toast(`🔍 Há textos importados para revisar: Editar → 🔍 Revisar textos importados`); return; }
      aberto.addEventListener('close', () => setTimeout(() => abrirRevisor(escopo, { auto, titulo }), 350), { once: true });
      return;
    }
    Rev.tentativas = 0;
  }
  Rev.escopo = escopo; Rev.grupos = res.grupos; Rev.lista = res.achados;
  const nCorr = res.achados.filter(a => !a.info).length, nSeg = res.achados.filter(a => a.seguro && !a.info).length, nInfo = res.achados.length - nCorr;
  $('#revTitulo').textContent = titulo || '🔍 Revisar os textos importados';
  $('#revResumo').innerHTML = !res.achados.length
    ? `Nada para corrigir em ${res.grupos.length} texto(s). ✓`
    : `${nCorr} correção(ões) sugerida(s), ${nSeg} segura(s) já marcada(s)${nInfo ? `; ${nInfo} aviso(s) para conferir à mão` : ''}. Nada muda sem você marcar.` +
      (res.conferidas ? ` 📖 ${res.conferidas} leitura(s) comparada(s) com a Bíblia "${esc(S.biblia?.nome || '')}" — como a tradução é outra, palavras diferentes não contam: só a ordem trocada e pedaço grande faltando.` : '') +
      (res.outraTraducao ? ` <span class="sutil">(${res.outraTraducao} leitura(s) não comparada(s): a Bíblia importada é de outra tradução.)</span>` : '') +
      (!S.biblia ? ' <span class="sutil">Importe uma Bíblia (aba Bíblia) para comparar as leituras.</span>' : '');
  renderRevisor();
  atualizarBotaoDesfazerRev();
  abrirDialogo('dlgRevisor');
}

function renderRevisor() {
  const porGrupo = new Map();
  Rev.lista.forEach((a, i) => { if (!porGrupo.has(a.g)) porGrupo.set(a.g, []); porGrupo.get(a.g).push(i); });
  const prev = a => {
    const e = a.campoTodo ? a.exemplo : a;
    return slideAntesDepois(Rev.grupos[a.g].texto, e.ini, e.fim, e.para || '', a.info) +
      (a.campoTodo && a.n > 1 ? `<small class="sutil">(mostrando a 1ª de ${a.n}; corrige todas deste texto)</small>` : '');
  };
  $('#revLista').innerHTML = [...porGrupo].map(([gi, idxs]) => {
    const g = Rev.grupos[gi], mais = g.donos.length > 1 ? ` <small class="sutil">(igual em ${g.donos.length} roteiros)</small>` : '';
    return `<div class="rev-grupo">${esc(g.onde)}${mais}</div>` + idxs.map(i => {
      const a = Rev.lista[i], t = REV_TIPOS[a.tipo];
      const cab = `<span class="rev-tag">${t.ic} ${t.nome}${a.campoTodo && a.n > 1 ? ` ×${a.n}` : ''}</span>${a.nota ? ` <small class="sutil">${esc(a.nota)}</small>` : ''}`;
      if (a.tipo === 'biblia') return `<div class="hif-it rev-info"><span>ℹ</span><span class="hif-txt">${cab}<br>${esc(a.nota)}</span></div>`.replace(`<small class="sutil">${esc(a.nota)}</small>`, `<small class="sutil">${esc(a.ref)} · só um aviso: a tradução do folheto não é a mesma da Bíblia do programa</small>`);
      if (a.info) return `<div class="hif-it rev-info"><span>ℹ</span><span class="hif-txt">${cab}<br>${prev(a)}</span></div>`;
      return `<label class="hif-it"><input type="checkbox" data-rev="${i}" ${a.seguro ? 'checked' : ''}><span class="hif-txt">${cab}<br>${prev(a)}</span></label>`;
    }).join('');
  }).join('');
  $('#revCorrigir').disabled = !Rev.lista.some(a => !a.info);
}

// ---------- Corrigir e desfazer ----------

function fotografar(donos) {
  const f = { quando: Date.now(), roteiros: [], cantos: [], oracoes: [] };
  const vistos = new Set();
  for (const d of donos) {
    const alvo = d.tipo === 'item' ? d.rot : d.dono;
    if (vistos.has(alvo)) continue;
    vistos.add(alvo);
    if (d.tipo === 'item') f.roteiros.push({ id: alvo.id, itens: structuredClone(alvo.itens) });
    else if (d.tipo === 'canto') f.cantos.push({ id: alvo.id, letra: alvo.letra, refrao: alvo.refrao });
    else f.oracoes.push({ id: alvo.id, texto: alvo.texto });
  }
  return f;
}

async function corrigirMarcados() {
  const marcados = $$('#revLista [data-rev]:checked').map(c => Rev.lista[+c.dataset.rev]);
  if (!marcados.length) { $('#dlgRevisor').close(); return; }
  const porGrupo = new Map();
  for (const a of marcados) { if (!porGrupo.has(a.g)) porGrupo.set(a.g, []); porGrupo.get(a.g).push(a); }
  // donos que vão mudar, também os outros roteiros do mesmo dia com o texto igual
  const mudancas = [];
  for (const [gi, lista] of porGrupo) {
    const g = Rev.grupos[gi];
    let t = g.texto;
    // primeiro as trocas por posição (de trás para frente, sem sobrepor), depois as do campo inteiro
    let limite = Infinity, n = 0;
    for (const a of lista.filter(x => !x.campoTodo).sort((x, y) => y.ini - x.ini)) {
      if (a.fim > limite || t.slice(a.ini, a.fim) !== a.de) continue;
      t = t.slice(0, a.ini) + a.para + t.slice(a.fim); limite = a.ini; n++;
    }
    for (const a of lista.filter(x => x.campoTodo)) { const novo = a.transf(t); if (novo !== t) { t = novo; n += a.n; } }
    if (t === g.texto) continue;
    const donos = g.donos.slice();
    // folheto distribuído: o mesmo campo, com o mesmo texto, nos roteiros do mesmo dia que não estavam no escopo
    // (e o dia vizinho: o folheto do domingo também monta a Missa de sábado à noite)
    const pertoDe = (a, b) => a && b && Math.abs(new Date(a + 'T12:00') - new Date(b + 'T12:00')) <= 864e5 * 1.5;
    for (const d of g.donos.filter(x => x.tipo === 'item' && x.rot.data)) for (const r of S.roteiros) {
      if (!pertoDe(r.data, d.rot.data) || donos.some(x => x.rot === r)) continue;
      for (const it of r.itens || []) if (it[g.campo] === g.texto) donos.push({ tipo: 'item', dono: it, rot: r });
    }
    mudancas.push({ g, novo: t, n, donos });
  }
  if (!mudancas.length) { $('#dlgRevisor').close(); toast('Nada mudou (o texto já estava diferente).'); return; }
  const foto = fotografar(mudancas.flatMap(m => m.donos));
  const rots = new Set(), cantos = new Set(), oracoes = new Set();
  let total = 0;
  for (const m of mudancas) {
    total += m.n;
    for (const d of m.donos) {
      d.dono[m.g.campo] = m.novo;
      if (d.tipo === 'item') rots.add(d.rot); else if (d.tipo === 'canto') cantos.add(d.dono); else oracoes.add(d.dono);
    }
  }
  await salvarMudados(rots, cantos, oracoes);
  Rev.desfazer = foto;
  try { localStorage.setItem(REV_CHAVE_DESFAZER, JSON.stringify(foto)); } catch { /* grande demais: fica só na memória */ }
  $('#dlgRevisor').close();
  toast(`✓ ${total} correção(ões) em ${mudancas.length} texto(s). Para voltar: Editar → 🔍 Revisar textos importados → ↩ Desfazer a última revisão.`);
}

async function salvarMudados(rots, cantos, oracoes) {
  for (const r of rots) {
    if (r === S.roteiro) await salvarRoteiroAgora();
    else { r.atualizado = Date.now(); await DB.salvar('roteiros', r); }
  }
  for (const c of cantos) await DB.salvar('cantos', c);
  for (const o of oracoes) await DB.salvar('oracoes', o);
  if (cantos.size && typeof renderCantos === 'function') renderCantos();
  if (oracoes.size && typeof aposMudarOracoes === 'function') aposMudarOracoes();
  if (S.atual && typeof atualizarSlides === 'function') { try { S.atual.slides = gerarSlides(S.atual.item); } catch { /* item que não gera slides */ } }
  if (typeof renderSlides === 'function') renderSlides();
  if (typeof renderRoteiroLista === 'function') renderRoteiroLista();
}

function fotoDesfazer() {
  if (Rev.desfazer) return Rev.desfazer;
  try { return JSON.parse(localStorage.getItem(REV_CHAVE_DESFAZER) || 'null'); } catch { return null; }
}

function atualizarBotaoDesfazerRev() {
  const f = fotoDesfazer(), b = $('#revDesfazer');
  if (!b) return;
  b.hidden = !f;
  if (f) b.title = `Volta os textos como estavam antes da revisão de ${new Date(f.quando).toLocaleString('pt-BR', { dateStyle: 'short', timeStyle: 'short' })}`;
}

async function desfazerRevisao() {
  const f = fotoDesfazer();
  if (!f) return toast('Não há revisão para desfazer.');
  if (!confirm(`Voltar os textos como estavam antes da revisão de ${new Date(f.quando).toLocaleString('pt-BR', { dateStyle: 'short', timeStyle: 'short' })}?\n\nO que você mudou à mão nesses textos depois disso também volta.`)) return;
  const rots = new Set(), cantos = new Set(), oracoes = new Set();
  for (const x of f.roteiros) { const r = S.roteiros.find(k => k.id === x.id); if (r) { r.itens = x.itens; rots.add(r); } }
  for (const x of f.cantos) { const c = S.cantos.find(k => k.id === x.id); if (c) { c.letra = x.letra; c.refrao = x.refrao; cantos.add(c); } }
  const ors = typeof Oracoes !== 'undefined' ? Oracoes.lista : [];
  for (const x of f.oracoes) { const o = ors.find(k => k.id === x.id); if (o) { o.texto = x.texto; oracoes.add(o); } }
  // o item aberto pode ter sido trocado por uma cópia: reabre pelo id
  if (S.atual?.item && rots.has(S.roteiro)) { const novo = S.roteiro.itens.find(i => i.id === S.atual.item.id); if (novo) S.atual.item = novo; }
  await salvarMudados(rots, cantos, oracoes);
  Rev.desfazer = null;
  try { localStorage.removeItem(REV_CHAVE_DESFAZER); } catch { /* */ }
  $('#dlgRevisor').close();
  toast('↩ Textos de volta como estavam antes da revisão.');
}

// ---------- Depois de importar ----------

function revisarAoImportar(escopo, titulo) {
  setTimeout(() => { try { abrirRevisor(escopo, { auto: true, titulo }); } catch (err) { console.warn('revisor', err); } }, 400);
}

function ligarRevisor() {
  $('#revCorrigir')?.addEventListener('click', e => { e.preventDefault(); corrigirMarcados(); });
  $('#revDesfazer')?.addEventListener('click', e => { e.preventDefault(); desfazerRevisao(); });
  $('#revSeguros')?.addEventListener('click', e => { e.preventDefault(); $$('#revLista [data-rev]').forEach(c => { c.checked = !!Rev.lista[+c.dataset.rev].seguro; }); });
  $('#revTodos')?.addEventListener('click', e => { e.preventDefault(); const cs = $$('#revLista [data-rev]'); const marcar = cs.some(c => !c.checked); cs.forEach(c => { c.checked = marcar; }); });
}
document.addEventListener('DOMContentLoaded', ligarRevisor);
if (document.readyState !== 'loading') ligarRevisor();
