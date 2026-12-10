// Наглядные блоки в разборах ЛР и СР.
// prism — карта перебора всех призм ЛР-8 (анимация «Перебор»: клетки открываются в порядке циклов,
//         рамка лучшей призмы переезжает, равные лучшему отмечаются в конце);
// equation — живой график уравнения СР-8 с ползунками a, b, c (корни плавно скользят)
//            и дерево случаев, по которому пробегает путь к коду ответа.

const css = (name, fb = '#888') => getComputedStyle(document.documentElement).getPropertyValue(name).trim() || fb;
const fmt6 = (x) => (Object.is(x, -0) || (x < 0 && x > -5e-7) ? '-' + Math.abs(x).toFixed(6) : x.toFixed(6)); // как printf: −0 печатается с минусом

function setupCanvas(cv, w, h) {
  const dpr = Math.min(2, window.devicePixelRatio || 1);
  cv.width = Math.round(w * dpr); cv.height = Math.round(h * dpr);
  cv.style.width = w + 'px'; cv.style.height = h + 'px';
  const ctx = cv.getContext('2d');
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  return ctx;
}

export function mountViz(box, kind, motion) {
  if (kind === 'prism') return prismViz(box, motion);
  if (kind === 'equation') return equationViz(box, motion);
  if (kind === 'base7') return base7Viz(box, motion);
  if (kind === 'rectree') return recTreeViz(box, motion);
  return null;
}

