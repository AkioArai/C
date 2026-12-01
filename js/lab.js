// Лаборатория: связывает редактор, компилятор, интерпретатор, вселенную и консоль.
import { compile, Interpreter, RuntimeError, HEADERS, runToEnd } from './compiler/index.js';
import { fixFor, applyFix, fixAll } from './compiler/quickfix.js';
import { Editor } from './ui/editor.js';
import { ConsolePanel } from './ui/console.js';
import { Scene } from './universe/scene.js';
import { Renderer } from './universe/renderer.js';
import { explain, esc, typeInfo, plural } from './universe/explain.js';
import { renderStep, renderMessage } from './ui/stepview.js';
import { G } from './universe/scene.js';
import { EXAMPLES } from './content/examples.js';
import { store, confirmClick } from './store.js';
import { settings } from './ui/settings.js';
import { Workspace } from './ui/files.js';
import { award } from './ui/xp.js';
import { formatC } from './ui/format.js';
import { snapshot, HistoryDialog } from './ui/history.js';
import { runCommand, commandNames } from './ui/commands.js';

/** Пять режимов фокуса: что видно на экране. Alt+1…5. */
export const FOCUS = {
  all: { name: 'Всё', hint: 'код, память, объяснение и терминал', show: null },
  code: { name: 'Код', hint: 'только редактор и терминал — ничего не отвлекает', show: { editor: true, uni: false, panel: true, op: false } },
  universe: { name: 'Вселенная', hint: 'большое поле памяти, код сбоку', show: { editor: true, uni: true, panel: true, op: false } },
  explain: { name: 'Разбор', hint: 'код и подробное объяснение каждой строки', show: { editor: true, uni: true, panel: true, op: true } },
  term: { name: 'Терминал', hint: 'код и большой терминал с логами', show: { editor: true, uni: false, panel: true, op: false } },
};
const PLAY = '<svg class="ic" viewBox="0 0 24 24" aria-hidden="true"><path d="M7 5l12 7-12 7z"/></svg>';
const SPEEDS = [2200, 1500, 1050, 750, 520, 340, 200, 110, 50, 16];

const b64 = (u8) => { let s = ''; for (const b of u8) s += String.fromCharCode(b); return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, ''); };
const unb64 = (t) => Uint8Array.from(atob(t.replace(/-/g, '+').replace(/_/g, '/')), c => c.charCodeAt(0));

export class Lab {
  constructor(root, opts = {}) {
    this.opts = opts;
    this.root = root;
    this.state = 'idle';
    this.speed = settings.get('run.speed');
    this.el = (sel) => root.querySelector(sel);

    this.editor = new Editor(this.el('[data-editor]'), {
      onChange: () => this.onCodeChange(),
      toast: (t) => this.ws?.toast(t),
      onCursor: (ln) => { if (ln !== this.cursorLine) { this.cursorLine = ln; if (this.lastCompile?.diagnostics.length && !this.busy()) this.renderFixBar(this.lastCompile); } },
      onRun: () => this.run('anim'),
      onBreakpoints: (bp) => { this.breakpoints = bp; },
    });
    this.breakpoints = this.editor.breakpoints;
    this.inlineVals = new Map();
    this.stdinEl = this.el('[data-stdin]');
    this.console = new ConsolePanel(this.el('[data-console]'), {
      onInput: (v) => this.submitInput(v),
      onCommand: (v) => runCommand(this, v),
      commandNames: (v) => commandNames(v),
      onEOF: () => this.submitEOF(),
      onJump: (line, col) => this.editor.flash(line, col),
      onStep: (n) => { if (this.state === 'running') this.pause(); this.gotoStep(n); },
      toast: (t) => this.ws.toast(t),
      onFix: (d) => { if (d) { this.cursorLine = d.line; this.fixCurrent(); } },
      onEntity: (id) => this.focusEntity(id),
      onSettings: (cat) => this.opts.openSettings?.(cat),
      onHide: () => this.togglePane('panel', false),
      onSize: (mode) => {
        const lab = this.el('.lab');
        if (mode === 'max') { lab.style.setProperty('--con-h', '72%'); lab.style.setProperty('--con-h-p', '50%'); lab.style.setProperty('--uni-p', '28%'); }
        else { lab.style.setProperty('--con-h', store.get('lab.conH', '36%')); lab.style.removeProperty('--con-h-p'); lab.style.removeProperty('--uni-p'); }
        setTimeout(() => this.renderer.resize(), 30);
      },
    });
    this.scene = new Scene();
    this.renderer = new Renderer(this.el('[data-canvas]'), this.scene, {
      onSelect: (e) => this.inspect(e),
      onFrame: (r) => this.onFrame(r),
    });
    this.op = this.el('[data-op]');
    this.op.addEventListener('click', (e) => {
      const ln = e.target.closest('[data-line]');
      if (ln) { this.editor.flash(+ln.dataset.line); return; }
      if (e.target.closest('[data-opclose]')) { this.togglePane('op', false); return; }
      if (e.target.closest('.op-head')) { this.op.classList.toggle('mini'); settings.set('run.opAuto', !this.op.classList.contains('mini')); this.syncInsets(); }
    });
    if (!settings.get('run.opAuto')) this.op.classList.add('mini');
    new ResizeObserver(() => this.syncInsets()).observe(this.op);
    this.inspector = this.el('[data-inspector]');
    this.coords = this.el('[data-coords]');
    this.splash = this.el('[data-splash]');

    this.bindToolbar();
    this.bindUniverseControls();
    this.bindSplitters();

    // файлы и вкладки
    this.ws = new Workspace({
      root: this.root, side: this.el('[data-side]'), tabs: this.el('[data-tabs]'), examples: EXAMPLES,
      getCode: () => this.editor.value,
      setCode: (c) => { this._loading = true; this.editor.value = c; this._loading = false; },
      getStdin: () => this.stdinEl.value,
      setStdin: (v) => { this.stdinEl.value = v; this.el('.stdin-box').open = !!v; },
      showSide: () => this.toggleSide(true),
      hideSide: () => this.toggleSide(false),
      onSwitch: (f) => this.onFileSwitch(f),
    });
    this.editor.value = this.ws.current.code;
    this.stdinEl.value = this.ws.current.stdin || '';
    this.ws.render();
    this.stdinEl.addEventListener('input', () => this.ws.edited());
    this.el('[data-tsets]')?.addEventListener('click', (e) => this.onTestSets(e));
    this.el('[data-console]').addEventListener('click', (e) => {
      const cr = e.target.closest('[data-cmdrun]');
      if (cr) { this.console.cmdEl.value = cr.dataset.cmdrun; this.console.cmdForm.requestSubmit(); return; }
      if (e.target.closest('[data-fixall]')) { if (this.fixEverything()) setTimeout(() => this.run('anim'), 80); return; }
      if (e.target.closest('[data-keepinput]')) { this.stdinEl.value = this.lastInput || ''; this.el('.stdin-box').open = true; this.ws.edited(); this.ws.toast('Ввод запомнен: следующие запуски пройдут без вопросов'); e.target.closest('[data-keepinput]').outerHTML = '<span class="ts-ok">✓ ввод запомнен</span>'; return; }
      const b = e.target.closest('[data-tsexp]');
      if (!b || !this.lastRun) return;
      const i = +b.dataset.tsexp, l = this.testSets();
      if (!l[i]) return;
      l[i].out = this.lastRun[i];
      this.saveTestSets(l);
      b.outerHTML = '<span class="ts-ok">✓ запомнено</span>';
    });
    this.renderTestSets();
    document.addEventListener('keydown', (e) => {
      if (this.root.hidden || !(e.ctrlKey || e.metaKey)) return;
      const k = e.key.toLowerCase();
      if (k === 'b' && !e.shiftKey) { e.preventDefault(); this.toggleSide(); }
      else if (k === 'j' && !e.shiftKey) { e.preventDefault(); this.togglePane('panel'); }
      else if (k === 'm' && e.shiftKey) { e.preventDefault(); this.togglePane('uni'); }
    });
    this.el('[data-ed="files"]')?.addEventListener('click', () => this.toggleSide());
    this.el('.ed-acts')?.addEventListener('click', (e) => {
      const b = e.target.closest('[data-ed]');
      if (!b) return;
      if (b.dataset.ed === 'format') this.formatCode();
      if (b.dataset.ed === 'share') this.share();
      if (b.dataset.ed === 'history') this.showHistory();
    });
    this.fixbar = this.el('[data-fixbar]');
    this.fixbar?.addEventListener('click', (e) => {
      if (e.target.closest('[data-fxfix]')) this.fixCurrent();
      else if (e.target.closest('[data-fxall]')) this.fixEverything();
      else if (e.target.closest('[data-fxnext]')) this.nextProblem();
      else if (e.target.closest('[data-fxjump]')) { const d = this.barDiag; if (d) this.editor.flash(d.line, d.col); }
      else if (e.target.closest('[data-fxtab]')) { this.togglePane('panel', true); this.console.show('prob'); }
    });
    this.fixbar?.addEventListener('change', (e) => {
      if (e.target.matches('[data-fxauto]')) { settings.set('run.auto', e.target.checked); if (e.target.checked) this.autoRun(this.lastCompile, true); else this.setAutoOut(''); }
    });
    document.addEventListener('keydown', (e) => {
      if (this.root.hidden) return;
      if (e.shiftKey && e.altKey && e.code === 'KeyF') { e.preventDefault(); this.formatCode(); }
      else if (e.altKey && !e.ctrlKey && !e.metaKey && /^Digit[1-5]$/.test(e.code)) { e.preventDefault(); this.setFocus(Object.keys(FOCUS)[+e.code.slice(5) - 1]); }
      else if (e.altKey && !e.ctrlKey && e.key === 'Enter') { e.preventDefault(); if (e.shiftKey) this.fixEverything(); else this.fixCurrent(); }
      else if (e.key === 'F4' && !e.ctrlKey && !e.altKey) { e.preventDefault(); this.nextProblem(e.shiftKey ? -1 : 1); }
      // Ctrl+F / Ctrl+H — поиск по коду, даже если фокус не в редакторе
      else if ((e.ctrlKey || e.metaKey) && !e.shiftKey && !e.altKey && /^[fh]$/i.test(e.key) && !/input|textarea/i.test(document.activeElement?.tagName || '')) { e.preventDefault(); this.editor.find.open(/h/i.test(e.key)); }
    });
    this.applyLayout();
    this.el('.p-side').addEventListener('click', () => this.renderFileStatus());
    settings.on((k) => this.onSetting(k));
    this.setState('idle');
    this.onCodeChange(true, true);
    this.renderFileStatus();
    this.console.line('<span class="muted">Вселенная Си · встроенный компилятор-интерпретатор C (стандарт C99/C11, модель gcc x86-64).</span>');
    this.console.line('<span class="muted">Нажмите <b>Запуск</b> (или Ctrl+Enter), чтобы скомпилировать и выполнить программу.</span>');
  }

