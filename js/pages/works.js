// Раздел «Разборы ЛР и СР»: подробный разбор каждой лабораторной и самостоятельной работы.
// Условие → суть и ловушки → идея → план → пошаговая сборка кода → разметка вывода →
// трассировка → типичные ошибки (с посимвольной сверкой) → проверь себя → проверка своего решения.
import { WORKS, WORK_GROUPS, applyMistake, checkRules } from '../content/works.js';
import { mountViz } from './worksviz.js';
import { LESSONS } from '../content/lessons.js';

// вопросы по теме 7 (массивы и указатели) — у неё нет уроков с мини-тестами
const T7 = [
  { q: 'Как объявить массив из 10 целых чисел?', opts: ['int a[10];', 'int a(10);', 'array int a = 10;'], a: 0, ex: 'Размер массива пишется в квадратных скобках.' },
  { q: 'Какой индекс у последнего элемента массива int a[10]?', opts: ['10', '9', '1'], a: 1, ex: 'Индексы начинаются с 0, последний — 9.' },
  { q: 'p указывает на a[0]. Что такое *(p + 3)?', opts: ['a[3]', 'адрес a[3]', 'a[0] + 3'], a: 0, ex: 'p + 3 — адрес элемента a[3], * — его значение.' },
  { q: 'Что выведет printf("%d", a[10]) для int a[10]?', opts: ['последний элемент', 'ошибка компиляции', 'неопределённое поведение: выход за границу массива'], a: 2, ex: 'Компилятор не проверяет границы, а элемента a[10] не существует.' },
  { q: 'Чему равно sizeof(a) / sizeof(a[0]) для double a[25]?', opts: ['25', '200', '8'], a: 0, ex: 'Размер массива в байтах, делённый на размер элемента, — число элементов.' },
];

/** Банк вопросов теста по семестру: { topic, q, opts, a, ex, from }. */
function testBank() {
  const bank = [];
  for (const l of LESSONS) if (l.topic >= 1 && l.topic <= 10) for (const q of l.quiz || []) bank.push({ ...q, topic: l.topic, from: { kind: 'learn', id: l.id, title: `${l.num}. ${l.title}` } });
  for (const q of T7) bank.push({ ...q, topic: 7, from: { kind: 'works', id: 'lr7', title: 'Тема 7. Массивы и указатели' } });
  for (const w of WORKS) { const m = /Тема (\d+)/.exec(w.topic); if (m && +m[1] === 7) for (const q of w.quiz || []) bank.push({ ...q, topic: 7, from: { kind: 'works', id: w.id, title: w.title } }); }
  return bank;
}
const shuffle = (arr) => { const a = arr.slice(); for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; } return a; };
import { TASKS, compareOutput } from '../content/tasks.js';
import { offlineExpected, checkOffline } from './practice.js';

/** Работы «на компьютере» в песочнице запускаются на уменьшенных данных. */
const sandbox = (t, code) => (t?.offline?.demo || []).reduce((c, [from, to]) => c.replace(from, to), code);
import { compile, Interpreter, RuntimeError } from '../compiler/index.js';
import { highlight } from '../ui/highlight.js';
import { esc } from '../universe/explain.js';
import { store } from '../store.js';
import { settings } from '../ui/settings.js';

const taskOf = (w) => TASKS.find(t => t.id === w.task);
const kindCls = (w) => (w.kind === 'ЛР' ? 'lr' : w.kind === 'СР' ? 'sr' : 'ex');
const label = (w) => `${w.kind}-${w.num}${w.variant ? ' · ' + w.variant : ''}`;
const motion = () => settings.get('run.anims') !== false && !matchMedia('(prefers-reduced-motion: reduce)').matches;

/** Запуск программы в песочнице: вывод, ошибка и (по желанию) журнал printf. */
function run(code, input, { outLog = false, stepLimit = 4_000_000 } = {}) {
  const c = compile(code);
  if (!c.ok) return { compileError: c.diagnostics.find(d => d.severity === 'error'), output: '' };
  const it = new Interpreter(c.program, c.pp, { stdin: input, source: code, stepLimit, tracing: false, outLog });
  const gen = it.run();
  let error = null;
  try { for (;;) if (gen.next().done) break; }
  catch (e) { if (e instanceof RuntimeError) error = e; else throw e; }
  return { output: it.output, error, log: it.outLog };
}

/** Видимые пробелы и переводы строк. */
const vis = (ch) => (ch === ' ' ? '·' : ch === '\n' ? '↵' : ch === '\t' ? '→' : ch);
const visText = (s) => esc(s).replace(/ /g, '<i class="ws">·</i>');

/** Построчное сравнение кода этапов: какие строки добавились. */
function diffLines(prev, cur) {
  const a = (prev || '').split('\n'), b = cur.split('\n');
  // наибольшая общая подпоследовательность строк — чтобы отметить только новые
  const n = a.length, m = b.length, L = Array.from({ length: n + 1 }, () => new Int16Array(m + 1));
  for (let i = n - 1; i >= 0; i--) for (let j = m - 1; j >= 0; j--) L[i][j] = a[i] === b[j] ? L[i + 1][j + 1] + 1 : Math.max(L[i + 1][j], L[i][j + 1]);
  const added = new Set();
  let i = 0, j = 0;
  while (j < m) {
    if (i < n && a[i] === b[j]) { i++; j++; }
    else if (i < n && L[i + 1][j] >= L[i][j + 1]) i++;
    else { added.add(j); j++; }
  }
  return added;
}

/** Код с подсветкой синтаксиса и отметкой новых строк. */
function codeHtml(code, added = new Set(), marks = new Map()) {
  const lines = highlight(code.replace(/\n$/, '')).split('\n');
  return lines.map((l, i) => `<div class="wk-ln${added.has(i) ? ' add' : ''}${marks.has(i) ? ' ' + marks.get(i) : ''}" style="--d:${[...added].indexOf(i)}"><span class="n">${i + 1}</span><span class="c">${l || ' '}</span></div>`).join('');
}