// ———————————————— ЛР-8: карта перебора ————————————————
function prismViz(box, motion) {
  const N = 50, cell = 8, L = 30, T = 22;
  const S = (h, a) => 2 * a * a + 4 * a * h, V = (h, a) => a * a * h;
  const dev = (h, a) => Math.abs(V(h, a) / S(h, a) - 1);
  box.innerHTML = `<div class="vz-prism">
    <div><canvas data-heat></canvas><div class="vz-leg"><i class="b0"></i>V/S = 1<i class="b1"></i>&lt; 0.05<i class="b2"></i>&lt; 0.2<i class="b3"></i>&lt; 0.5<i class="b4"></i>дальше</div></div>
    <div class="vz-side"><canvas data-box></canvas><div class="vz-info" data-info>Наведите на клетку: строка — h, столбец — a.</div>
    <div class="wk-st-a"><button class="btn small primary" data-scan>▶ Перебор, как в программе</button></div></div></div>`;
  const heat = box.querySelector('[data-heat]'), boxCv = box.querySelector('[data-box]'), info = box.querySelector('[data-info]');
  const W = L + N * cell + 8, H = T + N * cell + 8;
  const ctx = setupCanvas(heat, W, H), bctx = setupCanvas(boxCv, 220, 190);
  const band = (d) => (d < 1e-12 ? css('--yellow') : d < 0.05 ? css('--green') : d < 0.2 ? css('--blue') : d < 0.5 ? css('--violet') : css('--panel3'));
  let shown = N * N, best = null, ties = [], scanning = false, hover = null;
  const all = [];
  for (let h = 1; h <= N; h++) for (let a = 1; a <= N; a++) all.push([h, a]);
  // эталонный ответ: строгое «<», h — внешний цикл
  const finalBest = (() => { let b = [1, 1], bd = dev(1, 1); for (const [h, a] of all) if (dev(h, a) < bd) { bd = dev(h, a); b = [h, a]; } return b; })();
  const tiesAll = all.filter(([h, a]) => dev(h, a) < 1e-12);
  best = finalBest; ties = tiesAll;
  const xy = (h, a) => [L + (a - 1) * cell, T + (h - 1) * cell];
  function draw() {
    ctx.clearRect(0, 0, W, H);
    ctx.fillStyle = css('--muted'); ctx.font = `10px ${css('--mono', 'monospace')}`; ctx.textAlign = 'center'; ctx.textBaseline = 'alphabetic';
    for (const v of [1, 10, 20, 30, 40, 50]) { ctx.fillText(String(v), L + (v - 0.5) * cell, T - 6); }
    ctx.textAlign = 'right'; ctx.textBaseline = 'middle';
    for (const v of [1, 10, 20, 30, 40, 50]) ctx.fillText(String(v), L - 5, T + (v - 0.5) * cell);
    for (let i = 0; i < shown; i++) {
      const [h, a] = all[i], [x, y] = xy(h, a);
      ctx.fillStyle = band(dev(h, a));
      ctx.fillRect(x, y, cell - 1, cell - 1);
    }
    ctx.strokeStyle = css('--line'); ctx.lineWidth = 1; ctx.strokeRect(L - 0.5, T - 0.5, N * cell, N * cell);
    if (!scanning) for (const [h, a] of ties) { const [x, y] = xy(h, a); ctx.strokeStyle = css('--text'); ctx.lineWidth = 1; ctx.strokeRect(x - 2.5, y - 2.5, cell + 4, cell + 4); }
    if (best) { const [x, y] = xy(best[0], best[1]); ctx.strokeStyle = css('--red'); ctx.lineWidth = 2; ctx.strokeRect(x - 4, y - 4, cell + 7, cell + 7); }
    if (hover) { const [x, y] = xy(hover[0], hover[1]); ctx.strokeStyle = css('--accent'); ctx.lineWidth = 1.5; ctx.strokeRect(x - 1.5, y - 1.5, cell + 2, cell + 2); }
  }
  function prism(h, a) {
    bctx.clearRect(0, 0, 220, 190);
    const k = 120 / Math.max(a * 1.6, h, 1);
    const sa = a * k, sh = h * k, dx = sa * 0.55, dy = sa * 0.32;
    const x0 = 110 - (sa + dx) / 2, y0 = 100 + (sh + dy) / 2 - 10;
    // нижняя грань (видимые рёбра), передняя, верхняя
    const P = (x, y) => [x0 + x, y0 - y];
    const A = P(0, 0), B = P(sa, 0), C = P(sa + dx, dy), D = P(dx, dy);
    const up = (p) => [p[0], p[1] - sh];
    bctx.lineWidth = 1.2;
    bctx.fillStyle = css('--tint', 'rgba(127,127,127,.1)');
    bctx.strokeStyle = css('--accent');
    const poly = (pts, fill) => { bctx.beginPath(); pts.forEach((p, i) => (i ? bctx.lineTo(...p) : bctx.moveTo(...p))); bctx.closePath(); if (fill) { bctx.fillStyle = fill; bctx.fill(); } bctx.stroke(); };
    poly([A, B, up(B), up(A)], css('--panel2'));
    poly([B, C, up(C), up(B)], css('--panel3'));
    poly([up(A), up(B), up(C), up(D)], css('--panel'));
    bctx.setLineDash([3, 3]); bctx.beginPath(); bctx.moveTo(...A); bctx.lineTo(...D); bctx.lineTo(...C); bctx.moveTo(...D); bctx.lineTo(...up(D)); bctx.stroke(); bctx.setLineDash([]);
    bctx.fillStyle = css('--text'); bctx.font = `11px ${css('--mono', 'monospace')}`; bctx.textAlign = 'center';
    bctx.fillText(`a = ${a}`, (A[0] + B[0]) / 2, A[1] + 14);
    bctx.textAlign = 'left'; bctx.fillText(`h = ${h}`, B[0] + dx + 6, (C[1] + up(C)[1]) / 2);
  }
  function describe(h, a, note = '') {
    const s = S(h, a), v = V(h, a), r = v / s;
    info.innerHTML = `${note}<b>h = ${h}, a = ${a}</b><br>S = 2a² + 4ah = ${s}<br>V = a²h = ${v}<br>V/S = ${r.toFixed(4)} · |V/S − 1| = ${Math.abs(r - 1).toFixed(4)}`;
    prism(h, a);
  }
  heat.addEventListener('mousemove', (e) => {
    if (scanning) return;
    const r = heat.getBoundingClientRect();
    const a = Math.floor((e.clientX - r.left - L) / cell) + 1, h = Math.floor((e.clientY - r.top - T) / cell) + 1;
    if (a < 1 || a > N || h < 1 || h > N) return;
    hover = [h, a]; draw(); describe(h, a);
  });
  heat.addEventListener('mouseleave', () => { hover = null; draw(); describe(...finalBest, '<span class="good">Ответ: </span>'); });
  box.querySelector('[data-scan]').addEventListener('click', () => {
    if (scanning) return;
    scanning = true; hover = null; shown = 0;
    let b = null, bd = Infinity, changes = 0;
    const per = motion ? 22 : N * N;
    const step = () => {
      if (!box.isConnected) return;
      const end = Math.min(N * N, shown + per);
      for (; shown < end; shown++) {
        const [h, a] = all[shown], d = dev(h, a);
        if (!b || d < bd) { b = [h, a]; bd = d; changes++; }
      }
      best = b; draw();
      info.innerHTML = `перебор: h = ${all[shown - 1][0]}, a = ${all[shown - 1][1]}<br>лучшая пока: <b>h = ${b[0]}, a = ${b[1]}</b>, |V/S − 1| = ${bd.toFixed(4)}<br>лучшая сменилась ${changes} раз`;
      if (b) prism(b[0], b[1]);
      if (shown < N * N) requestAnimationFrame(step);
      else { scanning = false; draw(); describe(b[0], b[1], `<span class="good">Перебор закончен.</span> Белыми рамками отмечены все ${ties.length} призмы с V/S = 1 — программа со строгим «<» оставляет первую из них.<br>`); }
    };
    step();
  });
  draw(); describe(...finalBest, '<span class="good">Ответ: </span>');
  return { destroy() {} };
}