  /** Выровнять отступы (с возможностью отменить через Ctrl+Z). */
  formatCode() {
    const src = this.editor.value;
    const out = formatC(src, ' '.repeat(settings.get('editor.tabSize') || 4));
    if (out === src) { this.ws.toast('Код уже аккуратно выровнен'); return; }
    const ta = this.editor.ta;
    const line = src.slice(0, ta.selectionStart).split('\n').length;
    ta.focus();
    ta.select();
    this.editor.insert(out);
    const lines = out.split('\n');
    const pos = lines.slice(0, line - 1).reduce((s, l) => s + l.length + 1, 0) + (lines[line - 1] || '').match(/^\s*/)[0].length;
    ta.setSelectionRange(pos, pos);
    this.ws.toast('Отступы выровнены · Ctrl+Z — вернуть как было');
  }
  /** Окно истории версий текущего файла. */
  showHistory() {
    const f = this.ws.current;
    if (!f || f.preview) { this.ws.toast('У примеров нет истории — начните его менять, и он станет вашим файлом'); return; }
    this.ws.capture();
    (this.hist ||= new HistoryDialog()).open(f, this.editor.value, (code) => {
      const ta = this.editor.ta;
      ta.focus(); ta.select();
      this.editor.insert(code);
      ta.setSelectionRange(0, 0);
      this.ws.toast('Версия восстановлена · Ctrl+Z — отменить');
    });
  }
  /** Ссылка, по которой откроется этот код (код сжимается прямо в адрес). */
  async share() {
    const f = this.ws.current;
    const data = JSON.stringify({ n: f?.name || 'main.c', c: this.editor.value, s: this.stdinEl.value || '' });
    let enc;
    try {
      const stream = new Blob([data]).stream().pipeThrough(new CompressionStream('deflate-raw'));
      const buf = new Uint8Array(await new Response(stream).arrayBuffer());
      enc = 'z' + b64(buf);
    } catch { enc = 'u' + b64(new TextEncoder().encode(data)); }
    const url = `${location.origin}${location.pathname}#/lab/s/${enc}`;
    try { await navigator.clipboard.writeText(url); this.ws.toast('Ссылка на код скопирована — отправьте её кому угодно'); }
    catch { prompt('Скопируйте ссылку:', url); }
    award('share');
  }
  async openShared(enc) {
    try {
      const bytes = unb64(enc.slice(1));
      let text;
      if (enc[0] === 'z') {
        const stream = new Blob([bytes]).stream().pipeThrough(new DecompressionStream('deflate-raw'));
        text = await new Response(stream).text();
      } else text = new TextDecoder().decode(bytes);
      const d = JSON.parse(text);
      this.ws.openText((d.n || 'shared').replace(/\.c$/, ''), d.c || '', d.s || '');
      this.console.line('<span class="muted">Открыт код по ссылке. Чтобы сохранить его у себя, просто начните редактировать или нажмите Ctrl+S.</span>');
    } catch {
      this.ws.toast('Не удалось открыть ссылку: она повреждена или обрезана');
    }
  }

  // ——— загрузка кода извне (теория/практика) ———
  load(code, stdin = '', title = '') {
    this.ws.openText(title || 'program', code, stdin);
    this.console.line(`<span class="muted">Открыта программа${title ? ' «' + esc(title) + '»' : ''}. Нажмите «Запуск» (F5).</span>`);
  }

  // ——— наборы входных данных: сохранить несколько вариантов ввода и прогнать все разом ———
  testSets() { return (store.get('fs.tests', {})[this.ws.current?.id] || []).map(t => (typeof t === 'string' ? { in: t } : t)); }
  saveTestSets(list) { const all = store.get('fs.tests', {}); all[this.ws.current.id] = list; store.set('fs.tests', all); this.renderTestSets(); }
  renderTestSets() {
    const el = this.el('[data-tsets]');
    if (!el) return;
    const list = this.testSets();
    const pv = this.ws.current?.preview;
    el.innerHTML = `<span class="ts-l">Наборы ввода</span>${list.map((t, i) => `<span class="ts-chip ${t.out != null ? 'has-out' : ''}" data-ts="${i}" title="${t.out != null ? 'Есть ожидаемый вывод · ' : ''}Подставить этот ввод"><code>${esc(t.in.replace(/\n/g, ' ⏎ ').slice(0, 24))}</code><button data-tsdel="${i}" title="Удалить набор">×</button></span>`).join('')}
      ${pv ? '' : '<button class="ts-add" data-tsadd title="Сохранить текущий ввод как набор">+ сохранить</button>'}
      ${list.length ? `<button class="ts-run" data-tsrun title="Запустить программу на всех наборах сразу">▶ прогнать все (${list.length})</button>` : ''}`;
  }
  onTestSets(e) {
    const del = e.target.closest('[data-tsdel]');
    if (del) { const l = this.testSets(); l.splice(+del.dataset.tsdel, 1); this.saveTestSets(l); return; }
    const chip = e.target.closest('[data-ts]');
    if (chip) { this.stdinEl.value = this.testSets()[+chip.dataset.ts].in; this.ws.edited(); return; }
    if (e.target.closest('[data-tsadd]')) {
      const v = this.stdinEl.value.trim();
      if (!v) { this.ws.toast('Сначала впишите ввод в поле выше'); return; }
      const l = this.testSets();
      if (!l.some(t => t.in === v)) { l.push({ in: v }); this.saveTestSets(l.slice(-12)); this.ws.toast('Набор сохранён'); }
      return;
    }
    if (e.target.closest('[data-tsrun]')) this.runAllSets();
  }
  runAllSets() {
    const list = this.testSets();
    const code = this.editor.value;
    const c = compile(code);
    this.togglePane('panel', true);
    this.console.show?.('term');
    if (!c.ok) { this.console.line('<span class="bad">Ошибка компиляции — наборы не запускались. Откройте вкладку «Ошибки».</span>'); return; }
    const norm = (s) => String(s).replace(/[ \t]+$/gm, '').replace(/\s+$/, '');
    this.lastRun = [];
    let pass = 0, checked = 0;
    let rows = '';
    list.forEach((t, i) => {
      let r;
      try { r = runToEnd(code, t.in + '\n', { stepLimit: 2_000_000 }); } catch (err) { r = { output: '', error: { message: String(err.message || err) } }; }
      const out = (r.output || '').replace(/\n$/, '');
      this.lastRun[i] = out;
      let verdict = `<button class="ts-keep" data-tsexp="${i}" title="Если вывод правильный — запомнить его, и следующие прогоны будут сверяться с ним">запомнить как верный</button>`;
      if (t.out != null) {
        checked++;
        const ok = !r.error && norm(out) === norm(t.out);
        if (ok) pass++;
        verdict = ok ? '<span class="ts-ok">✓ совпало</span>' : `<span class="ts-bad">✗ ожидалось</span><pre class="ts-exp">${esc(t.out)}</pre>`;
      }
      rows += `<div class="ts-row"><span class="ts-n">${i + 1}</span><div><small>ввод</small><pre>${esc(t.in)}</pre></div><div><small>вывод</small><pre class="${r.error ? 'bad' : ''}">${esc(out) || '<span class="muted">(пусто)</span>'}${r.error ? `\n${esc(r.error.message)}` : ''}</pre></div><div class="ts-v">${verdict}</div></div>`;
    });
    const sum = checked ? `<span class="${pass === checked ? 'ts-ok' : 'ts-bad'}">совпало ${pass} из ${checked}</span>` : '<span class="muted">запомните верные ответы — и программа будет проверяться автоматически</span>';
    this.console.line(`<div class="ts-res"><div class="ts-rh">Прогон на ${list.length} наборах ввода ${sum}</div>${rows}</div>`);
  }

