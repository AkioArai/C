// Командная строка терминала: как в настоящей консоли и отладчике gdb, но по-русски.
// runCommand(lab, строка) выполняет команду; commandNames() — имена для дополнения по Tab.
import { esc } from '../universe/explain.js';
import { shortVal } from '../universe/scene.js';

const CMDS = [
  ['run', 'запустить программу (run 5 3 — с вводом «5 3»)', ['./main', 'r']],
  ['step', 'один шаг, как F10', ['s', 'n', 'next']],
  ['continue', 'продолжить после паузы', ['c']],
  ['fast', 'выполнить сразу до конца, без анимации', ['instant']],
  ['back', 'шаг назад', []],
  ['stop', 'остановить программу', ['kill']],
  ['gcc', 'только скомпилировать и показать ошибки', ['make', 'check']],
  ['print', 'значение переменной: print x, p a[2]', ['p']],
  ['vars', 'все переменные текущей функции и внешние', ['info', 'locals']],
  ['bt', 'стек вызовов: кто кого вызвал (удобно для рекурсии)', ['where', 'backtrace']],
  ['trace', 'таблица трассировки рекурсии: спуск и возврат', []],
  ['input', 'задать ввод заранее: input 5 3 (без слов — очистить)', []],
  ['fix', 'применить все готовые исправления', []],
  ['fmt', 'выровнять отступы в коде', ['format']],
  ['focus', 'режим фокуса: focus code | universe | explain | term | all', []],
  ['clear', 'очистить терминал (Ctrl+L)', ['cls']],
  ['history', 'список введённых команд', []],
  ['help', 'список команд', ['?']],
];
const ALIAS = new Map();
for (const [name, , al] of CMDS) { ALIAS.set(name, name); for (const a of al) ALIAS.set(a, name); }
const FOCUS = { all: 'all', 'всё': 'all', code: 'code', 'код': 'code', universe: 'universe', uni: 'universe', 'вселенная': 'universe', explain: 'explain', 'разбор': 'explain', term: 'term', 'терминал': 'term' };

export function commandNames(v = '') {
  const [head, ...rest] = v.split(/\s+/);
  if (rest.length && ALIAS.get(head) === 'focus') return Object.keys(FOCUS).filter(k => /^[a-z]/.test(k)).map(k => `${head} ${k}`);
  return [...ALIAS.keys()].filter(k => k !== '?');
}

/** Расстояние Левенштейна — для «возможно, вы имели в виду». */
function lev(a, b) {
  const d = Array.from({ length: a.length + 1 }, (_, i) => [i]);
  for (let j = 1; j <= b.length; j++) d[0][j] = j;
  for (let i = 1; i <= a.length; i++) for (let j = 1; j <= b.length; j++)
    d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
  return d[a.length][b.length];
}

function objValue(o) {
  if (!o) return '';
  if (o.shape === 'scalar') { const c = o.cells[0]; return c?.init ? String(c.display) : '? (мусор: значение не задано)'; }
  if (o.str != null) return JSON.stringify(o.str);
  const vals = o.cells.slice(0, 16).map(c => (c.init ? shortVal(c.display) : '?'));
  return `{ ${vals.join(', ')}${o.cells.length > 16 ? ', …' : ''} }`;
}