// ———————————————— СР-8: график и дерево случаев ————————————————
/** Та же логика, что в эталоне на C. */
export function solveEq(a, b, c) {
  if (c === 0) return a === b ? { code: 3, path: ['c0', 'ab1', 'L3a'] } : { code: 1, roots: [-a], path: ['c0', 'ab1', 'L1a'] };
  const p = c * b - 1, D = p * p + 4 * c * a;
  if (D < 0) return { code: 2, D, path: ['c0', 'd0', 'L2'] };
  if (D === 0) {
    const x = -p / (2 * c);
    return a === b ? { code: 3, D, extra: x, path: ['c0', 'd0', 'd1', 'ab2', 'L3b'] } : { code: 1, D, roots: [x], path: ['c0', 'd0', 'd1', 'ab2', 'L1b'] };
  }
  let r1 = (-p - Math.sqrt(D)) / (2 * c), r2 = (-p + Math.sqrt(D)) / (2 * c);
  if (r1 > r2) [r1, r2] = [r2, r1];
  if (a === b) return { code: 1, D, roots: [1 / c], extra: -b, path: ['c0', 'd0', 'd1', 'ab3', 'L1c'] };
  return { code: 0, D, roots: [r1, r2], path: ['c0', 'd0', 'd1', 'ab3', 'L0'] };
}
const CODE_TXT = { 0: 'два корня', 1: 'только один корень', 2: 'вещественных корней нет (комплексные)', 3: 'уравнение не имеет решений' };

// узлы дерева: id, x, y, текст; рёбра: from, to, подпись
const TN = [
  ['c0', 300, 24, 'c = 0 ?'],
  ['ab1', 130, 84, 'a = b ?'], ['d0', 420, 84, 'D < 0 ?'],
  ['L3a', 62, 148, '3 · нет решений', 1], ['L1a', 190, 148, '1 · x = −a', 1],
  ['L2', 340, 148, '2 · комплексные', 1], ['d1', 500, 148, 'D = 0 ?'],
  ['ab2', 410, 210, 'a = b ?'], ['ab3', 590, 210, 'a = b ?'],
  ['L3b', 350, 270, '3 · корень = −b', 1], ['L1b', 470, 270, '1 · x = −p/2c', 1],
  ['L1c', 560, 270, '1 · x = 1/c', 1], ['L0', 660, 270, '0 · два корня', 1],
];
const TE = [['c0', 'ab1', 'да'], ['c0', 'd0', 'нет'], ['ab1', 'L3a', 'да'], ['ab1', 'L1a', 'нет'], ['d0', 'L2', 'да'], ['d0', 'd1', 'нет'], ['d1', 'ab2', 'да'], ['d1', 'ab3', 'нет'], ['ab2', 'L3b', 'да'], ['ab2', 'L1b', 'нет'], ['ab3', 'L1c', 'да'], ['ab3', 'L0', 'нет']];