  onFileSwitch(f) {
    this.renderTestSets?.();
    this.el('.lab').classList.remove('side-open');
    this.stop(true);
    this.onCodeChange(true, true);
    this.scene.reset();
    this.inspector.hidden = true;
    this.op.hidden = true;
    this.splash.hidden = false;
    this.editor.setExecLine(0);
    this.renderFileStatus();
  }
  toggleSide(force) {
    const lab = this.el('.lab');
    if (matchMedia('(max-width: 900px), (orientation: portrait) and (max-width: 1100px)').matches) {
      lab.classList.toggle('side-open', force ?? !lab.classList.contains('side-open'));
      return;
    }
    settings.set('layout.side', force ?? !settings.get('layout.side'));
  }
  /** Показать/скрыть панель: side, editor, uni, panel, op, player. */
  togglePane(name, force) {
    const key = 'layout.' + name;
    const v = force ?? !settings.get(key);
    // редактор и поле памяти не могут пропасть одновременно
    if (!v && name === 'editor' && !settings.get('layout.uni')) settings.set('layout.uni', true);
    if (!v && name === 'uni' && !settings.get('layout.editor')) settings.set('layout.editor', true);
    settings.set(key, v);
  }
  applyLayout() {
    const lab = this.el('.lab');
    const g = (k) => settings.get('layout.' + k);
    const f = FOCUS[g('focus')] ? g('focus') : 'all';
    // режим фокуса важнее отдельных переключателей панелей: «Код» всегда без вселенной и т. д.
    const on = f === 'all' ? { editor: g('editor'), uni: g('uni'), panel: g('panel'), op: g('op') } : FOCUS[f].show;
    for (const k of Object.keys(FOCUS)) lab.classList.toggle('f-' + k, k === f);
    lab.classList.toggle('no-side', !g('side'));
    lab.classList.toggle('no-editor', !on.editor);
    lab.classList.toggle('no-uni', !on.uni);
    lab.classList.toggle('no-panel', !on.panel);
    this.el('.p-universe').classList.toggle('no-op', !on.op);
    document.querySelectorAll('[data-focus-k]').forEach(b => { b.classList.toggle('on', b.dataset.focusK === f); b.setAttribute('aria-pressed', b.dataset.focusK === f); });
    this.el('.p-universe').classList.toggle('no-player', !g('player'));
    this.el('[data-ed="files"]')?.classList.toggle('on', !!g('side'));
    this.el('[data-u="op"]')?.classList.toggle('on', g('op'));
    clearTimeout(this._lr);
    this._lr = setTimeout(() => { this.renderer.resize(); this.syncInsets(); this.console.placeCursor?.(true); }, 40);
  }
  /** Режим фокуса: на чём сосредоточиться (см. FOCUS). Повторный выбор того же режима возвращает «Всё». */
  setFocus(name) {
    const cur = settings.get('layout.focus');
    const next = !FOCUS[name] || (name === cur && name !== 'all') ? 'all' : name;
    settings.set('layout.focus', next);
    if (next === 'explain' || next === 'all') this.togglePane('op', true);
    if (next === 'explain') { this.op.classList.remove('mini'); }
    this.ws.toast(`Фокус: ${FOCUS[next].name} · ${FOCUS[next].hint}`);
    return next;
  }
  /** Готовые раскладки. */
  preset(name) {
    const lab = this.el('.lab');
    const P = {
      balanced: { side: true, editor: true, uni: true, panel: true, op: true, ed: '33%', con: '34%' },
      code: { side: true, editor: true, uni: false, panel: true, op: true, con: '38%' },
      visual: { side: false, editor: true, uni: true, panel: true, op: true, ed: '30%', con: '24%' },
      study: { side: false, editor: true, uni: true, panel: false, op: true, ed: '36%' },
      terminal: { side: false, editor: true, uni: false, panel: true, op: true, con: '58%' },
    }[name];
    if (!P) return;
    if (P.ed) { lab.style.setProperty('--ed-w', P.ed); store.set('lab.edW', P.ed); }
    if (P.con) { lab.style.setProperty('--con-h', P.con); store.set('lab.conH', P.con); }
    for (const k of ['side', 'editor', 'uni', 'panel', 'op']) settings.set('layout.' + k, P[k]);
    this.applyLayout();
  }
  status(key, html) { const el = document.querySelector(`[data-sb="${key}"]`); if (el) el.innerHTML = html; }
  renderFileStatus() {
    const f = this.ws.current;
    if (!f) return;
    this.opts.onCrumb?.(f);
    this.status('file', `${f.preview ? '<i>пример</i> · ' : ''}${esc(f.name)}${this.ws.dirty.has(f.id) ? ' <span class="sb-dirty">●</span>' : ''}`);
  }
  onSetting(k) {
    if (k.startsWith('layout.')) this.applyLayout();
    if (k === 'run.follow') { this.renderer.follow = settings.get(k); this.el('[data-u="follow"]').classList.toggle('on', this.renderer.follow); }
    if (k === 'run.speed') { this.speed = settings.get(k); this.el('[data-speed]').value = this.speed; this.updateSpeedLabel(); }
    if (k === 'editor.liveCheck' || k.startsWith('editor.')) this.onCodeChange(true, true);
    if (k === 'editor.inlineValues') this.editor.setInline(settings.get(k) ? this.inlineVals : null);
    if (k === 'run.opAuto') { this.op.classList.toggle('mini', !settings.get(k)); this.syncInsets(); }
  }

  // ——— панель инструментов ———
  bindToolbar() {
    const b = (name, fn) => this.el(`[data-act="${name}"]`)?.addEventListener('click', fn);
    b('run', () => (this.state === 'paused' ? this.resume() : this.run('anim')));
    b('step', () => this.stepOnce());
    b('back', () => this.stepBack());
    b('pause', () => this.pause());
    b('stop', () => this.stop());
    b('instant', () => this.run('instant'));
    // перемотка по шагам
    const tl = this.el('[data-timeline]');
    tl.addEventListener('input', () => { this.el('[data-stepno]').textContent = `шаг ${tl.value} из ${this.maxStep || 0}`; });
    tl.addEventListener('change', () => this.gotoStep(+tl.value));
    // горячие клавиши (как в отладчиках)
    document.addEventListener('keydown', (e) => {
      if (this.root.hidden || document.querySelector('.tour:not([hidden])')) return;
      const k = e.key;
      if (k === 'F5' && !e.shiftKey) { e.preventDefault(); if (this.state === 'running') this.pause(); else if (this.state === 'paused') this.resume(); else this.run('anim'); }
      else if (k === 'F5' && e.shiftKey) { e.preventDefault(); this.stop(); }
      else if (k === 'F10' && e.shiftKey) { e.preventDefault(); this.stepBack(); }
      else if (k === 'F10') { e.preventDefault(); this.stepOnce(); }
      else if (k === 'F8') { e.preventDefault(); this.run('instant'); }
      else if (k === 'F12' && document.activeElement === this.editor.ta) { e.preventDefault(); this.editor.gotoDefinition(); }
      else if (e.code === 'Backquote' && e.ctrlKey && !e.shiftKey) { e.preventDefault(); this.togglePane('panel', true); this.console.focusCmd(); }
    });
    const sp = this.el('[data-speed]');
    sp.value = this.speed;
    sp.addEventListener('input', () => { this.speed = +sp.value; settings.set('run.speed', this.speed); this.updateSpeedLabel(); });
    this.updateSpeedLabel();
  }

  updateSpeedLabel() {
    const ms = SPEEDS[this.speed - 1];
    const r = 1000 / ms;
    this.el('[data-speed-label]').textContent = `${r < 10 ? r.toFixed(1).replace('.', ',') : Math.round(r)} шаг/с`;
  }

  bindUniverseControls() {
    const r = this.renderer;
    const b = (name, fn) => this.el(`[data-u="${name}"]`)?.addEventListener('click', fn);
    b('zin', () => r.zoomBy(1.3));
    b('zout', () => r.zoomBy(1 / 1.3));
    b('home', () => { r.fitHome(); r.lastUser = performance.now(); });
    b('follow', (e) => {
      r.follow = !r.follow;
      settings.set('run.follow', r.follow);
      e.currentTarget.classList.toggle('on', r.follow);
      if (r.follow) r.lastUser = 0;
    });
    b('legend', () => { const l = this.el('[data-legend]'); l.hidden = !l.hidden; });
    b('op', () => this.togglePane('op'));
    b('snap', () => {
      // картинка поля памяти: удобно отправить преподавателю или вставить в отчёт
      const cv = this.el('[data-canvas]');
      cv.toBlob((blob) => {
        if (!blob) return;
        const a = document.createElement('a');
        a.href = URL.createObjectURL(blob);
        a.download = `вселенная-${(this.ws.current?.name || 'main.c').replace(/\.c$/, '')}-шаг-${this.stepNo || 0}.png`;
        a.click();
        setTimeout(() => URL.revokeObjectURL(a.href), 1000);
        this.ws.toast('Картинка поля памяти сохранена');
      }, 'image/png');
    });
    b('full', () => {
      const pane = this.el('.p-universe');
      if (document.fullscreenElement) document.exitFullscreen();
      else pane.requestFullscreen?.().catch(() => {});
    });
    r.follow = settings.get('run.follow');
    this.el('[data-u="follow"]').classList.toggle('on', r.follow);
    this.inspector.addEventListener('click', (e) => {
      if (e.target.closest('[data-close]')) { this.inspector.hidden = true; this.scene.selected = null; }
      const ln = e.target.closest('[data-line]');
      if (ln) this.editor.flash(+ln.dataset.line);
    });
    this.el('[data-legend]').addEventListener('click', (e) => { if (e.target.closest('[data-close]')) this.el('[data-legend]').hidden = true; });
    this.splash.addEventListener('click', (e) => {
      if (e.target.closest('[data-act="splash-run"]')) this.run('anim');
      if (e.target.closest('[data-act="splash-close"]')) this.splash.hidden = true;
      if (e.target.closest('[data-act="splash-step"]')) this.stepOnce();
    });
  }