/** Правка «ошибки» целыми строками: от начала строки, с убранным общим отступом. */
function patchHtml(solution, m) {
  const at = solution.indexOf(m.from);
  const ls = solution.lastIndexOf('\n', at - 1) + 1;
  const pre = solution.slice(ls, at);
  const del = (pre + m.from).replace(/\n$/, '').split('\n');
  const ins = m.to ? (pre + m.to).replace(/\n$/, '').split('\n') : [];
  const ind = Math.min(...[...del, ...ins].filter(l => l.trim()).map(l => l.match(/^ */)[0].length));
  const cut = (l) => esc(l.slice(Math.min(ind, l.match(/^ */)[0].length)));
  return `<div class="wk-patch"><pre class="del">${del.map(l => '− ' + cut(l)).join('\n')}</pre><pre class="ins">${ins.length ? ins.map(l => '+ ' + cut(l)).join('\n') : '+ (строки удалены)'}</pre></div>`;
}

export class WorksPage {
  constructor(root, opts) {
    this.root = root;
    this.opts = opts;
    root.innerHTML = `<div class="page wk-page">
      <aside class="wk-side">
        <div class="wk-side-h"><b>Разборы ЛР и СР</b><small>всё, что нужно сдать — по шагам</small></div>
        <div class="wk-list" data-wklist></div>
      </aside>
      <div class="content wk-main" data-wkmain></div>
    </div>`;
    this.list = root.querySelector('[data-wklist]');
    this.main = root.querySelector('[data-wkmain]');
    root.addEventListener('click', (e) => this.onClick(e));
    root.addEventListener('change', (e) => { const sel = e.target.closest('[data-wkpick]'); if (sel) location.hash = '#/works' + (sel.value ? '/' + sel.value : ''); });
  }

  open(id) {
    if (id === 'test') { this.renderList('test'); this.renderTest(); this.main.scrollTop = 0; return; }
    const w = WORKS.find(x => x.id === id);
    this.renderList(w?.id);
    if (w) this.renderWork(w); else this.renderOverview();
    this.main.scrollTop = 0;
  }

  renderList(active) {
    const solved = store.get('practice.solved', {});
    const seen = store.get('works.seen', {});
    const best = store.get('works.test.best', null);
    this.list.innerHTML = `<div class="wk-g"><div class="wk-gt">Перед зачётом и экзаменом</div><a class="wk-it${active === 'test' ? ' on' : ''}" href="#/works/test"><span class="wk-badge ex">ТЕСТ</span><span class="wk-tt">Тест по семестру: 20 вопросов</span><span class="wk-st">${best != null ? `<b class="${best >= 12 ? 'ok' : 'seen'}">${best}</b>` : ''}</span></a></div>` + WORK_GROUPS.map(g => `<div class="wk-g"><div class="wk-gt">${esc(g.title)}</div>${g.ids.map(id => {
      const w = WORKS.find(x => x.id === id);
      return `<a class="wk-it${id === active ? ' on' : ''}" href="#/works/${id}"><span class="wk-badge ${kindCls(w)}">${w.kind}-${w.num}</span><span class="wk-tt">${esc(w.title)}${w.variant ? ` <em>${w.variant}</em>` : ''}</span><span class="wk-st">${solved[w.task] ? '<b class="ok" title="Решена в разделе «Задачи»">✓</b>' : seen[id] ? '<b class="seen" title="Разбор открывали">◦</b>' : ''}</span></a>`;
    }).join('')}</div>`).join('');
  }

  /** Выбор работы на узком экране, где нет боковой колонки. */
  pickerHtml(active) {
    return `<label class="wk-pick"><span>Работа</span><select data-wkpick><option value="">Все разборы</option><option value="test"${active === 'test' ? ' selected' : ''}>Тест по семестру</option>${WORK_GROUPS.map(g => `<optgroup label="${esc(g.title)}">${g.ids.map(id => { const w = WORKS.find(x => x.id === id); return `<option value="${id}"${id === active ? ' selected' : ''}>${label(w)}: ${esc(w.title)}</option>`; }).join('')}</optgroup>`).join('')}</select></label>`;
  }

  renderOverview() {
    const solved = store.get('practice.solved', {});
    const n = WORKS.filter(w => solved[w.task]).length;
    this.main.innerHTML = `<div class="wk-in">
      ${this.pickerHtml('')}
      <div class="kicker">Лабораторные и самостоятельные работы</div>
      <h1>Разборы ЛР и СР</h1>
      <p class="wk-lead">Каждая работа разобрана от условия до сдачи: что именно требуется, где ловушки, какая математика стоит за решением, как собрать программу по шагам, как устроен посимвольный формат вывода и какие ошибки встречаются чаще всего.</p>
      <div class="wk-sum"><div><b>${WORKS.length}</b><small>работ</small></div><div><b>${n}</b><small>сдано в «Задачах»</small></div><div><b>${WORKS.reduce((s, w) => s + w.stages.length, 0)}</b><small>шагов сборки</small></div><div><b>${WORKS.reduce((s, w) => s + (w.mistakes?.length || 0), 0)}</b><small>разобранных ошибок</small></div></div>
      <h2>Как работать с разбором</h2>
      <ol class="wk-how"><li><b>Прочитайте условие и ловушки</b> до того, как писать код: половина ошибок в ЛР и СР — в формате вывода.</li><li><b>Соберите программу по шагам.</b> На каждом шаге видно, какие строки добавились; любой шаг можно запустить.</li><li><b>Посмотрите разметку вывода:</b> какой printf и какой спецификатор напечатал каждый символ.</li><li><b>Решите сами</b> в разделе «Задачи» и вернитесь в блок «Моё решение» — он сверит ваш вывод с эталоном посимвольно.</li></ol>
      <a class="hx-works wk-testban" href="#/works/test"><div><small>Компьютерный тест</small><h3>Тест по семестру — как на зачёте и экзамене</h3><p>20 вопросов по всем 10 темам. От 12 баллов тест засчитывается и баллы добавляются к баллам за задачу.</p></div><span class="btn primary">Пройти тест</span></a>
      <div class="wk-grid">${WORKS.map(w => `<a class="wk-card" href="#/works/${w.id}"><span class="wk-badge ${kindCls(w)}">${label(w)}</span><b>${esc(w.title)}</b><small>${esc(w.topic)}</small><span class="wk-tags">${w.tags.slice(0, 3).map(t => `<i>${esc(t)}</i>`).join('')}</span>${solved[w.task] ? '<span class="wk-done">✓ сдано</span>' : ''}</a>`).join('')}</div>
    </div>`;
  }