function equationViz(box, motion) {
  const PRE = [['код 0', 1, 2, 3], ['код 1: x = −b отброшен', 2, 2, 1], ['код 1: c = 0', 3, 1, 0], ['код 1: D = 0', -1, 3, 1], ['код 2', -5, 1, 1], ['код 3: c = 0, a = b', 4, 4, 0], ['код 3: D = 0, a = b', 1, 1, -1]];
  const node = (id) => TN.find(n => n[0] === id);
  box.innerHTML = `<div class="vz-eq">
    <div class="vz-ctl">${['a', 'b', 'c'].map(k => `<label><span>${k}</span><input type="range" min="-5" max="5" step="0.5" data-k="${k}"><b data-v="${k}"></b></label>`).join('')}</div>
    <div class="vz-pre">${PRE.map((p, i) => `<button class="chip" data-pre="${i}">${p[0]}</button>`).join('')}</div>
    <div class="vz-graph"><canvas data-g></canvas><div class="vz-res" data-res></div></div>
    <svg class="vz-tree" viewBox="0 0 720 300" data-tree>
      ${TE.map(([f, t, l]) => { const A = node(f), B = node(t); return `<g class="te" data-e="${f}-${t}"><line x1="${A[1]}" y1="${A[2] + 12}" x2="${B[1]}" y2="${B[2] - 12}"/><text x="${(A[1] + B[1]) / 2 + (B[1] < A[1] ? -10 : 10)}" y="${(A[2] + B[2]) / 2 + 2}">${l}</text></g>`; }).join('')}
      ${TN.map(([id, x, y, t, leaf]) => `<g class="tn${leaf ? ' leaf' : ''}" data-n="${id}"><rect x="${x - (leaf ? 54 : 40)}" y="${y - 12}" width="${leaf ? 108 : 80}" height="24"/><text x="${x}" y="${y + 4}">${t}</text></g>`).join('')}
    </svg></div>`;
  const cv = box.querySelector('[data-g]'), res = box.querySelector('[data-res]'), tree = box.querySelector('[data-tree]');
  const inputs = Object.fromEntries([...box.querySelectorAll('[data-k]')].map(i => [i.dataset.k, i]));
  let target = { a: 1, b: 2, c: 3 }, cur = { ...target }, from = null, t0 = 0, raf = 0, ctx, GW = 560, GH = 300, pathTimer = [];
  const size = () => { GW = Math.max(280, Math.min(640, box.clientWidth - 2)); GH = Math.round(GW * 0.52); ctx = setupCanvas(cv, GW, GH); };
  const R = 6, X = (x) => (x + R) / (2 * R) * GW, Y = (y) => GH - (y + R) / (2 * R) * GH;
  function drawGraph(p) {
    const { a, b, c } = p;
    ctx.clearRect(0, 0, GW, GH);
    ctx.fillStyle = css('--bg'); ctx.fillRect(0, 0, GW, GH);
    ctx.strokeStyle = css('--line'); ctx.lineWidth = 1;
    for (let i = -R; i <= R; i++) { ctx.beginPath(); ctx.moveTo(X(i), 0); ctx.lineTo(X(i), GH); ctx.moveTo(0, Y(i)); ctx.lineTo(GW, Y(i)); ctx.stroke(); }
    ctx.strokeStyle = css('--muted'); ctx.beginPath(); ctx.moveTo(X(-R), Y(0)); ctx.lineTo(X(R), Y(0)); ctx.moveTo(X(0), 0); ctx.lineTo(X(0), GH); ctx.stroke();
    // асимптота x = −b
    ctx.setLineDash([5, 4]); ctx.strokeStyle = css('--red'); ctx.beginPath(); ctx.moveTo(X(-b), 0); ctx.lineTo(X(-b), GH); ctx.stroke(); ctx.setLineDash([]);
    ctx.fillStyle = css('--red'); ctx.font = `11px ${css('--mono', 'monospace')}`; ctx.fillText('x = −b', Math.min(GW - 50, X(-b) + 4), 14);
    // левая часть: (x + a) / (x + b)
    ctx.strokeStyle = css('--blue'); ctx.lineWidth = 2;
    ctx.beginPath();
    let pen = false, prevSide = 0;
    for (let i = 0; i <= 800; i++) {
      const x = -R + (2 * R * i) / 800, den = x + b;
      const side = Math.sign(den);
      if (Math.abs(den) < 1e-3 || (prevSide && side !== prevSide)) { pen = false; prevSide = side; continue; }
      prevSide = side;
      const y = (x + a) / den;
      if (Math.abs(y) > 40) { pen = false; continue; }
      if (!pen) { ctx.moveTo(X(x), Y(y)); pen = true; } else ctx.lineTo(X(x), Y(y));
    }
    ctx.stroke();
    // a = b: левая часть — прямая y = 1 с выколотой точкой x = −b
    if (Math.abs(a - b) < 1e-9) { ctx.fillStyle = css('--bg'); ctx.strokeStyle = css('--blue'); ctx.lineWidth = 2; ctx.beginPath(); ctx.arc(X(-b), Y(1), 5, 0, Math.PI * 2); ctx.fill(); ctx.stroke(); ctx.lineWidth = 1; ctx.fillStyle = css('--blue'); ctx.fillText('выколотая точка', X(-b) + 8, Y(1) - 8); }
    // правая часть: c·x
    ctx.strokeStyle = css('--yellow'); ctx.beginPath(); ctx.moveTo(X(-R), Y(-R * c)); ctx.lineTo(X(R), Y(R * c)); ctx.stroke();
    ctx.lineWidth = 1;
    // корни (по текущим, плавно меняющимся значениям)
    const r = solveEq(+a.toFixed(6), +b.toFixed(6), +c.toFixed(6));
    for (const x of r.roots || []) { ctx.fillStyle = css('--green'); ctx.fillRect(X(x) - 5, Y(c * x) - 5, 10, 10); ctx.fillStyle = css('--text'); ctx.fillText('x = ' + x.toFixed(3), X(x) + 8, Y(c * x) - 8); }
    if (r.extra != null) { const x = r.extra; ctx.strokeStyle = css('--red'); ctx.lineWidth = 2; ctx.strokeRect(X(x) - 5, Y(c * x) - 5, 10, 10); ctx.beginPath(); ctx.moveTo(X(x) - 7, Y(c * x) - 7); ctx.lineTo(X(x) + 7, Y(c * x) + 7); ctx.stroke(); ctx.lineWidth = 1; ctx.fillStyle = css('--red'); ctx.fillText('x = −b отброшен', X(x) + 9, Y(c * x) + 16); }
    ctx.fillStyle = css('--blue'); ctx.fillText('y = (x + a)/(x + b)', 8, GH - 24); ctx.fillStyle = css('--yellow'); ctx.fillText('y = c·x', 8, GH - 8);
  }
  function showResult() {
    const { a, b, c } = target;
    const r = solveEq(a, b, c);
    const D = r.D != null ? ` · D = ${+r.D.toFixed(4)}` : '';
    res.innerHTML = `<b class="vz-code">${r.code}</b> ${CODE_TXT[r.code]}${D}<br><span class="muted">вывод программы:</span> <code>${[r.code, ...(r.roots || []).map(fmt6)].join(' ↵ ')} ↵</code>`;
    // путь по дереву — узлы загораются по очереди
    pathTimer.forEach(clearTimeout); pathTimer = [];
    tree.querySelectorAll('.on').forEach(e => e.classList.remove('on', 'end'));
    r.path.forEach((id, i) => {
      const go = () => {
        tree.querySelector(`[data-n="${id}"]`)?.classList.add('on');
        if (i) tree.querySelector(`[data-e="${r.path[i - 1]}-${id}"]`)?.classList.add('on');
        if (i === r.path.length - 1) tree.querySelector(`[data-n="${id}"]`)?.classList.add('end');
      };
      if (motion) pathTimer.push(setTimeout(go, i * 170)); else go();
    });
  }
  function setTarget(p) {
    target = p;
    for (const k of ['a', 'b', 'c']) { inputs[k].value = p[k]; box.querySelector(`[data-v="${k}"]`).textContent = p[k]; }
    showResult();
    from = { ...cur }; t0 = performance.now();
    cancelAnimationFrame(raf);
    const tick = (t) => {
      if (!box.isConnected) return;
      const k = motion ? Math.min(1, (t - t0) / 420) : 1, e = 1 - Math.pow(1 - k, 3);
      for (const key of ['a', 'b', 'c']) cur[key] = from[key] + (target[key] - from[key]) * e;
      drawGraph(k >= 1 ? target : cur);
      if (k < 1) raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
  }
  box.addEventListener('input', (e) => { const k = e.target.dataset?.k; if (k) setTarget({ ...target, [k]: +e.target.value }); });
  box.addEventListener('click', (e) => { const b = e.target.closest('[data-pre]'); if (b) { const p = PRE[+b.dataset.pre]; setTarget({ a: p[1], b: p[2], c: p[3] }); } });
  size();
  new ResizeObserver(() => { const w = Math.max(280, Math.min(640, box.clientWidth - 2)); if (w !== GW) { size(); drawGraph(target); } }).observe(box);
  setTarget(target);
  return null;
}

// ———————————————— ЛР-9 / СР-9: перевод в семеричную и обратно по шагам ————————————————
const LIM7 = 2146666666;
function base7Viz(box, motion) {
  box.innerHTML = `<div class="vz-b7">
    <div class="vz-b7c"><div class="seg" data-dir><button data-d="to7" class="on">десятичное → семеричное</button><button data-d="to10">семеричное → десятичное</button></div>
    <label>число <input type="text" inputmode="numeric" value="-68" data-num></label><button class="btn small primary" data-go>▶ Перевести</button></div>
    <div class="vz-b7s" data-steps></div><div class="vz-b7r" data-res></div></div>`;
  const steps = box.querySelector('[data-steps]'), res = box.querySelector('[data-res]'), inp = box.querySelector('[data-num]');
  let dir = 'to7', timers = [];
  const clear = () => { timers.forEach(clearTimeout); timers = []; };
  const later = (f, i) => { if (motion) timers.push(setTimeout(f, i * 420)); else f(); };
  function go() {
    clear();
    const raw = inp.value.trim();
    if (!/^-?\d{1,12}$/.test(raw)) { steps.innerHTML = ''; res.innerHTML = '<span class="bad">Введите целое число (до 12 цифр).</span>'; return; }
    const x = Number(raw), neg = x < 0, a0 = Math.abs(x);
    steps.innerHTML = ''; res.innerHTML = '';
    if (dir === 'to7') {
      steps.innerHTML = `<table class="tbl vz-b7t"><tr><th>a</th><th>a % 7 — цифра</th><th>a / 7</th><th>вес k</th><th>запись r</th></tr></table><div class="vz-b7d" data-digits></div>`;
      const tb = steps.querySelector('table'), dg = steps.querySelector('[data-digits]');
      let a = a0, r = 0, k = 1, i = 0, ovf = false;
      const digits = [];
      if (a === 0) tb.insertAdjacentHTML('beforeend', '<tr><td colspan="5">число 0 — запись 0</td></tr>');
      while (a > 0) {
        const d = a % 7, q = Math.floor(a / 7);
        if (d * k > LIM7 - r) { ovf = true; }
        const row = `<tr class="vz-in"><td>${a}</td><td><b>${d}</b></td><td>${q}</td><td>${k}</td><td>${ovf ? '<span class="bad">не помещается</span>' : r + d * k}</td></tr>`;
        const di = d;
        later(() => { tb.insertAdjacentHTML('beforeend', row); dg.insertAdjacentHTML('afterbegin', `<i class="vz-in">${di}</i>`); }, i++);
        if (ovf) break;
        r += d * k; a = q; digits.push(d);
        if (a > 0) { if (k > LIM7 / 10) { ovf = true; later(() => tb.insertAdjacentHTML('beforeend', '<tr class="vz-in"><td colspan="5"><span class="bad">вес разряда больше LIM/10, а цифры ещё остались — переполнение</span></td></tr>'), i++); break; } k *= 10; }
      }
      later(() => { res.innerHTML = ovf ? '<b class="bad">!</b> — запись выходит за ±2 146 666 666' : `${x}₁₀ = <b>${neg && r ? '-' : ''}${r}</b>₇${neg ? ' (знак вернули в конце)' : ''}`; }, i);
    } else {
      if (/[789]/.test(raw)) { res.innerHTML = '<span class="bad">В семеричной записи бывают только цифры 0…6.</span>'; return; }
      const ds = String(a0).split('').map(Number);
      steps.innerHTML = `<div class="vz-b7w">${ds.map((d, j) => `<div><b>${d}</b><small>·7<sup>${ds.length - 1 - j}</sup></small><em data-w="${j}"></em></div>`).join('')}</div>`;
      let sum = 0, i = 0;
      for (let j = ds.length - 1; j >= 0; j--) {
        const p = 7 ** (ds.length - 1 - j), v = ds[j] * p;
        sum += v;
        const s2 = sum, jj = j;
        later(() => { const el = steps.querySelector(`[data-w="${jj}"]`); el.textContent = `= ${v}`; el.parentElement.classList.add('on'); res.innerHTML = `сумма: <b>${s2}</b>`; }, i++);
      }
      later(() => { res.innerHTML = `${raw}₇ = <b>${neg && sum ? '-' : ''}${sum}</b>₁₀`; }, i);
    }
  }
  box.querySelector('[data-dir]').addEventListener('click', (e) => {
    const b = e.target.closest('[data-d]'); if (!b) return;
    dir = b.dataset.d; box.querySelectorAll('[data-d]').forEach(x => x.classList.toggle('on', x === b));
    inp.value = dir === 'to7' ? '-68' : '126'; go();
  });
  box.querySelector('[data-go]').addEventListener('click', go);
  inp.addEventListener('keydown', (e) => { if (e.key === 'Enter') go(); });
  go();
}

// ———————————————— ЛР-10: дерево рекурсивных вызовов ————————————————
function recTreeViz(box, motion) {
  const PRE = [[5, 3], [1, 1], [2, 3], [0, 5], [6, 3], [4, 4]];
  box.innerHTML = `<div class="vz-rt"><div class="vz-b7c"><label>n <input type="number" min="0" max="99" value="2" data-n></label><label>m <input type="number" min="0" max="99" value="3" data-m></label><button class="btn small primary" data-go>▶ Построить дерево</button><span class="vz-pre">${PRE.map(([n, m]) => `<button class="chip" data-p="${n},${m}">F(${n}, ${m})</button>`).join('')}</span></div>
    <div class="vz-rtc" data-cnt></div><div class="vz-rtw"><svg data-svg></svg></div><div class="vz-b7r" data-res></div></div>`;
  const svg = box.querySelector('[data-svg]'), cnt = box.querySelector('[data-cnt]'), res = box.querySelector('[data-res]');
  const LIMIT = 24;
  let timers = [];
  function build(n0, m0) {
    const nodes = [];
    let calls = 0, cut = false;
    const rec = (n, m, depth, parent, anc) => {
      if (cut) return null;
      if (++calls > LIMIT) { cut = true; nodes.push({ n, m, depth, parent, kind: 'cut' }); return null; }
      const nd = { n, m, depth, parent, kids: [] };
      nodes.push(nd);
      if (parent) parent.kids.push(nd);
      const p = n * m;
      if (p % 2 === 1) { nd.kind = 'leaf'; nd.val = Math.max(n + m, p); return nd.val; }
      nd.kind = anc.some(([a, b]) => a === n && b === m) ? 'repeat' : 'node';
      const a = rec(p / 2, m, depth + 1, nd, [...anc, [n, m]]);
      const b = rec(n, p / 2, depth + 1, nd, [...anc, [n, m]]);
      return a == null || b == null ? null : a + b;
    };
    const val = rec(n0, m0, 0, null, []);
    // раскладка: листья (и узлы без видимых детей) по порядку, родитель — посередине детей
    let slot = 0;
    const place = (nd) => { if (!nd.kids?.length) { nd.x = slot++; return; } nd.kids.forEach(place); nd.x = (nd.kids[0].x + nd.kids[nd.kids.length - 1].x) / 2; };
    const cutNode = nodes.find(x => x.kind === 'cut');
    if (cutNode) { cutNode.kids = []; cutNode.parent ? cutNode.parent.kids.push(cutNode) : null; }
    place(nodes[0]);
    return { nodes, val, cut };
  }
  function draw(n0, m0) {
    timers.forEach(clearTimeout); timers = [];
    const { nodes, val, cut } = build(n0, m0);
    const W = 104, H = 58, maxX = Math.max(...nodes.map(x => x.x)), maxD = Math.max(...nodes.map(x => x.depth));
    const vw = (maxX + 1) * W + 20, vh = (maxD + 1) * H + 20;
    svg.setAttribute('viewBox', `0 0 ${vw} ${vh}`); svg.style.width = Math.max(320, vw) + 'px'; svg.style.height = vh + 'px';
    const X = (nd) => 10 + nd.x * W + W / 2, Y = (nd) => 10 + nd.depth * H + 16;
    svg.innerHTML = nodes.map((nd, i) => {
      const edge = nd.parent ? `<line x1="${X(nd.parent)}" y1="${Y(nd.parent) + 14}" x2="${X(nd)}" y2="${Y(nd) - 14}"/>` : '';
      const txt = nd.kind === 'cut' ? 'порог!' : `F(${nd.n}, ${nd.m})`;
      const sub = nd.kind === 'leaf' ? `= ${nd.val}` : nd.kind === 'repeat' ? 'повтор' : nd.kind === 'cut' ? `> ${LIMIT} вызовов` : `n·m = ${nd.n * nd.m}`;
      return `<g class="rt ${nd.kind}" data-i="${i}" style="opacity:${motion ? 0 : 1}">${edge}<rect x="${X(nd) - 48}" y="${Y(nd) - 14}" width="96" height="30"/><text x="${X(nd)}" y="${Y(nd) - 1}">${txt}</text><text class="s" x="${X(nd)}" y="${Y(nd) + 11}">${sub}</text></g>`;
    }).join('');
    const finish = () => { cnt.textContent = `вызовов: ${Math.min(nodes.length, LIMIT + (cut ? 1 : 0))}${cut ? ` — порог ${LIMIT} превышен` : ''}`; res.innerHTML = cut ? `<b class="bad">!</b> — бесконечный рекурсивный вызов: n·m = ${n0 * m0} чётно` : `F(${n0}, ${m0}) = <b>${val}</b> — n·m = ${n0 * m0} нечётно, рекурсии нет`; };
    if (!motion) { finish(); return; }
    res.innerHTML = '';
    nodes.forEach((nd, i) => timers.push(setTimeout(() => { const g = svg.querySelector(`[data-i="${i}"]`); if (g) { g.style.opacity = 1; g.classList.add('pop'); } cnt.textContent = `вызовов: ${i + 1}`; }, i * 160)));
    timers.push(setTimeout(finish, nodes.length * 160 + 100));
  }
  const nI = box.querySelector('[data-n]'), mI = box.querySelector('[data-m]');
  const go = () => { const n = Math.max(0, Math.min(99, +nI.value || 0)), m = Math.max(0, Math.min(99, +mI.value || 0)); draw(n, m); };
  box.querySelector('[data-go]').addEventListener('click', go);
  box.addEventListener('click', (e) => { const b = e.target.closest('[data-p]'); if (!b) return; const [n, m] = b.dataset.p.split(',').map(Number); nI.value = n; mI.value = m; draw(n, m); });
  go();
}