  bindSplitters() {
    const lab = this.el('.lab');
    const edW = store.get('lab.edW', null), conH = store.get('lab.conH', null);
    if (edW) lab.style.setProperty('--ed-w', edW);
    if (conH) lab.style.setProperty('--con-h', conH);
    const sideW = store.get('lab.sideW', null);
    if (sideW) lab.style.setProperty('--side-w', sideW);
    for (const sp of this.root.querySelectorAll('[data-split]')) {
      sp.addEventListener('pointerdown', (e) => {
        e.preventDefault();
        sp.setPointerCapture(e.pointerId);
        const rect = lab.getBoundingClientRect();
        const move = (ev) => {
          if (sp.dataset.split === 's') {
            const px = Math.max(150, Math.min(420, ev.clientX - rect.left));
            lab.style.setProperty('--side-w', px + 'px');
            store.set('lab.sideW', px + 'px');
          } else if (sp.dataset.split === 'v') {
            const sw = lab.classList.contains('no-side') ? 0 : lab.querySelector('.p-side').getBoundingClientRect().width;
            const pct = Math.max(18, Math.min(60, ((ev.clientX - rect.left - sw) / rect.width) * 100));
            lab.style.setProperty('--ed-w', pct + '%');
            store.set('lab.edW', pct + '%');
          } else {
            const pct = Math.max(15, Math.min(70, ((rect.bottom - ev.clientY) / rect.height) * 100));
            lab.style.setProperty('--con-h', pct + '%');
            store.set('lab.conH', pct + '%');
          }
        };
        const upF = () => { sp.removeEventListener('pointermove', move); sp.removeEventListener('pointerup', upF); };
        sp.addEventListener('pointermove', move);
        sp.addEventListener('pointerup', upF);
      });
    }
  }

  // ——— живая проверка кода ———
  onCodeChange(immediate, noEdit) {
    if (!noEdit && this.inlineVals?.size) { this.inlineVals = new Map(); this.editor.setInline(null); }
    if (!noEdit && !this._loading) { this.ws?.edited(); this.renderFileStatus(); }
    if (!settings.get('editor.liveCheck') && !immediate) return;
    clearTimeout(this._chk);
    const doCheck = () => {
      if (this.state === 'running' || this.state === 'input' || this.state === 'paused') return;
      const c = this.annotate(compile(this.editor.value));
      this.lastCompile = c;
      this.editor.setDiagnostics(c.diagnostics);
      this.console.setProblems(c.diagnostics, c.lines);
      this.renderFixBar(c);
      if (!noEdit) this.autoRun(c);
    };
    if (immediate) doCheck(); else this._chk = setTimeout(doCheck, 450);
  }