  renderWork(w) {
    const t = taskOf(w);
    this.w = w; this.t = t;
    this.stage = 0;
    const seen = store.get('works.seen', {});
    if (!seen[w.id]) { seen[w.id] = Date.now(); store.set('works.seen', seen); }
    const input = w.input ?? t.tests[0];
    const sec = (id, title, body, n) => `<section class="wk-sec" id="wk-${id}"><h2><span class="wk-n">${n}</span>${title}</h2>${body}</section>`;
    const S = [];
    S.push(['cond', 'Условие', `<div class="wk-orig">${w.original}</div>${w.diff ? `<div class="callout"><div class="ct">Чем версия на сайте отличается</div><p>${w.diff}</p></div>` : ''}<p class="muted">Проверка: ${t.check === 'exact' ? '<b>посимвольная</b> — важен каждый пробел и перевод строки' : 'по последним числам вывода'}. Тестов: ${t.tests.length}.</p>`]);
    S.push(['need', 'Суть и что вывести', `<p class="wk-ess">${w.essence}</p><ul class="wk-need">${w.need.map((x, i) => `<li><label><input type="checkbox" data-need="${i}"><span>${x}</span></label></li>`).join('')}</ul>${(() => { const rs = checkRules(w, t, ''); return rs.length ? `<h3 class="wk-h3">Требования к программе</h3><ul class="wk-rules">${rs.map(r => `<li><span class="wk-ri">—</span>${esc(r.msg)}</li>`).join('')}</ul><p class="muted">Блок «Моё решение» проверит эти требования в вашем коде автоматически.</p>` : ''; })()}`]);
    S.push(['traps', 'Ловушки', `<div class="wk-traps">${w.traps.map(([h, d], i) => `<div class="wk-trap"><b><span>${i + 1}</span>${h}</b><p>${d}</p></div>`).join('')}</div>`]);
    S.push(['idea', 'Идея и математика', `<div class="wk-idea">${w.idea}</div>`]);
    const VIZ_TXT = {
      prism: 'Карта всех 2500 призм: строка — h, столбец — a, цвет — насколько V/S близко к единице. Красная рамка — ответ программы. «Перебор» проходит клетки в том же порядке, что и циклы.',
      equation: 'Синяя кривая — левая часть уравнения, жёлтая прямая — правая. Корни — точки пересечения. Двигайте ползунки или выберите готовый случай: корни скользят по графику, а в дереве ниже загорается путь к коду ответа.',
      base7: 'Перевод числа по шагам. Введите число: в семеричную — деление на 7, остатки становятся цифрами записи; в десятичную — каждая цифра умножается на свою степень семёрки.',
      rectree: 'Дерево рекурсивных вызовов F(n, m). Зелёные листья — нечётное n·m, ответ сразу. Красная ветка повторяет себя или растёт — счётчик вызовов доходит до порога, и программа печатает «!».',
    };
    if (w.paper) S.push(['paper', 'Решение на бумаге', `<div class="wk-paper">${w.paper.html}${w.paper.consts?.length ? `<h3 class="wk-h3">Готовые значения для кода</h3><table class="tbl wk-consts"><tr><th>имя</th><th>значение</th><th>что это</th></tr>${w.paper.consts.map(([n, v, c]) => `<tr><td><code>${esc(n)}</code></td><td><code>${esc(v)}</code></td><td>${esc(c)}</td></tr>`).join('')}</table>${w.paper.consts.some(([n]) => /^[A-Z_][A-Z0-9_]*$/.test(n)) ? `<button class="btn small" data-copydef>Скопировать как #define</button>` : ''}` : ''}</div>`]);
    if (w.viz) S.push(['viz', 'Наглядно', `<p>${VIZ_TXT[w.viz] || ''}</p><div data-viz></div>`]);
    S.push(['plan', 'План решения', `<ol class="wk-plan">${w.plan.map(p => `<li>${p}</li>`).join('')}</ol>`]);
    S.push(['build', 'Сборка программы по шагам', `<div class="wk-steps" data-steps>${w.stages.map((s, i) => `<button data-stage="${i}"><span>${i + 1}</span>${esc(s.t)}</button>`).join('')}</div><div class="wk-stage" data-stagebox></div>`]);
    S.push(['layout', 'Разметка вывода', `<p>Эталонное решение запущено${input.trim() ? ` с вводом <code>${esc(input.replace(/\n/g, ' ⏎ '))}</code>` : ''}. Каждый кусок вывода окрашен по спецификатору, который его напечатал; <i class="ws">·</i> — пробел, ↵ — перевод строки. Наведите на кусок или нажмите «Проиграть».</p><div class="wk-lay" data-layout></div>`]);
    if (w.trace) S.push(['trace', 'Ручной прогон', `<p class="muted">${esc(w.trace.title)}</p><table class="tbl wk-tr"><tr>${w.trace.head.map(h => `<th>${esc(h)}</th>`).join('')}</tr>${w.trace.rows.map(r => `<tr>${r.map(c => `<td>${esc(c)}</td>`).join('')}</tr>`).join('')}</table>`]);
    if (w.mistakes?.length) S.push(['mist', 'Типичные ошибки', `<p>Каждая ошибка — небольшая правка эталонного решения. «Сравнить» запускает обе программы и сверяет вывод посимвольно, как автопроверка.</p>${w.mistakes.map((m, i) => `<div class="wk-mis" data-mis="${i}"><div class="wk-mis-h"><b>${esc(m.t)}</b>${m.same ? '<span class="wk-same">вывод совпадает, но…</span>' : ''}<button class="btn small" data-cmp="${i}">Сравнить вывод</button></div><p>${m.d}</p>${patchHtml(t.solution, m)}<div class="wk-cmp" data-cmpbox="${i}" hidden></div></div>`).join('')}`]);
    if (w.quiz?.length) S.push(['quiz', 'Проверь себя', `<div class="quiz">${w.quiz.map((q, qi) => `<div class="q" data-q="${qi}"><div class="q-t">${qi + 1}. ${q.q}</div><div class="q-opts">${q.opts.map((o, oi) => `<button class="q-opt" data-opt="${oi}">${o}</button>`).join('')}</div><div class="q-ex" hidden></div></div>`).join('')}</div>`]);
    S.push(['mine', 'Моё решение', `<div data-mine></div>`]);
    const idx = WORKS.indexOf(w);
    const prev = WORKS[idx - 1], next = WORKS[idx + 1];
    this.main.innerHTML = `<div class="wk-wrap"><div class="wk-in">
      ${this.pickerHtml(w.id)}
      <div class="kicker">${esc(w.topic)}</div>
      <h1><span class="wk-badge big ${kindCls(w)}">${label(w)}</span>${esc(w.title)}</h1>
      <div class="wk-meta"><span>~${w.minutes} мин</span>${w.tags.map(x => `<span>${esc(x)}</span>`).join('')}</div>
      <div class="wk-acts"><a class="btn primary" href="#/practice/${t.id}">Решать с автопроверкой</a><button class="btn" data-open="solution">Решение — во вселенную</button><button class="btn ghost" data-open="stage">Текущий шаг — в редактор</button></div>
      ${S.map(([id, title, body], i) => sec(id, title, body, i + 1)).join('')}
      <nav class="wk-pn">${prev ? `<a href="#/works/${prev.id}">← ${label(prev)}: ${esc(prev.title)}</a>` : '<span></span>'}${next ? `<a href="#/works/${next.id}">${label(next)}: ${esc(next.title)} →</a>` : ''}</nav>
    </div>
    <aside class="toc wk-toc"><b>Разбор</b>${S.map(([id, title], i) => `<a data-wkto="${id}"><span>${i + 1}</span>${title}</a>`).join('')}</aside></div>`;
    this.showStage(0, false);
    this.renderLayout(input);
    this.renderMine();
    if (w.viz) mountViz(this.main.querySelector('[data-viz]'), w.viz, motion());
    this.spy();
  }