export function runCommand(lab, raw) {
  const con = lab.console, sc = lab.scene;
  const out = (html, cls = 'muted') => con.line(html, cls);
  const [word, ...args] = raw.trim().split(/\s+/);
  let name = ALIAS.get(word);
  if (!name && /^\.\/\w+/.test(word)) name = 'run';
  if (!name && word === 'echo') {
    // echo "5 3" | ./main — ввод через конвейер, как в настоящем терминале
    const m = raw.match(/^echo\s+(?:"([^"]*)"|'([^']*)'|(.*?))\s*\|\s*\.\/\w+\s*$/);
    if (m) { lab.stdinEl.value = (m[1] ?? m[2] ?? m[3] ?? '').replace(/\\n/g, '\n'); lab.runFromCmd('anim'); return; }
  }
  if (!name) {
    const names = [...ALIAS.keys(), 'echo'];
    const pre = names.filter(k => k.length > 1 && k.startsWith(word.toLowerCase()));
    const best = pre.length ? [pre[0], 0] : names.map(k => [k, lev(word.toLowerCase(), k)]).sort((a, b) => a[1] - b[1] || b[0].length - a[0].length)[0];
    out(`команда не найдена: <b>${esc(word)}</b>${best && best[1] <= 2 ? ` — может быть, <a class="lnk" data-cmdrun="${esc(best[0] === 'echo' ? 'help' : best[0])}">${esc(best[0])}</a>?` : ''} · список команд: <a class="lnk" data-cmdrun="help">help</a>`, 'fail');
    return;
  }
  const live = lab.state === 'paused' || lab.state === 'input' || lab.state === 'running' || lab.state === 'done' || lab.state === 'error';
  switch (name) {
    case 'help': {
      out(`<table class="tc-help">${CMDS.map(([n, d, al]) => `<tr><td><a class="lnk" data-cmdrun="${n}">${n}</a>${al.length ? ` <span class="muted">${al.map(esc).join(' ')}</span>` : ''}</td><td>${esc(d)}</td></tr>`).join('')}</table>`, '');
      out('Tab — дополнить команду · ↑ ↓ — прошлые команды · Ctrl+L — очистить · ввод программе: echo "5 3" | ./main', 'muted');
      break;
    }
    case 'clear': con.clear(); break;
    case 'history': out(con.cmdHist.slice(-20).map((c, i, a) => `<span class="muted">${con.cmdHist.length - a.length + i + 1}</span> ${esc(c)}`).join('<br>') || 'история пуста'); break;
    case 'run': {
      const input = word === 'run' || word === 'r' ? args.join(' ') : args.filter(a => a !== '<').join(' ');
      if (input) { lab.stdinEl.value = input; out(`ввод для программы: «${esc(input)}» — он же записан в поле «Входные данные заранее»`); }
      if (lab.state === 'paused') { lab.resume(); break; }
      lab.runFromCmd('anim');
      break;
    }
    case 'fast': lab.runFromCmd('instant'); break;
    case 'step': lab.fromCmd = true; lab.stepOnce(); lab.fromCmd = false; break;
    case 'continue': if (lab.state === 'paused') lab.resume(); else out('программа не на паузе — запустите её: run'); break;
    case 'back': if (lab.canStepBack()) lab.stepBack(); else out('назад идти некуда: сначала сделайте несколько шагов (step)'); break;
    case 'stop': if (['running', 'paused', 'input'].includes(lab.state)) lab.stop(); else out('программа и так не выполняется'); break;
    case 'gcc': lab.compileOnly(); break;
    case 'fix': lab.fixEverything(); break;
    case 'fmt': lab.formatCode(); out('отступы выровнены · Ctrl+Z — отменить'); break;
    case 'input': lab.stdinEl.value = args.join(' '); out(args.length ? `ввод задан заранее: «${esc(args.join(' '))}»` : 'ввод заранее очищен — программа будет спрашивать в терминале'); break;
    case 'focus': {
      const f = FOCUS[(args[0] || 'all').toLowerCase()];
      if (!f) { out('режимы: all, code, universe, explain, term', 'fail'); break; }
      lab.setFocus(f === lab.layoutFocus?.() ? 'all' : f);
      break;
    }
    case 'print': {
      if (!live || !sc.frames.size) { out('переменных пока нет — сначала запустите программу по шагам: step', 'fail'); break; }
      const expr = args.join('');
      const m = expr.match(/^([A-Za-z_]\w*)(?:\[(\d+)\])?$/);
      if (!m) { out('укажите имя переменной: print x или print a[2]', 'fail'); break; }
      const o = findVar(sc, m[1]);
      if (!o) { out(`«${esc(m[1])}» не видна в функции ${esc(sc.frames.get(sc.current)?.func || 'main')}`, 'fail'); break; }
      if (m[2] != null) {
        const c = o.cells[+m[2]];
        out(c ? `<b>${esc(m[1])}[${m[2]}]</b> = ${esc(c.init ? c.display : '? (мусор)')}` : `индекс ${m[2]} за пределами ${esc(m[1])} (элементов: ${o.cells.length})`, c ? 'okl' : 'fail');
      } else out(`<b>${esc(o.name)}</b> = ${esc(objValue(o))} <span class="muted">${esc(o.typeName || '')}</span>`, 'okl');
      break;
    }
    case 'vars': {
      if (!live || !sc.frames.size) { out('переменных пока нет — запустите программу: step или run', 'fail'); break; }
      const fr = sc.frames.get(sc.current) || [...sc.frames.values()].find(f => f.func === 'main');
      const rows = [];
      for (const id of fr?.vars || []) { const o = sc.objects.get(id); if (o && !o.dying) rows.push(`${esc(o.name)} = ${esc(objValue(o))} <span class="muted">${esc(o.typeName || '')}</span>`); }
      out(`<b>${esc(fr?.func || 'main')}()</b>: ${rows.length ? rows.join(' · ') : 'переменных нет'}`, '');
      const gl = [...sc.objects.values()].filter(o => o.frameId === 'global' && !o.dying);
      if (gl.length) out(`<b>внешние</b>: ${gl.map(o => `${esc(o.name)} = ${esc(objValue(o))}`).join(' · ')}`, '');
      break;
    }
    case 'bt': {
      if (!sc.frameStack.length) { out(live ? 'стек пуст: программа завершилась' : 'стек пуст: программа не запущена', 'muted'); break; }
      const st = [...sc.frameStack].reverse().map((id, i) => {
        const f = sc.frames.get(id);
        const args = (f.args || []).map(a => `${a.name}=${shortVal(a.display)}`).join(', ');
        return `<span class="muted">#${i}</span> <b>${esc(f.func)}</b>(${esc(args)}) <a class="lnk" data-line="${f.curLine}">строка ${f.curLine}</a>${f.recLevel > 1 ? ` <span class="muted">уровень рекурсии ${f.recLevel}</span>` : ''}`;
      });
      out(st.join('<br>'), '');
      break;
    }
    case 'trace': {
      const fn = [...sc.recFuncs].pop();
      const tr = fn && sc.recTrace.get(fn);
      if (!tr) { out('рекурсии пока не было: таблица появится, когда функция вызовет сама себя', 'muted'); break; }
      out(`<table class="tc-help"><tr><th>уровень</th><th>спуск</th><th>возврат</th></tr>${tr.rows.slice(-30).map(r => `<tr><td>${r.level}</td><td>${esc(fn)}(${esc(r.args)})</td><td>${r.ret != null ? esc(shortVal(r.ret)) : '<span class="muted">ждёт…</span>'}</td></tr>`).join('')}</table>`, '');
      break;
    }
  }
}

function findVar(sc, name) {
  const fr = sc.frames.get(sc.current) || [...sc.frames.values()].find(f => f.func === 'main');
  for (const id of [...(fr?.vars || [])].reverse()) { const o = sc.objects.get(id); if (o && o.name === name && !o.dying) return o; }
  return [...sc.objects.values()].find(o => o.frameId === 'global' && o.name === name && !o.dying) || null;
}