  // ——— удобный компилятор: готовые исправления, переход по ошибкам, автозапуск ———
  /** К каждому сообщению компилятора прикладываем готовую правку, если она есть. */
  annotate(c) {
    for (const d of c.diagnostics) { try { d.fix = fixFor(c.source, d); } catch { d.fix = null; } }
    return c;
  }
  /** Главное сообщение для полосы под редактором: сначала ошибки, потом предупреждения. */
  mainDiag(c, nearLine) {
    const ds = c?.diagnostics || [];
    const pick = (sev) => {
      const l = ds.filter(d => d.severity === sev);
      return l.find(d => d.line === nearLine) || l[0];
    };
    return pick('error') || pick('warning') || null;
  }
  renderFixBar(c) {
    const bar = this.fixbar;
    if (!bar || !c) return;
    const ds = c.diagnostics, ne = ds.filter(d => d.severity === 'error').length, nw = ds.filter(d => d.severity === 'warning').length;
    const d = this.barDiag = this.mainDiag(c, this.cursorLine);
    const nfix = ds.filter(x => x.fix && (x.severity === 'error' || x.severity === 'warning')).length;
    const auto = `<label class="fx-auto" title="Пока вы пишете, программа сама выполняется, а вывод показывается здесь. Ввод берётся из поля «Входные данные заранее» или из прошлого запуска."><input type="checkbox" data-fxauto ${settings.get('run.auto') ? 'checked' : ''}><span>Автозапуск</span></label>`;
    bar.className = 'fixbar ' + (ne ? 'err' : nw ? 'warn' : 'ok');
    if (!d) {
      bar.innerHTML = `<span class="fx-st">✓ Ошибок нет</span><span class="fx-out" data-fxout>${this._autoOut || '<span class="muted">F5 — запуск · F10 — по шагам · F8 — сразу результат</span>'}</span>${auto}`;
      return;
    }
    const head = ne ? `✗ ${ne} ${plural(ne, 'ошибка', 'ошибки', 'ошибок')}` : `⚠ ${nw} ${plural(nw, 'предупреждение', 'предупреждения', 'предупреждений')}`;
    bar.innerHTML = `<button class="fx-st" data-fxtab title="Открыть список во вкладке «Ошибки»">${head}</button>
      <button class="fx-pos" data-fxjump title="Перейти к строке">строка ${d.line}</button>
      <span class="fx-m" title="${esc(d.message)}${d.hint ? '\n\n' + esc(d.hint) : ''}">${esc(d.message)}</span>
      ${d.fix ? `<button class="fx-btn" data-fxfix>Исправить: ${esc(d.fix.title)}<kbd>Alt ↵</kbd></button>` : ''}
      ${nfix > 1 ? `<button class="fx-btn ghost" data-fxall title="Применить все готовые исправления (Shift+Alt+Enter)">Исправить всё · ${nfix}</button>` : ''}
      ${ne + nw > 1 ? '<button class="fx-btn ghost" data-fxnext title="Следующая (F4), предыдущая — Shift+F4">Дальше<kbd>F4</kbd></button>' : ''}${auto}`;
  }
  /** Заменить весь текст одной правкой — отменяется через Ctrl+Z. */
  replaceCode(src, line, col) {
    const ta = this.editor.ta, top = this.editor.scroll.scrollTop;
    ta.focus(); ta.select();
    this.editor.insert(src);
    this.editor.scroll.scrollTop = top;
    if (line) this.editor.flash(line, col);
    this.onCodeChange(true);
  }
  busy() { return this.state === 'running' || this.state === 'input' || this.state === 'paused'; }
  /** Исправить ошибку в строке курсора, а если там чисто — первую в файле. */
  fixCurrent() {
    if (this.busy()) { this.ws.toast('Сначала остановите программу'); return false; }
    const c = this.annotate(compile(this.editor.value));
    const ds = c.diagnostics.filter(d => d.fix);
    const d = ds.find(x => x.line === this.cursorLine && x.severity === 'error') || ds.find(x => x.line === this.cursorLine) || ds.find(x => x.severity === 'error') || ds.find(x => x.severity === 'warning') || ds[0];
    if (!d) { this.ws.toast(c.diagnostics.length ? 'Для этой ошибки готового исправления нет — прочитайте подсказку во вкладке «Ошибки»' : 'Исправлять нечего: ошибок нет'); return false; }
    const e0 = d.fix.edits[d.fix.edits.length - 1] || d;
    this.replaceCode(applyFix(c.source, d.fix), d.fix.edits[0].line || d.line, undefined);
    this.ws.toast(`Исправлено в строке ${e0.line || d.line}: ${d.fix.title} · Ctrl+Z — отменить`);
    return true;
  }
  fixEverything() {
    if (this.busy()) { this.ws.toast('Сначала остановите программу'); return false; }
    const r = fixAll(this.editor.value, compile, false);
    if (!r.applied.length) { this.ws.toast('Готовых исправлений нет'); return false; }
    this.replaceCode(r.source);
    this.ws.toast(`Исправлений: ${r.applied.length} · Ctrl+Z — отменить`);
    this.console.line(`Автоисправление: ${r.applied.map(esc).join('; ')}`, 'muted');
    return true;
  }
  nextProblem(dir = 1) {
    const ds = (this.lastCompile?.diagnostics || []).filter(d => d.severity !== 'note');
    if (!ds.length) { this.ws.toast('Ошибок и предупреждений нет'); return; }
    const cur = this.cursorLine || 0;
    const d = dir > 0 ? (ds.find(x => x.line > cur) || ds[0]) : ([...ds].reverse().find(x => x.line < cur) || ds[ds.length - 1]);
    this.cursorLine = d.line;
    this.editor.flash(d.line, d.col);
    this.renderFixBar(this.lastCompile);
  }
  setAutoOut(html) {
    this._autoOut = html;
    const el = this.fixbar?.querySelector('[data-fxout]');
    if (el && html) el.innerHTML = html;
    else if (this.lastCompile) this.renderFixBar(this.lastCompile);
  }
  /** Автозапуск: программа выполняется сама после каждой удачной правки, вывод — в полосе под редактором. */
  autoRun(c, now) {
    clearTimeout(this._auto);
    if (!settings.get('run.auto') || !c || this.busy()) return;
    if (!c.ok) { this._autoOut = ''; return; }
    this._auto = setTimeout(() => {
      if (this.busy() || this.editor.value !== c.source) return;
      const reads = /\b(scanf|getchar|gets|fgets|getc|fgetc)\s*\(/.test(c.source);
      const stdin = this.stdinEl.value.trim() ? this.stdinEl.value : (this.lastInput || '');
      if (reads && !stdin) { this.setAutoOut('<span class="muted">Автозапуск: программа ждёт ввод. Впишите его в «Входные данные заранее» или запустите один раз вручную.</span>'); return; }
      let r;
      try { r = runToEnd(c.source, stdin + '\n', { stepLimit: 300_000 }); } catch (err) { r = { output: '', error: { message: String(err.message || err) } }; }
      const out = (r.output || '').replace(/\n+$/, '');
      const shown = out.length > 160 ? out.slice(0, 160) + '…' : out;
      const body = shown ? `<code>${esc(shown).replace(/\n/g, '<i>↵</i>')}</code>` : '<span class="muted">программа ничего не вывела</span>';
      this.setAutoOut(r.error
        ? `<b class="bad">ошибка выполнения${r.error.line ? ` в строке ${r.error.line}` : ''}:</b> ${esc(r.error.message).slice(0, 120)}`
        : `<b>вывод:</b> ${body}`);
    }, now ? 0 : 350);
  }

  // ——— состояние ———
  setState(s) {
    this.state = s;
    this.root.dataset.state = s;
    const runBtn = this.el('[data-act="run"]');
    runBtn.innerHTML = s === 'paused' ? `${PLAY}<span>Продолжить</span>` : `${PLAY}<span>Запуск</span>`;
    const tr = document.querySelector('[data-trun="run"]');
    if (tr) {
      const PAUSE_I = '<svg class="ic" viewBox="0 0 24 24"><path d="M8 5v14M16 5v14"/></svg>';
      tr.innerHTML = s === 'running' ? `${PAUSE_I}<span>Пауза</span>` : s === 'paused' ? `${PLAY}<span>Продолжить</span>` : `${PLAY}<span>Запуск</span>`;
      tr.disabled = s === 'input';
      tr.classList.toggle('pause', s === 'running');
      document.querySelector('[data-trun="stop"]').disabled = !(s === 'running' || s === 'input' || s === 'paused');
      document.querySelector('[data-trun="step"]').disabled = s === 'running' || s === 'input';
    }
    const busy = s === 'running' || s === 'input' || s === 'paused';
    this.el('[data-act="pause"]').disabled = s !== 'running';
    this.el('[data-act="stop"]').disabled = !busy;
    this.el('[data-act="run"]').disabled = s === 'running' || s === 'input';
    this.el('[data-act="instant"]').disabled = s === 'input';
    this.el('[data-act="step"]').disabled = s === 'running' || s === 'input';
    this.updateBack();
    this.updateTimeline();
    this.editor.setReadOnly(busy);
    const labels = {
      idle: ['', 'готов'], running: ['run', 'выполняется'], paused: ['pause', 'пауза'], input: ['input', 'ждёт ввода'],
      done: ['ok', 'завершено'], error: ['err', 'ошибка'], cerror: ['err', 'ошибка компиляции'],
    };
    const [cls, txt] = labels[s] || ['', s];
    this.console.status(txt, cls);
    const sb = document.querySelector('[data-sb="state"]');
    if (sb) { sb.className = 'sb-i sb-state ' + cls; sb.querySelector('b').textContent = txt; }
    document.documentElement.dataset.run = s;
  }

  // ——— запуск ———
  prepare(compileOnly = false) {
    const src = this.editor.value;
    if (!this.fromCmd) this.console.clear();
    this.fromCmd = false;
    this.console.clearLogs();
    this.inspector.hidden = true;
    this.splash.hidden = true;
    this.console.line(`<span class="prompt">$</span> gcc -Wall -std=c11 main.c -o main`, 'cmd');
    const c = this.annotate(compile(src));
    this.lastCompile = c;
    this.editor.setDiagnostics(c.diagnostics);
    this.console.setProblems(c.diagnostics, c.lines);
    this.renderFixBar(c);
    for (const d of c.diagnostics) this.console.diag(d, c.lines);
    const errs = c.diagnostics.filter(d => d.severity === 'error').length;
    const warns = c.diagnostics.filter(d => d.severity === 'warning').length;
    if (!c.ok) {
      this.console.line(`Компиляция не удалась: ${errs} ${plural(errs, 'ошибка', 'ошибки', 'ошибок')}${warns ? `, ${warns} ${plural(warns, 'предупреждение', 'предупреждения', 'предупреждений')}` : ''}. Исправьте ошибки (они подсвечены в коде) и запустите снова.`, 'fail');
      const nfix = c.diagnostics.filter(d => d.fix && d.severity === 'error').length;
      if (nfix) this.console.line(`<a class="lnk" data-fixall>Исправить автоматически и запустить</a> <span class="muted">— найдено готовых исправлений: ${nfix}. Отменить правку: Ctrl+Z.</span>`, 'okl');
      this.setState('cerror');
      this.console.show('term');
      this.scene.reset();
      const first = c.errors[0];
      this.narrate([{ kind: 'warn', html: `<b>Программа не скомпилировалась:</b> ошибка в строке ${first.line}: ${esc(first.message)}.${first.hint ? `<div class="hint">${esc(first.hint)}</div>` : ''}` }], first.line);
      this.editor.flash(first.line);
      return null;
    }
    this.console.line(`Компиляция успешна${warns ? ` · предупреждений: ${warns} (см. вкладку «Ошибки»)` : ''}`, 'okl');
    if (compileOnly) { this.setState('idle'); return c; }
    this.console.line(`<span class="prompt">$</span> ./main${this.stdinEl.value.trim() ? ' &lt; input.txt' : ''}`, 'cmd');
    return c;
  }

  /** Запуск из командной строки терминала: вывод прошлых команд не стирается. */
  runFromCmd(mode) {
    if (this.state === 'running' || this.state === 'input') { this.console.line('программа уже выполняется — stop, чтобы остановить', 'muted'); return; }
    if (this.state === 'paused') this.stop(true);
    this.fromCmd = true;
    this.run(mode);
  }
  /** Команда gcc: только компиляция и список ошибок. */
  compileOnly() {
    if (this.busy()) { this.console.line('сначала остановите программу: stop', 'muted'); return; }
    this.fromCmd = true;
    const c = this.prepare(true);
    if (c) this.console.line('готово: программу можно запустить командой <a class="lnk" data-cmdrun="./main">./main</a>', 'muted');
  }
  layoutFocus() { return settings.get('layout.focus'); }

  run(mode) {
    if (this.state === 'running' || this.state === 'input') return;
    if (this.state === 'paused' && mode === 'instant') { this.mode = 'instant'; this.setState('running'); this.loop(); return; }
    const c = this.prepare();
    if (!c) return;
    this.startProgram(c, mode);
    award('run');
    this.ws.capture(); snapshot(this.ws.current, 'запуск');
  }

  startProgram(c, mode) {
    this.inlineVals = new Map(); this.editor.setInline(null);
    this.scene.reset();
    this.scene.setProgram(c);
    const stdin = this.stdinEl.value;
    this.runCompile = c;
    this.runStdin = stdin.trim() ? (stdin.endsWith('\n') ? stdin : stdin + '\n') : null;
    this.runFiles = JSON.parse(JSON.stringify(store.get('lab.files', {})));
    this.runHeader = [...this.console.term.children].filter(el => !el.classList.contains('kline')).map(el => [el.innerHTML, el.className.replace(/^tl ?/, '')]);
    this.interp = new Interpreter(c.program, c.pp, { ...this.runOpts(), tracing: mode !== 'instant' });
    this.gen = this.interp.run();
    this.stepNo = 0;
    this.maxStep = 0;
    this.inputLog = [];
    this.mode = mode;
    // камера следует за выполнением, только если пользователь это не выключил
    this.renderer.lastUser = 0;
    if (mode === 'step') { this.setState('paused'); this.advance(); return; }
    this.setState('running');
    this.loop();
  }

  runOpts() {
    return { stdin: this.runStdin, source: this.runCompile.source, stepLimit: 2_000_000, tracing: true, files: JSON.parse(JSON.stringify(this.runFiles || {})) };
  }

  loop() {
    clearTimeout(this.timer);
    cancelAnimationFrame(this.rafId);
    if (this.state !== 'running') return;
    if (this.mode === 'instant') {
      const t0 = performance.now();
      while (this.state === 'running' && performance.now() - t0 < 24) {
        if (!this.advance(true)) break;
      }
      this.refreshProcesses(true);
      this.updateTimeline();
      if (this.state === 'running') this.rafId = requestAnimationFrame(() => this.loop());
      return;
    }
    this.advance(false);
    if (this.state === 'running') this.timer = setTimeout(() => this.loop(), SPEEDS[this.speed - 1]);
  }

  stepOnce() {
    if (this.state === 'idle' || this.state === 'done' || this.state === 'error' || this.state === 'cerror') {
      const c = this.prepare();
      if (!c) return;
      this.startProgram(c, 'step');
      award('run');
      return;
    }
    if (this.state === 'paused') this.advance(false);
  }
  /** Шаг назад: программа детерминирована, поэтому её можно тихо перезапустить
   *  и прокрутить до предыдущего шага, подставляя тот же ввод с клавиатуры. */
  updateBack() { const b = this.el('[data-act="back"]'); if (b) b.disabled = !this.canStepBack(); }
  canStepBack() { return !!this.runCompile && this.stepNo > 1 && ['paused', 'input', 'done', 'error'].includes(this.state); }
  /** Перейти к шагу n: назад — тихим перезапуском, вперёд — быстрым выполнением. */
  gotoStep(n) {
    if (!this.runCompile || !n) return;
    if (n < this.stepNo) { this.stepBack(n); return; }
    if (n > this.stepNo && this.state === 'paused' && this.gen) {
      while (this.stepNo < n - 1 && this.advance(true)) { /* вперёд без анимации */ }
      if (this.state === 'paused' && this.gen && this.stepNo < n) this.advance(false);
      this.refreshProcesses(true);
    }
    this.updateTimeline();
  }
  updateTimeline() {
    const tl = this.el('[data-timeline]');
    if (!tl) return;
    tl.max = this.maxStep || 0;
    tl.value = this.stepNo || 0;
    tl.disabled = !this.runCompile || this.state === 'running' || this.state === 'idle' || this.state === 'cerror';
    tl.style.setProperty('--p', this.maxStep ? ((this.stepNo || 0) / this.maxStep) * 100 + '%' : '0%');
    this.el('[data-stepno]').textContent = this.runCompile && this.stepNo ? `шаг ${this.stepNo}${this.maxStep > this.stepNo ? ' из ' + this.maxStep : ''}` : '—';
    this.status('step', this.runCompile && this.stepNo ? `шаг ${this.stepNo}` : '');
  }
  stepBack(to) {
    if (!this.canStepBack()) return;
    award('back');
    const target = Math.max(1, to ?? this.stepNo - 1);
    const inputs = (this.inputLog || []).slice();
    const c = this.runCompile;
    clearTimeout(this.timer); cancelAnimationFrame(this.rafId);
    this.console.askInput(false);
    this.console.clear(); this.console.clearLogs();
    for (const [h, cls] of this.runHeader) this.console.line(h, cls);
    this.scene.reset(); this.scene.setProgram(c);
    this.inlineVals = new Map();
    this.interp = new Interpreter(c.program, c.pp, this.runOpts());
    this.gen = this.interp.run();
    this.stepNo = 0; this.inputLog = [];
    this.replaying = true;
    this.setState('paused');
    let guard = 0;
    while (this.stepNo < target - 1 && guard++ < 5_000_000) {
      if (this.advance(true)) continue;
      if (this.interp && this.lastStep?.needInput && inputs.length) {
        const v = inputs.shift();
        if (v === null) { this.console.stdout('^D\n', 'si'); this.inputLog.push(null); this.interp.closeInput(); }
        else { this.console.stdout(v, 'si'); this.inputLog.push(v); this.interp.provideInput(v); }
        continue;
      }
      break;
    }
    this.replaying = false;
    if (this.gen && this.state === 'paused') {
      if (this.lastStep?.needInput && inputs.length) {
        const v = inputs.shift();
        if (v === null) { this.console.stdout('^D\n', 'si'); this.inputLog.push(null); this.interp.closeInput(); }
        else { this.console.stdout(v, 'si'); this.inputLog.push(v); this.interp.provideInput(v); }
      }
      this.mode = 'step';
      this.advance(false);
    }
    this.refreshProcesses(true);
  }

  pause() { if (this.state === 'running') { this.setState('paused'); clearTimeout(this.timer); cancelAnimationFrame(this.rafId); this.refreshProcesses(true); } }
  resume() { if (this.state === 'paused') { this.mode = this.mode === 'instant' ? 'instant' : 'anim'; if (this.mode === 'step') this.mode = 'anim'; this.setState('running'); this.loop(); } }
  stop(silent) {
    clearTimeout(this.timer);
    cancelAnimationFrame(this.rafId);
    const was = this.state;
    this.gen = null;
    this.console.askInput(false);
    this.editor.setExecLine(0);
    if (!silent && (was === 'running' || was === 'paused' || was === 'input')) this.console.line('Выполнение остановлено пользователем.', 'warnl');
    this.setState('idle');
  }

  /** Один шаг интерпретатора. Возвращает false, если выполнение прервалось. */
  advance(fast) {
    if (!this.gen) return false;
    let r;
    try {
      r = this.gen.next();
    } catch (e) {
      this.onRuntimeError(e);
      return false;
    }
    if (r.done) { this.finish(); return false; }
    const step = r.value;
    this.stepNo++;
    if (this.stepNo > (this.maxStep || 0)) this.maxStep = this.stepNo;
    const dur = fast ? 0 : Math.min(950, SPEEDS[this.speed - 1] * 0.85);
    const maxLogs = settings.get('logs.max') || Infinity;
    const logFull = this.console.logCount >= maxLogs;
    for (const ev of step.events) {
      this.scene.apply(ev, dur);
      if (ev.type === 'write' && ev.line && ev.path && settings.get('editor.inlineValues') !== false) {
        const m = this.inlineVals.get(ev.line) || new Map();
        m.set(ev.path, String(ev.display ?? '…').slice(0, 24));
        if (m.size > 3) m.delete(m.keys().next().value);
        this.inlineVals.set(ev.line, m);
        this._inlDirty = ev.line;
      }
      this.consoleEvent(ev);
      if (!fast || !logFull) {
        const x = explain(ev);
        if (x) {
          const ln = ev.line || step.line;
          const e = { step: this.stepNo, line: ln, html: x.html, kind: x.kind, ent: this.entKey(ev), code: ln ? (this.scene.srcLines[ln - 1] || '').replace(/\/\*.*?\*\//g, '').trim().slice(0, 70) : '' };
          // для истории переменных и таблицы трассировки
          if (ev.type === 'write' && ev.path && ev.display != null) { e.v = ev.path; e.val = String(ev.display); }
          else if (ev.type === 'var' && ev.obj?.shape === 'scalar' && ev.via !== 'static-again') { const c = ev.obj.cells?.[0]; e.v = ev.obj.name; e.val = c?.init ? String(c.display) : 'мусор'; }
          this.console.log(e);
        }
      } else if (this.console.logCount < maxLogs + 2) this.console.log({});
    }
    this.scene.setLine(step.line);
    this.lastStep = step;
    if (!fast) {
      this.updateBack();
      this.updateTimeline();
      this.editor.setExecLine(step.line, step.kind === 'input' ? 'input' : '');
      if (this._inlDirty) { this.editor.setInline(this.inlineVals, this._inlDirty); this._inlDirty = 0; }
      this.showStep(step);
      this.refreshProcesses();
    }
    if (step.done) { this.finish(); return false; }
    if (step.needInput) {
      if (this.replaying) return false;
      this.editor.setExecLine(step.line, 'input');
      this.setState('input');
      const ih = inputHint(this.scene.srcLines?.[step.line - 1] || '');
      this.console.askInput(true, ih);
      this.showOp(renderMessage('ждёт ввода', `<b>Программа ждёт ввода${ih ? ': ' + esc(ih) : ''}.</b> Введите в терминале внизу и нажмите Enter. Несколько значений можно набрать сразу через пробел.` + ' Символы попадут в буфер клавиатуры (виден на панели компьютера), и функция заберёт из него то, что ей нужно.', 'io', step.line, this.scene.srcLines));
      this.refreshProcesses(true);
      return false;
    }
    if (!this.replaying && this.breakpoints.has(step.line) && step.kind !== 'enter' && this.lastBp !== this.stepNo - 1) {
      this.lastBp = this.stepNo;
      this.scene.bpHit = { line: step.line, frame: this.scene.current, at: performance.now() };
      this.setState('paused');
      clearTimeout(this.timer);
      this.editor.setExecLine(step.line);
      if (fast) this.showStep(step);
      this.refreshProcesses(true);
      return false;
    }
    return true;
  }

  entKey(ev) {
    if (ev.objId) return 'obj:' + ev.objId;
    if (ev.obj?.id) return 'obj:' + ev.obj.id;
    if (ev.frame) return 'frame:' + ev.frame.id;
    if ((ev.type === 'cond' && ev.kind !== 'if') || ev.type.startsWith('loop')) return this.scene.current ? `loop:${this.scene.current}:${ev.nodeId}` : null;
    if (ev.type === 'output' || ev.type === 'input' || ev.type === 'include' || ev.type === 'define') return 'computer';
    return null;
  }

  consoleEvent(ev) {
    switch (ev.type) {
      case 'output':
        if (ev.stream === 'stdout') this.console.stdout(ev.text);
        else if (ev.stream === 'stderr') this.console.stdout(ev.text, 'se');
        break;
      case 'input': if (!this.interp?.interactive && ev.stream === 'stdin' && ev.text) this.echoInput(ev); break;
      case 'runtime-warning': this.console.line(`предупреждение: ${esc(ev.message)}${ev.line ? ` <a class="lnk" data-line="${ev.line}">[строка ${ev.line}]</a>` : ''}${ev.hint ? `<div class="dg-hint">${esc(ev.hint)}</div>` : ''}`, 'warnl'); break;
      case 'uninit': if (!ev.heap) this.console.line(`предупреждение: чтение неинициализированной <b>${esc(ev.path)}</b> — в ней мусор ${esc(ev.display)} <a class="lnk" data-line="${ev.line}">[строка ${ev.line}]</a><div class="dg-hint">Задайте значение перед использованием.</div>`, 'warnl'); break;
      case 'leak': this.console.line(`утечка памяти: ${ev.blocks} ${plural(ev.blocks, 'блок', 'блока', 'блоков')} (${ev.bytes} байт) не освобождено через free`, 'warnl'); break;
      case 'locale': this.console.line(`setlocale: ${ev.comma ? 'русская локаль — дробная часть через запятую' : 'локаль C'}`, 'muted'); break;
      case 'note': this.console.line(esc(ev.text), 'muted'); break;
    }
  }

  // эхо заранее введённых данных: как в терминале — вместе с нажатием Enter
  echoInput(ev) {
    let text = ev.text;
    if (this._echoNl && text.startsWith('\n')) text = text.slice(1);
    this._echoNl = false;
    const rest = (ev.buffer ?? '').slice(ev.consumedLen ?? 0);
    if (!text.endsWith('\n') && /^[ \t\r]*\n/.test(rest)) { text += '\n'; this._echoNl = true; }
    if (text) this.console.stdout(text, 'si file');
  }

  submitInput(v) {
    if (this.state !== 'input' || !this.interp) return;
    this.console.stdout(v + '\n', 'si');
    this.inputLog.push(v + '\n');
    this.interp.provideInput(v + '\n');
    this.scene.inputBuf.text = this.interp.input.text.slice(this.interp.input.pos);
    this.console.askInput(false);
    this.setState('running');
    if (this.mode === 'step') { this.setState('paused'); this.advance(false); return; }
    this.loop();
  }
  submitEOF() {
    if (this.state !== 'input' || !this.interp) return;
    this.console.stdout('^D\n', 'si');
    this.inputLog.push(null);
    this.interp.closeInput();
    this.console.askInput(false);
    this.setState('running');
    if (this.mode === 'step') { this.setState('paused'); this.advance(false); return; }
    this.loop();
  }

  finish() {
    if (this.inlineVals?.size) this.editor.setInline(this.inlineVals, 0);
    const code = this.interp?.exitCode ?? 0;
    this.gen = null;
    this.console.askInput(false);
    this.console.line(`Программа завершилась с кодом ${code} · шагов: ${this.stepNo.toLocaleString('ru')}`, code === 0 ? 'okl' : 'warnl');
    // ввод, набранный в терминале, запоминаем: его можно повторять без набора
    const typed = (this.inputLog || []).filter(v => v != null).join('');
    if (typed.trim() && !this.stdinEl.value.trim()) {
      this.lastInput = typed.replace(/\n$/, '');
      this.console.line(`<a class="lnk" data-keepinput>Запомнить этот ввод</a> <span class="muted">— следующие запуски не будут ничего спрашивать (ввод: ${esc(this.lastInput.replace(/\n/g, ' ↵ ')).slice(0, 60)})</span>`, 'muted');
    }
    this.editor.setExecLine(0);
    this.setState('done');
    this.refreshProcesses(true);
    this.scene.focus = [...this.scene.frames.values()].find(f => f.func === 'main')?.id ?? null;
    this.renderer.lastUser = 0;
    const leak = this.lastStep?.events?.find(e => e.type === 'leak');
    const msg = this.mode === 'instant'
      ? `Программа выполнена мгновенно за ${this.stepNo.toLocaleString('ru')} шагов. Итоговое состояние памяти — перед вами; подробная хроника — во вкладке «Объяснения».`
      : `Программа завершилась с кодом <b>${code}</b>. Нажмите на любую карточку, чтобы увидеть её историю.`;
    this.showOp(renderMessage('готово', msg + (leak ? ` <span class="bad">Утечка памяти: ${leak.bytes} байт не освобождено.</span>` : ''), 'flow', 0, this.scene.srcLines));
  }

  onRuntimeError(e) {
    this.gen = null;
    this.scene.crashed = { at: performance.now(), line: e.line };
    this.console.askInput(false);
    if (!(e instanceof RuntimeError)) {
      console.error(e);
      this.console.line(`Внутренняя ошибка среды: ${esc(e.message)}`, 'fail');
      this.setState('error');
      return;
    }
    this.console.line(`Ошибка выполнения в строке ${e.line}: ${esc(e.message)} <a class="lnk" data-line="${e.line}">[перейти]</a>${e.hint ? `<div class="dg-hint">${esc(e.hint)}</div>` : ''}`, 'fail');
    this.console.line(`Программа аварийно завершена · шагов: ${this.stepNo.toLocaleString('ru')}`, 'muted');
    this.console.log({ step: this.stepNo, line: e.line, html: `<b>Ошибка выполнения:</b> ${esc(e.message)}${e.hint ? `<div class="hint">${esc(e.hint)}</div>` : ''}`, kind: 'warn' });
    this.editor.setExecLine(e.line, 'error');
    this.setState('error');
    this.console.show('term');
    this.showOp(renderMessage('ошибка', `<b>${esc(e.message)}</b>${e.hint ? `<div class="hint">${esc(e.hint)}</div>` : ''}`, 'warn', e.line, this.scene.srcLines));
    this.refreshProcesses(true);
  }

  // ——— панель «Операция» ———
  showStep(step) {
    this.showOp(renderStep(step, { stepNo: this.stepNo, srcLines: this.scene.srcLines, showVisuals: settings.get('run.visuals') }));
  }
  showOp(html) {
    this.console.helper?.setCurrent(this.stepNo);
    this.op.innerHTML = html;
    this.op.hidden = false;
    this.syncInsets();
  }
  narrate(entries, line) {
    const x = entries[0];
    this.showOp(renderMessage('компиляция', x.html, x.kind, line, this.editor.value.split('\n')));
  }
  syncInsets() {
    const opOn = !this.op.hidden && settings.get('layout.op');
    const h = opOn ? this.op.getBoundingClientRect().height + 16 : 0;
    const pl = this.el('[data-player]');
    const top = pl && settings.get('layout.player') ? pl.getBoundingClientRect().height + 20 : 0;
    this.renderer.setInsets({ bottom: h, top });
  }

  refreshProcesses(force) {
    const now = performance.now();
    if (!force && now - (this._lastProc || 0) < 250) return;
    this._lastProc = now;
    this.console.renderProcesses(this.scene, { running: 'выполняется', paused: 'пауза', input: 'ждёт ввода', done: 'завершено', error: 'ошибка' }[this.state] || '');
    if (!this.inspector.hidden && this.inspected) this.inspect(this.resolveKey(this.inspected), true);
  }

  resolveKey(key) {
    const L = this.scene.L;
    if (!key || !L) return null;
    const [kind, a, b] = key.split(':');
    if (kind === 'obj') { const c = L.cards.get(a); return c ? { kind: 'var', key, o: c.o, rect: c } : null; }
    if (kind === 'frame') { const f = L.frames.get(a); return f ? { kind: 'frame', key, fr: f.fr, rect: f } : null; }
    if (kind === 'loop') { const f = L.frames.get(a); const t = f?.traces.find(x => String(x.lp.nodeId) === b); return t ? { kind: 'loop', key, lp: t.lp, fr: f.fr, rect: t } : f ? { kind: 'frame', key: 'frame:' + a, fr: f.fr, rect: f } : null; }
    if (kind === 'computer') return { kind: 'computer', key, rect: L.computer };
    if (kind === 'heap' && L.heap) return { kind: 'heap', key, rect: L.heap };
    return null;
  }

  focusEntity(key) {
    const hit = this.resolveKey(key);
    if (!hit) return;
    this.scene.selected = hit.key;
    this.renderer.focusRect(hit.rect, 1.2);
    this.inspect(hit);
  }

  // ——— паспорт объекта ———
  inspect(hit, quiet) {
    if (!hit) { if (!quiet) { this.inspector.hidden = true; this.inspected = null; } return; }
    this.inspected = hit.key;
    const row = (k, v) => `<div class="in-row"><span>${k}</span><b>${v}</b></div>`;
    let h = '<button class="in-close" data-close aria-label="Закрыть">×</button>';
    if (hit.kind === 'var') {
      const o = hit.o;
      const kindName = o.kind === 'heap' ? 'блок в куче' : o.kind === 'param' ? 'параметр функции' : o.kind === 'global' ? 'глобальная переменная' : o.kind === 'static' ? 'статическая переменная' : o.shape === 'array' ? 'массив' : o.shape === 'record' ? 'структура' : 'переменная';
      h += `<div class="in-kind">${kindName}</div><div class="in-title">${esc(o.name)}</div><div class="in-desc">${esc(typeInfo(o.typeName))}</div>
        ${row('Тип', esc(o.typeName))}
        ${o.shape === 'scalar' ? row('Значение', o.cells[0]?.init ? esc(o.cells[0].desc ? o.cells[0].desc + ' (' + o.cells[0].display + ')' : o.cells[0].display) : '<span class="bad">мусор (не задано)</span>') : ''}
        ${row('Размер', o.size + ' байт')}
        ${row('Адрес', '0x' + o.addr.toString(16))}
        ${o.line ? row('Объявлена', `<a class="lnk" data-line="${o.line}">строка ${o.line}</a>`) : ''}
        ${o.freed ? '<div class="in-warn">Блок освобождён free — пользоваться им нельзя.</div>' : ''}
        ${o.shape !== 'scalar' ? `<div class="in-sub">Ячейки</div><div class="in-hist">${o.cells.slice(0, 40).map(c => `<div><span>${esc(o.name + c.label)}</span><span>${esc(c.typeName)}</span><b>${c.init ? esc(c.desc || c.display) : '?'}</b></div>`).join('')}</div>` : ''}
        <div class="in-sub">История изменений</div>
        <div class="in-hist">${(o.ui?.history || []).slice(-14).map(x => `<div data-line="${x.line}"><span>стр. ${x.line}</span><span>${esc({ decl: 'объявление', param: 'параметр', assign: 'присваивание', compound: 'составное присв.', inc: 'инкремент', scanf: 'ввод scanf', global: 'глобальная', static: 'static', malloc: 'malloc', calloc: 'calloc' }[x.how] || x.how || '')}</span><b>${esc(x.display)}</b></div>`).join('')}</div>`;
    } else if (hit.kind === 'frame') {
      const fr = hit.fr;
      h += `<div class="in-kind">кадр стека</div><div class="in-title">${esc(fr.func)}()</div>
        <div class="in-desc">Каждый вызов функции получает свой кадр в стеке: параметры и локальные переменные. После return кадр исчезает.</div>
        ${row('Глубина вызова', fr.depth)}
        ${row('Код', `<a class="lnk" data-line="${fr.span.start}">строки ${fr.span.start}–${fr.span.end}</a>`)}
        ${row('Текущая строка', fr.curLine)}
        ${fr.args?.length ? row('Параметры', esc(fr.args.map(a => `${a.name}=${a.display}`).join(', '))) : ''}
        ${fr.ret != null ? row('Вернула', esc(fr.ret)) : ''}
        ${row('Переменных', fr.vars.length)}`;
    } else if (hit.kind === 'loop') {
      const lp = hit.lp;
      h += `<div class="in-kind">цикл ${lp.kind === 'do' ? 'do-while' : lp.kind}</div><div class="in-title">${esc(lp.head || lp.text)}</div>
        <div class="in-desc">Повторяет строки ${lp.line}–${lp.endLine}, пока условие <code>${esc(lp.text)}</code> истинно. Таблица трассировки показывает значения переменных после каждой итерации.</div>
        ${row('Состояние', lp.active ? `выполняется, итерация ${lp.iter}` : `завершён (${lp.exitReason === 'break' ? 'break' : 'условие ложно'})`)}
        ${row('Итераций', lp.active ? lp.iter : lp.iters ?? lp.iter)}
        ${row('Всего итераций', lp.total || 0)}
        ${row('Запусков цикла', lp.runs || 1)}
        ${row('Строки', `<a class="lnk" data-line="${lp.line}">${lp.line}–${lp.endLine}</a>`)}`;
    } else if (hit.kind === 'line') {
      this.editor.flash(hit.line);
      return;
    } else if (hit.kind === 'computer') {
      const sc = this.scene;
      h += `<div class="in-kind">компьютер</div><div class="in-title">Экран и клавиатура</div>
        <div class="in-desc">Слева — экран: всё, что вывели printf/puts/putchar. Значок ↵ означает символ \\n — переход на новую строку. Справа — буфер клавиатуры: введённые символы лежат там, пока их не заберут scanf/getchar; пробелы показаны точками, Enter — знаком ↵.</div>
        ${row('Состояние', { idle: 'готов', running: 'выполняет', paused: 'пауза', input: 'ждёт ввода', done: 'завершил', error: 'авария', cerror: 'ошибка компиляции' }[this.state])}
        ${row('Шагов выполнено', this.stepNo || 0)}
        ${row('Строк на экране', sc.screen.lines.length - 1)}
        ${sc.locale === 'ru' ? row('Локаль', 'русская (запятая)') : ''}
        <div class="in-sub">Подключённые библиотеки</div>
        <div class="in-fns">${sc.headers.map(x => `<div><code>${esc(x.name)}</code> — ${esc(HEADERS[x.name].law)}</div>`).join('') || '<div>нет</div>'}</div>
        ${sc.defines.length ? `<div class="in-sub">#define</div><div class="in-fns">${sc.defines.map(d => `<div><code>${esc(d.name)}${d.params ? '(' + esc(d.params.join(', ')) + ')' : ''}</code> → ${esc(d.text)}</div>`).join('')}</div>` : ''}`;
    } else if (hit.kind === 'heap') {
      h += `<div class="in-kind">куча</div><div class="in-title">Динамическая память</div><div class="in-desc">Блоки, выделенные malloc/calloc/realloc. Они живут, пока их не освободят free, — даже после выхода из функции. Забытый free — утечка памяти.</div>`;
    } else { this.inspector.hidden = true; return; }
    this.inspector.innerHTML = h;
    this.inspector.hidden = false;
  }

  /** Подсказка при наведении: что это за элемент и за что он отвечает. */
  hoverTip(h) {
    if (!h) return '';
    const code = (t) => `<code>${esc(t)}</code>`;
    switch (h.kind) {
      case 'var': {
        const o = h.o;
        const role = o.kind === 'param' ? 'Параметр функции — копия переданного аргумента.' : o.kind === 'heap' ? 'Блок динамической памяти из malloc: живёт, пока не вызван free.' : o.frameId === 'global' ? 'Глобальная переменная: видна во всех функциях и живёт всю программу.' : 'Локальная переменная: живёт, пока выполняется её блок { }.';
        const val = o.shape === 'scalar' ? (o.cells[0]?.init ? `Сейчас: <b>${esc(o.cells[0].display)}</b>.` : '<b class="bad">Значение не задано — в ячейке мусор.</b>') : `${o.cells.length} ячеек.`;
        return `<b>${esc(o.name)}</b> · ${code(o.typeName)} · ${o.size} Б<br>${esc(typeInfo(o.typeName))}<br>${role} ${val}<div class="ut-k">нажмите — паспорт переменной с историей значений</div>`;
      }
      case 'loop': return `<b>Таблица цикла</b> ${code(h.lp.head || '')}<br>Каждая строка — одна итерация. Столбцы — переменные, которые изменились в теле, со значениями <b>после</b> итерации. Справа — результат проверки условия: пока «истина», цикл повторяется.`;
      case 'line': {
        const src = (this.scene.srcLines[h.line - 1] || '').trim();
        const cur = h.fr.curLine === h.line && !h.fr.ended;
        return `<b>Строка ${h.line}</b> ${code(src)}<br>${cur ? 'Выполняется <b>сейчас</b> (подсвечена).' : h.fr.visited.has(h.line) ? 'Уже выполнялась.' : 'Ещё не выполнялась (бледная).'} Метки справа: <b>да/нет</b> — результат if, <b>×N</b> — сколько раз повторился цикл.<div class="ut-k">нажмите — показать строку в редакторе</div>`;
      }
      case 'frame': return `<b>Кадр функции ${esc(h.fr.func)}</b><br>Участок стека: здесь живут её параметры и локальные переменные. Когда функция вызывает другую, новый кадр появляется ниже; при return кадр исчезает.`;
      case 'computer': return '<b>Компьютер</b><br><b>Экран</b> — всё, что вывели printf и puts; ↵ отмечает перевод строки <code>\\n</code>. <b>Буфер клавиатуры</b> — напечатанные символы, которые scanf ещё не забрал. «Подключено» — библиотеки из #include.';
      case 'globals': return '<b>Глобальные переменные</b><br>Объявлены вне функций: видны отовсюду, живут всю программу, по умолчанию равны нулю.';
      case 'heap': return '<b>Куча (heap)</b><br>Память, выделенная malloc/calloc. Не исчезает сама: её нужно вернуть через free, иначе будет утечка.';
      case 'files': return '<b>Файлы</b><br>Виртуальный диск: что программа записала через fprintf/fputs и что читает через fscanf/fgets.';
      default: return '';
    }
  }

  onFrame(r) {
    const tip = this.tipEl || (this.tipEl = this.el('[data-utip]'));
    if (tip) {
      const h = r.mouse && r.pointers.size === 0 && settings.get('ui.tips') ? r.hoverHit : null;
      const key = h ? h.key + (h.o?.cells?.[0]?.display ?? '') : '';
      if (key !== this._tipKey) { this._tipKey = key; tip.innerHTML = this.hoverTip(h); this._tipAt = performance.now(); }
      const show = !!(h && tip.innerHTML && performance.now() - this._tipAt > 450);
      tip.hidden = !show;
      if (show) {
        const pw = tip.parentElement.clientWidth, ph = tip.parentElement.clientHeight;
        const x = Math.min(r.mouse.x + 16, pw - tip.offsetWidth - 8), y = r.mouse.y + 18 + tip.offsetHeight > ph ? r.mouse.y - tip.offsetHeight - 10 : r.mouse.y + 18;
        tip.style.transform = `translate(${Math.max(8, x)}px, ${Math.max(8, y)}px)`;
      }
    }
    if (!r.mouse) { this.coords.textContent = `масштаб ${r.cam.zoom.toFixed(2)}`; return; }
    const w = r.toWorld(r.mouse.x, r.mouse.y);
    this.coords.textContent = `(${Math.round(w.x)}, ${Math.round(w.y)}) · масштаб ${r.cam.zoom.toFixed(2)}`;
  }
}

/** Что ждёт программа: по строке с scanf/getchar составляет подсказку «целое число → n, вещественное → x». */
export function inputHint(line) {
  const m = line.match(/scanf\s*\(\s*"((?:[^"\\]|\\.)*)"\s*((?:,[^;]*)?)\)/);
  if (m) {
    const specs = [...m[1].matchAll(/%(\*?)\d*(hh|h|ll|l|L)?([dioxXucsfeEgG])/g)].filter(x => !x[1]);
    const args = m[2].split(',').slice(1).map(a => a.replace(/[&\s()]/g, ''));
    const what = (c, l) => (/[dixXo]/.test(c) ? 'целое число' : c === 'u' ? 'целое без знака' : /[feEgG]/.test(c) ? 'вещественное число (с точкой)' : c === 'c' ? 'один символ' : 'слово без пробелов');
    const parts = specs.map((x, i) => `${what(x[3], x[2])}${args[i] ? ' → ' + args[i] : ''}`);
    if (parts.length) return parts.join(', ');
  }
  if (/\b(getchar|getc|fgetc)\s*\(/.test(line)) return 'один символ';
  if (/\b(fgets|gets)\s*\(/.test(line)) return 'строка текста';
  return '';
}