  /** Оглавление подсвечивает раздел, который сейчас на экране. */
  spy() {
    this.io?.disconnect();
    const links = new Map([...this.main.querySelectorAll('[data-wkto]')].map(a => [a.dataset.wkto, a]));
    this.io = new IntersectionObserver((ents) => {
      const m = this.main, atEnd = m.scrollTop + m.clientHeight >= m.scrollHeight - 4;
      for (const e of ents) if (e.isIntersecting) { links.forEach(a => a.classList.remove('on')); (atEnd ? [...links.values()].pop() : links.get(e.target.id.slice(3)))?.classList.add('on'); }
    }, { root: this.main, rootMargin: '-20% 0px -70% 0px' });
    this.main.querySelectorAll('.wk-sec').forEach(s => this.io.observe(s));
    // в самом низу страницы последний раздел не может подняться к верху экрана — подсвечиваем его сами
    this.main.onscroll = () => {
      const m = this.main;
      if (m.scrollTop + m.clientHeight < m.scrollHeight - 4) return;
      const last = [...links.values()].pop();
      if (last && !last.classList.contains('on')) { links.forEach(a => a.classList.remove('on')); last.classList.add('on'); }
    };
  }

  // ——— анимация 1: сборка кода по шагам — новые строки въезжают и подсвечиваются ———
  stageCode(i) { const st = this.w.stages[i]; return st.code ?? this.t.solution; }
  showStage(i, animate = true) {
    this.stage = i;
    const w = this.w, st = w.stages[i];
    const code = this.stageCode(i), prev = i ? this.stageCode(i - 1) : '';
    const added = diffLines(prev, code);
    this.main.querySelectorAll('[data-stage]').forEach((b, k) => { b.classList.toggle('on', k === i); b.classList.toggle('done', k < i); });
    const box = this.main.querySelector('[data-stagebox]');
    box.innerHTML = `<div class="wk-st-h"><b>Шаг ${i + 1} из ${w.stages.length}. ${esc(st.t)}</b><span class="muted">${i ? `+${added.size} ${added.size === 1 ? 'строка' : added.size < 5 ? 'строки' : 'строк'}` : 'начало'}${st.code === null ? ' · это полное решение' : ''}</span></div>
      <p>${st.d}</p>
      <div class="wk-code${animate && motion() ? ' anim' : ''}">${codeHtml(code, i ? added : new Set())}</div>
      <div class="wk-st-a"><button class="btn small" data-runstage>▶ Запустить этот шаг</button>${i ? '<button class="btn small ghost" data-stagego="-1">← предыдущий</button>' : ''}${i < w.stages.length - 1 ? '<button class="btn small primary" data-stagego="1">Следующий шаг →</button>' : ''}</div>
      <pre class="wk-out" data-stageout hidden></pre>`;
  }

  // ——— анимация 2: разметка вывода — какой спецификатор что напечатал ———
  renderLayout(input) {
    const box = this.main.querySelector('[data-layout]');
    const r = run(sandbox(this.t, this.t.solution), input + '\n', { outLog: true });
    const segs = [];
    let k = 0;
    for (const e of r.log || []) {
      const lineSrc = (this.t.solution.split('\n')[e.line - 1] || '').trim();
      if (e.pieces?.length) for (const p of e.pieces) {
        const text = p.out ?? String.fromCharCode(...(p.bytes || []));
        if (!text) continue;
        segs.push({ text, kind: p.kind, src: p.src, desc: p.desc || (p.kind === 'lit' ? 'текст из строки формата' : ''), line: e.line, lineSrc, k: p.kind === 'spec' ? k++ % 6 : -1 });
      } else segs.push({ text: e.text, kind: 'lit', src: e.fn, desc: e.fn, line: e.line, lineSrc, k: -1 });
    }
    this.segs = segs;
    const maxLines = 14;
    // раскладываем куски по строкам вывода
    const rows = [[]];
    segs.forEach((s, si) => {
      let buf = '';
      for (const ch of s.text) {
        buf += ch;
        if (ch === '\n') { rows[rows.length - 1].push({ si, t: buf }); rows.push([]); buf = ''; }
      }
      if (buf) rows[rows.length - 1].push({ si, t: buf });
    });
    if (!rows[rows.length - 1].length) rows.pop();
    const width = Math.max(10, ...rows.map(rw => rw.reduce((n, p) => n + p.t.replace(/\n$/, '').length, 0)));
    const ruler = Array.from({ length: Math.min(width, 80) }, (_, i) => `<i class="${(i + 1) % 5 === 0 ? 'm' : ''}">${(i + 1) % 10 === 0 ? (i + 1) / 10 % 10 : (i + 1) % 5 === 0 ? '·' : ''}</i>`).join('');
    const rowHtml = (rw, ri) => `<div class="wk-row" data-row="${ri}"><span class="rn">${ri + 1}</span>${rw.map(p => `<span class="sg ${segs[p.si].kind === 'spec' ? 'sp k' + segs[p.si].k : 'lt'}" data-sg="${p.si}">${[...p.t].map(ch => `<i${ch === ' ' || ch === '\n' ? ' class="w"' : ''}>${esc(vis(ch))}</i>`).join('')}</span>`).join('')}</div>`;
    const html = rows.map(rowHtml);
    box.innerHTML = `<div class="wk-lay-bar"><button class="btn small" data-play>▶ Проиграть</button><span class="wk-lay-info" data-layinfo>${r.error ? esc('ошибка: ' + r.error.message) : 'Наведите на кусок вывода — здесь появится, какой printf его напечатал.'}</span></div>
      <div class="wk-grid-out"><div class="wk-ruler"><span class="rn"></span>${ruler}</div>${html.slice(0, maxLines).join('')}${html.length > maxLines ? `<div class="wk-more" data-more>…ещё ${html.length - maxLines} строк — показать</div><div hidden data-morebox>${html.slice(maxLines).join('')}</div>` : ''}</div>
      <div class="wk-legend"><span><i class="sg sp k0">%d</i> спецификатор — значение аргумента</span><span><i class="sg lt">,</i> текст строки формата</span></div>`;
    const info = box.querySelector('[data-layinfo]');
    box.addEventListener('mouseover', (e) => {
      const el = e.target.closest('[data-sg]');
      if (!el || this.playing) return;
      this.hiSeg(+el.dataset.sg, info);
    });
  }
  hiSeg(si, info) {
    const s = this.segs[si];
    this.main.querySelectorAll('.sg.hi').forEach(x => x.classList.remove('hi'));
    this.main.querySelectorAll(`[data-sg="${si}"]`).forEach(x => x.classList.add('hi'));
    if (!s) return;
    const txt = s.text.replace(/ /g, '·').replace(/\n/g, '↵');
    info.innerHTML = `строка ${s.line}: <code>${esc(s.lineSrc)}</code><br>${s.kind === 'spec' ? `спецификатор <b class="k${s.k}">${esc(s.src)}</b> — ${esc(s.desc)}` : 'текст из строки формата'} → «${esc(txt)}» (${(() => { const n = s.text.replace(/\n/g, '').length, nl = s.text.includes('\n'); return [n ? `${n} симв.` : '', nl ? 'перевод строки' : ''].filter(Boolean).join(' + '); })()})`;
  }
  playLayout() {
    const box = this.main.querySelector('[data-layout]');
    const info = box.querySelector('[data-layinfo]');
    const more = box.querySelector('[data-morebox]');
    const all = [...box.querySelectorAll('.wk-row')].filter(r => !more || !more.contains(r) || !more.hidden);
    const sgEls = all.flatMap(r => [...r.querySelectorAll('[data-sg]')]);
    if (!sgEls.length) return;
    this.playing = true;
    sgEls.forEach(x => x.classList.add('hide'));
    let i = 0;
    const step = () => {
      if (!this.playing || !box.isConnected) return;
      if (i >= sgEls.length) { this.playing = false; sgEls.forEach(x => x.classList.remove('hide')); return; }
      const el = sgEls[i++];
      el.classList.remove('hide');
      el.classList.add('pop');
      this.hiSeg(+el.dataset.sg, info);
      setTimeout(() => el.classList.remove('pop'), 400);
      setTimeout(step, motion() ? Math.max(60, 380 - i * 4) : 0);
    };
    step();
  }

  // ——— анимация 3: посимвольная сверка — курсор идёт по символам до первого расхождения ———
  compareView(box, expected, got, { gotLabel = 'ваш вывод', error = null } = {}) {
    const E = expected.split('\n'), G = got.split('\n');
    let line = -1, col = -1;
    for (let i = 0; i < Math.max(E.length, G.length) && line < 0; i++) {
      const a = E[i] ?? null, b = G[i] ?? null;
      if (a === b) continue;
      line = i;
      if (a == null || b == null) col = 0;
      else { col = 0; while (col < a.length && a[col] === b[col]) col++; }
    }
    const same = line < 0;
    const rows = Math.max(E.length, G.length);
    const start = same ? 0 : Math.max(0, line - 3), end = Math.min(rows, start + 8);
    const lineHtml = (arr, i, cls) => {
      const s = arr[i];
      if (s == null) return `<div class="cr ${cls}"><span class="rn">${i + 1}</span><span class="miss">(строки нет)</span></div>`;
      const chars = [...s, '\n'];
      return `<div class="cr ${cls}" data-cr="${i}"><span class="rn">${i + 1}</span>${chars.map((ch, j) => `<i data-c="${j}"${ch === ' ' || ch === '\n' ? ' class="w"' : ''}>${esc(vis(ch))}</i>`).join('')}</div>`;
    };
    let body = '';
    for (let i = start; i < end; i++) body += `<div class="cpair">${lineHtml(E, i, 'exp')}${lineHtml(G, i, 'got')}</div>`;
    const descCh = (ch) => (ch == null ? 'конец строки' : ch === ' ' ? 'пробел' : ch === '' ? 'конец строки' : `«${ch}»`);
    const verdict = error ? `<b class="bad">Программа завершилась с ошибкой:</b> ${esc(error.message)}${error.line ? ` (строка ${error.line})` : ''}`
      : same ? '<b class="good">Вывод совпадает с эталоном символ в символ.</b>'
        : `<b class="bad">Первое расхождение: строка ${line + 1}, позиция ${col + 1}.</b> Ожидалось ${descCh(E[line]?.[col] ?? (E[line] == null ? null : ''))}, получено ${descCh(G[line]?.[col] ?? (G[line] == null ? null : ''))}.`;
    // подсказки по частым причинам посимвольного расхождения
    const tips = [];
    if (!same && !error) {
      const gl = G[line] ?? '', el = E[line] ?? '';
      if (/-0\.0+\b/.test(gl) && !/-0\.0+\b/.test(el)) tips.push('Похоже на <b>минус ноль</b>: программа печатает «-0.000…», а эталон — «0.000…». Перед выводом замените −0 на 0: <code>if (x == 0) x = 0;</code>');
      else if (gl.trimEnd() === el.trimEnd() && gl !== el) tips.push('Лишние или недостающие <b>пробелы в конце строки</b>.');
      else if (/[А-Яа-яЁё]/.test(gl) && !/[А-Яа-яЁё]/.test(el)) tips.push('В выводе есть <b>лишний текст</b> (приглашение к вводу?). При посимвольной проверке печатайте только то, что требует шаблон.');
      else if (E[line] != null && G[line] == null) tips.push('Программа вывела <b>меньше строк</b>, чем нужно — не хватает вывода или перевода строки <code>\\n</code>.');
      else if (E[line] == null && G[line] != null) tips.push('Программа вывела <b>лишние строки</b> — например, лишний <code>\\n</code> или отладочный printf.');
    }
    box.hidden = false;
    box.innerHTML = `<div class="cmp-leg"><span class="exp">эталон</span><span class="got">${esc(gotLabel)}</span></div><div class="cmp-body">${body}</div><div class="cmp-v" hidden>${verdict}${tips.map(t => `<div class="cmp-tip">${t}</div>`).join('')}</div>`;
    const v = box.querySelector('.cmp-v');
    const cells = [];
    const last = same ? end - 1 : line;
    for (let i = start; i <= last; i++) {
      const ex = box.querySelector(`.cr.exp[data-cr="${i}"]`), gt = box.querySelector(`.cr.got[data-cr="${i}"]`);
      const ea = ex ? [...ex.querySelectorAll('i')] : [], ga = gt ? [...gt.querySelectorAll('i')] : [];
      const n = Math.max(ea.length, ga.length);
      for (let j = 0; j < n; j++) {
        const bad = i === line && j === col;
        cells.push([ea[j], ga[j], bad]);
        if (bad) break;
      }
    }
    if (!motion()) { cells.forEach(([a, b, bad]) => { a?.classList.add(bad ? 'x' : 'ok'); b?.classList.add(bad ? 'x' : 'ok'); }); v.hidden = false; return; }
    let k = 0;
    const per = Math.max(4, Math.min(30, 1400 / Math.max(1, cells.length)));
    const tick = () => {
      if (!box.isConnected) return;
      for (let s = 0; s < Math.ceil(10 / per) && k < cells.length; s++, k++) {
        const [a, b, bad] = cells[k];
        a?.classList.add(bad ? 'x' : 'ok', 'cur'); b?.classList.add(bad ? 'x' : 'ok', 'cur');
        setTimeout(() => { a?.classList.remove('cur'); b?.classList.remove('cur'); }, 160);
      }
      if (k < cells.length) setTimeout(tick, per);
      else v.hidden = false;
    };
    tick();
  }

  compareMistake(i) {
    const w = this.w, t = this.t, m = w.mistakes[i];
    const box = this.main.querySelector(`[data-cmpbox="${i}"]`);
    const inp = (m.input ?? w.input ?? t.tests[0]) + '\n';
    const good = run(sandbox(t, t.solution), inp).output;
    const bad = run(sandbox(t, applyMistake(t.solution, m)), inp, { stepLimit: 2_000_000 });
    this.compareView(box, good, bad.output, { gotLabel: 'с ошибкой', error: bad.error });
    if (m.input) box.insertAdjacentHTML('afterbegin', `<p class="muted">Ввод для сравнения: <code>${esc(m.input.replace(/\n/g, ' ⏎ '))}</code></p>`);
  }

  renderMine() {
    const box = this.main.querySelector('[data-mine]');
    if (this.t.offline) {
      const code = store.get('practice.code.' + this.t.id, '') || '';
      const rules = code.trim() ? checkRules(this.w, this.t, code) : [];
      box.innerHTML = `<p>Эта работа считается на компьютере (${esc(this.t.offline.steps)}). Запустите свою программу у себя и вставьте её вывод — сверка будет посимвольной${this.t.offline.rows ? ', по строкам из шаблона задания' : ''}.</p>${rules.length ? `<ul class="wk-rules mine">${rules.map(r => `<li class="${r.ok ? 'ok' : 'no'}"><span class="wk-ri">${r.ok ? '✓' : '✗'}</span>${esc(r.msg)}</li>`).join('')}</ul>` : ''}<textarea class="wk-paste" data-mypaste spellcheck="false" placeholder="Вставьте сюда всё, что напечатала программа"></textarea><div class="wk-st-a"><button class="btn primary" data-mypastecheck>Сверить вывод</button><a class="btn ghost" href="#/practice/${this.t.id}">Открыть в «Задачах»</a></div><div class="wk-tests" data-mytests></div><div class="wk-cmp" data-mycmp hidden></div>`;
      return;
    }
    const code = store.get('practice.code.' + this.t.id, null);
    if (!code || !code.trim()) {
      box.innerHTML = `<p>Своего решения этой работы пока нет. Напишите его в разделе «Задачи» — код сохраняется автоматически, — и вернитесь сюда: программа будет прогнана на всех ${this.t.tests.length} тестах и сверена с эталоном посимвольно.</p><a class="btn primary" href="#/practice/${this.t.id}">Написать решение</a>`;
      return;
    }
    const rules = checkRules(this.w, this.t, code);
    box.innerHTML = `<p>Найдено ваше решение из раздела «Задачи» (${code.split('\n').length} строк). Проверка прогонит его на всех тестах.</p>${rules.length ? `<ul class="wk-rules mine">${rules.map(r => `<li class="${r.ok ? 'ok' : 'no'}"><span class="wk-ri">${r.ok ? '✓' : '✗'}</span>${esc(r.msg)}</li>`).join('')}</ul>` : ''}<div class="wk-st-a"><button class="btn primary" data-mycheck>Проверить моё решение</button><a class="btn ghost" href="#/practice/${this.t.id}">Открыть в «Задачах»</a></div><div class="wk-tests" data-mytests></div><div class="wk-cmp" data-mycmp hidden></div>`;
  }
  /** Работы «на компьютере»: сверка вставленного вывода. */
  checkPasted() {
    const t = this.t, got = this.main.querySelector('[data-mypaste]').value.replace(/\r/g, '');
    const out = this.main.querySelector('[data-mytests]'), box = this.main.querySelector('[data-mycmp]');
    if (!got.trim()) { out.innerHTML = '<p class="bad">Сначала вставьте вывод программы.</p>'; return; }
    const r = checkOffline(t, got);
    // для сверки по строкам шаблона неизвестные строки берём из вывода студента
    let exp = r.exp || offlineExpected(t);
    if (t.offline.rows) { const gl = got.split('\n'); exp = exp.split('\n').map((l, i) => (l === '…' ? (gl[i] ?? '') : l)).join('\n'); }
    if (r.alt) exp = got;
    out.innerHTML = (r.ok ? `<div class="wk-stamp${motion() ? ' anim' : ''}"><b>Готово к сдаче</b><span>${label(this.w)} · вывод совпадает${r.alt ? ' (альтернативный ответ)' : ''}</span></div>` : '') + `<p>${r.ok ? '<b class="good">Вывод совпадает.</b>' : `<b class="bad">Вывод не совпадает${r.bad ? ` в строках ${r.bad.join(', ')}` : ''}.</b>`}${r.alt ? ` <span class="muted">${esc(r.alt)}</span>` : ''}</p>`;
    this.compareView(box, exp, got, { gotLabel: 'ваш вывод' });
  }
  checkMine() {
    const t = this.t, code = store.get('practice.code.' + t.id, '');
    const out = this.main.querySelector('[data-mytests]');
    const c = compile(code);
    if (!c.ok) {
      const d = c.diagnostics.find(x => x.severity === 'error');
      out.innerHTML = `<p class="bad">Программа не компилируется: строка ${d.line}: ${esc(d.message)}</p>`;
      return;
    }
    const res = t.tests.map((inp) => {
      const exp = run(t.solution, inp + '\n').output;
      const r = run(code, inp + '\n', { stepLimit: 3_000_000 });
      const alt = !r.error && t.alts && t.tests.indexOf(inp) === 0 && t.alts.some(([x]) => compareOutput(r.output, x, t.check || 'tail'));
      return { inp, exp, got: r.output, error: r.error, ok: !r.error && (compareOutput(r.output, exp, t.check || 'tail') || alt) };
    });
    const nOk = res.filter(r => r.ok).length;
    const ready = nOk === res.length && checkRules(this.w, t, code).every(r => r.ok);
    out.innerHTML = (ready ? `<div class="wk-stamp${motion() ? ' anim' : ''}"><b>Готово к сдаче</b><span>${label(this.w)} · ${res.length} из ${res.length} тестов · требования выполнены</span></div>` : '') + `<div class="wk-tchips">${res.map((r, i) => `<button class="wk-tc ${r.ok ? 'ok' : 'no'}" data-mytest="${i}">тест ${i + 1} ${r.ok ? '✓' : '✗'}</button>`).join('')}</div><p>${nOk === res.length && checkRules(this.w, t, code).every(r => r.ok) ? '<b class="good">Все тесты пройдены и требования выполнены — работу можно сдавать.</b>' : nOk === res.length ? '<b class="bad">Все тесты пройдены, но не выполнены требования задания (список выше) — на сдаче это заметят.</b>' : `<b class="bad">Пройдено ${nOk} из ${res.length}.</b> Нажмите на тест, чтобы увидеть посимвольную сверку.`}</p>`;
    this.myRes = res;
    const firstBad = res.findIndex(r => !r.ok);
    this.showMyTest(firstBad >= 0 ? firstBad : 0);
  }
  showMyTest(i) {
    const r = this.myRes?.[i];
    if (!r) return;
    this.main.querySelectorAll('[data-mytest]').forEach((b, k) => b.classList.toggle('on', k === i));
    const box = this.main.querySelector('[data-mycmp]');
    this.compareView(box, r.exp, r.got, { error: r.error });
    if (r.inp.trim()) box.insertAdjacentHTML('afterbegin', `<p class="muted">Ввод теста ${i + 1}: <code>${esc(r.inp.replace(/\n/g, ' ⏎ ').slice(0, 200))}</code></p>`);
  }

  // ——— тест по семестру ———
  renderTest() {
    const bank = testBank();
    const qs = [];
    for (let t = 1; t <= 10; t++) qs.push(...shuffle(bank.filter(q => q.topic === t)).slice(0, 2));
    // варианты ответа тоже перемешиваем
    this.test = { qs: shuffle(qs).map(q => { const order = shuffle(q.opts.map((_, i) => i)); return { ...q, opts: order.map(i => q.opts[i]), a: order.indexOf(q.a) }; }), i: 0, ans: [] };
    this.showTestQ();
  }
  testStrip() {
    const T = this.test;
    return `<div class="wk-strip">${T.qs.map((_, i) => `<i class="${i < T.ans.length ? (T.ans[i] ? 'ok' : 'no') : i === T.i ? 'cur' : ''}"></i>`).join('')}<b style="--p:${12 / 20}"></b></div>`;
  }
  showTestQ() {
    const T = this.test, q = T.qs[T.i];
    this.main.innerHTML = `<div class="wk-in wk-test">
      <div class="kicker">Тест по семестру · вопрос ${T.i + 1} из ${T.qs.length} · тема ${q.topic}</div>
      ${this.testStrip()}
      <h2 class="wk-tq">${q.q}</h2>
      <div class="q-opts">${q.opts.map((o, i) => `<button class="q-opt" data-tans="${i}">${o}</button>`).join('')}</div>
      <div class="q-ex" data-tex hidden></div>
      <div class="wk-st-a"><button class="btn primary" data-tnext hidden>${T.i + 1 < T.qs.length ? 'Следующий вопрос →' : 'Результат'}</button></div>
    </div>`;
  }
  answerTest(i) {
    const T = this.test, q = T.qs[T.i];
    if (T.ans.length > T.i) return;
    const ok = i === q.a;
    T.ans.push(ok);
    this.main.querySelectorAll('[data-tans]').forEach((b, k) => { b.disabled = true; if (k === q.a) b.classList.add('right'); if (k === i && !ok) b.classList.add('wrong'); });
    const ex = this.main.querySelector('[data-tex]');
    ex.hidden = false; ex.innerHTML = (ok ? 'Верно. ' : 'Не совсем. ') + q.ex;
    this.main.querySelector('[data-tnext]').hidden = false;
    this.main.querySelector('.wk-strip').outerHTML = this.testStrip();
  }
  finishTest() {
    const T = this.test, score = T.ans.filter(Boolean).length;
    const best = store.get('works.test.best', null);
    if (best == null || score > best) store.set('works.test.best', score);
    const wrong = T.qs.map((q, i) => ({ q, ok: T.ans[i] })).filter(x => !x.ok);
    const link = (f) => (f.kind === 'learn' ? `#/learn/${f.id}` : `#/works/${f.id}`);
    this.main.innerHTML = `<div class="wk-in wk-test">
      <div class="kicker">Тест по семестру · результат</div>
      <h1><span data-score>0</span> из ${T.qs.length}</h1>
      <div class="wk-strip big">${T.qs.map(() => '<i></i>').join('')}<b style="--p:${12 / 20}"><span>12 — зачёт теста</span></b></div>
      <p class="wk-verdict" data-verdict hidden>${score >= 12 ? `<b class="good">Тест засчитан.</b> На зачёте и экзамене ${score} баллов добавились бы к баллам за задачу.` : `<b class="bad">Меньше 12 баллов</b> — на зачёте и экзамене баллы за тест не засчитываются. Повторите темы ниже и пройдите тест ещё раз.`}</p>
      ${wrong.length ? `<h2>Что повторить</h2><ul class="wk-wrong">${wrong.map(({ q }) => `<li><b>Тема ${q.topic}.</b> ${q.q}<br><span class="muted">Ответ: ${q.opts[q.a]}.</span> <a href="${link(q.from)}">${esc(q.from.title)} →</a></li>`).join('')}</ul>` : '<p class="good">Ни одной ошибки!</p>'}
      <div class="wk-st-a"><button class="btn primary" data-tagain>Пройти заново (другие вопросы)</button><a class="btn ghost" href="#/works">К разборам</a></div>
    </div>`;
    // анимация: сегменты загораются по очереди, счёт растёт, на пороге 12 — вспышка
    const segs = [...this.main.querySelectorAll('.wk-strip.big i')], num = this.main.querySelector('[data-score]'), mark = this.main.querySelector('.wk-strip.big b');
    let k = 0, sc = 0;
    const step = () => {
      if (!this.main.contains(num)) return;
      if (k >= segs.length) { this.main.querySelector('[data-verdict]').hidden = false; this.renderList('test'); return; }
      const ok = k < score;   // сначала все верные ответы, потом неверные — отметка 12 стоит на своём месте
      segs[k].classList.add(ok ? 'ok' : 'no', 'pop');
      if (ok) { sc++; num.textContent = sc; if (sc === 12) mark.classList.add('hit'); }
      k++;
      setTimeout(step, motion() ? 90 : 0);
    };
    step();
  }

  onClick(e) {
    const g = (sel) => e.target.closest(sel);
    let b;
    if ((b = g('[data-tans]'))) { this.answerTest(+b.dataset.tans); return; }
    if (g('[data-tnext]')) { if (++this.test.i < this.test.qs.length) this.showTestQ(); else this.finishTest(); this.main.scrollTop = 0; return; }
    if (g('[data-tagain]')) { this.renderTest(); return; }
    if ((b = g('[data-stage]'))) { this.showStage(+b.dataset.stage); return; }
    if ((b = g('[data-stagego]'))) { this.showStage(Math.max(0, Math.min(this.w.stages.length - 1, this.stage + +b.dataset.stagego))); this.main.querySelector('#wk-build').scrollIntoView({ behavior: motion() ? 'smooth' : 'auto', block: 'start' }); return; }
    if (g('[data-runstage]')) {
      const pre = this.main.querySelector('[data-stageout]');
      const r = run(sandbox(this.t, this.stageCode(this.stage)), (this.w.input ?? this.t.tests[0]) + '\n');
      pre.hidden = false;
      pre.innerHTML = r.compileError ? `<span class="bad">ошибка компиляции: строка ${r.compileError.line}: ${esc(r.compileError.message)}</span>` : visText(r.output || '(программа ничего не вывела)') + (r.error ? `\n<span class="bad">${esc(r.error.message)}</span>` : '');
      return;
    }
    if ((b = g('[data-copydef]'))) {
      const txt = this.w.paper.consts.filter(([n]) => /^[A-Z_][A-Z0-9_]*$/.test(n)).map(([n, v, c]) => `#define ${n} ${v}${c ? '   /* ' + c + ' */' : ''}`).join('\n');
      navigator.clipboard?.writeText(txt).then(() => { b.textContent = 'Скопировано'; setTimeout(() => (b.textContent = 'Скопировать как #define'), 1500); }).catch(() => {});
      return;
    }
    if (g('[data-play]')) { if (this.playing) this.playing = false; else this.playLayout(); return; }
    if ((b = g('[data-more]'))) { b.nextElementSibling.hidden = false; b.remove(); return; }
    if ((b = g('[data-cmp]'))) { this.compareMistake(+b.dataset.cmp); return; }
    if (g('[data-mycheck]')) { this.checkMine(); return; }
    if (g('[data-mypastecheck]')) { this.checkPasted(); return; }
    if ((b = g('[data-mytest]'))) { this.showMyTest(+b.dataset.mytest); return; }
    if ((b = g('[data-wkto]'))) { this.main.querySelector('#wk-' + b.dataset.wkto)?.scrollIntoView({ behavior: motion() ? 'smooth' : 'auto', block: 'start' }); return; }
    if ((b = g('[data-open]'))) {
      const code = sandbox(this.t, b.dataset.open === 'stage' ? this.stageCode(this.stage) : this.t.solution);
      this.opts.openInLab?.(code, this.w.input ?? this.t.tests[0], `${label(this.w)}.c`);
      return;
    }
    const opt = g('[data-opt]');
    if (opt) {
      const qEl = opt.closest('[data-q]');
      const q = this.w.quiz[+qEl.dataset.q];
      const oi = +opt.dataset.opt;
      qEl.querySelectorAll('.q-opt').forEach((x, i) => { x.disabled = true; if (i === q.a) x.classList.add('right'); });
      if (oi !== q.a) opt.classList.add('wrong');
      const ex = qEl.querySelector('.q-ex');
      ex.hidden = false;
      ex.innerHTML = (oi === q.a ? 'Верно. ' : 'Не совсем. ') + q.ex;
    }
  }
}
