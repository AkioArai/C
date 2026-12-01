// Побочные эффекты (тема 9): порядок вычисления операндов и аргументов в C не определён.
// 1) переменная меняется в одном аргументе (++n) и используется в другом — как -Wsequence-point у gcc;
// 2) две функции в одном выражении, и одна меняет внешнюю переменную, которую использует другая.

const SKIP = new Set(['type', 'id', 'line', 'col', 'start', 'end', 'ret', 'ftype', 'calleeNode', 'nameTok', 'opLine', 'opCol', 'paren']);
// операции, у которых порядок вычисления определён (точка следования между операндами)
const SEQUENCED = new Set(['&&', '||', ',']);

function children(n) {
  const out = [];
  for (const k in n) {
    if (SKIP.has(k)) continue;
    const v = n[k];
    if (!v || typeof v !== 'object') continue;
    if (k === 'decls') { for (const d of v) if (d.init) out.push(d.init); continue; }
    if (Array.isArray(v)) { for (const x of v) if (x && typeof x.type === 'string') out.push(x); }
    else if (typeof v.type === 'string') out.push(v);
  }
  return out;
}

function walk(n, fn) {
  if (!n) return;
  fn(n);
  for (const c of children(n)) walk(c, fn);
}

/** Имена, которые выражение меняет и читает, и пользовательские функции, которые оно вызывает.
 *  read — только «чистые» чтения: x в x++ или в x = … не считается чтением. */
function usage(e, funcs) {
  const mod = new Map(), read = new Set(), calls = new Set();
  const skip = new Set();
  walk(e, (n) => {
    if (n.type === 'Update' && n.arg?.type === 'Ident') { mod.set(n.arg.name, n); skip.add(n.arg); }
    else if (n.type === 'Assign' && n.target?.type === 'Ident') { mod.set(n.target.name, n); skip.add(n.target); if (n.op !== '=') n._rmw = true; }
    else if (n.type === 'Ident' && !skip.has(n)) read.add(n.name);
    else if (n.type === 'Call' && n.callee && funcs.has(n.callee)) calls.add(n.callee);
  });
  return { mod, read, calls };
}

export function checkSideEffects(prog, add, srcOf) {
  const globals = new Set();
  for (const g of prog.globals || []) for (const d of g.decls || []) if (d.name) globals.add(d.name);
  const defs = new Map();
  for (const f of prog.funcs) if (f.type === 'FuncDef') defs.set(f.name, f);

  // какие внешние переменные функция меняет и читает (с учётом вложенных вызовов)
  const fx = new Map();
  for (const [name, f] of defs) {
    const locals = new Set(f.params.map(p => p.name));
    walk(f.body, (n) => { if (n.type === 'Decl') for (const d of n.decls) locals.add(d.name); });
    const u = usage(f.body, defs);
    const isG = (x) => globals.has(x) && !locals.has(x);
    fx.set(name, { w: new Set([...u.mod.keys()].filter(isG)), r: new Set([...u.read].filter(isG)), calls: u.calls });
  }
  for (let changed = true, guard = 0; changed && guard < 20; guard++) {
    changed = false;
    for (const e of fx.values()) for (const c of e.calls) {
      const o = fx.get(c);
      if (!o) continue;
      for (const x of o.w) if (!e.w.has(x)) { e.w.add(x); changed = true; }
      for (const x of o.r) if (!e.r.has(x)) { e.r.add(x); changed = true; }
    }
  }

  const said = new Set();
  function check(node, parts, what) {
    if (parts.length < 2) return;
    const us = parts.map(p => usage(p, defs));
    for (let i = 0; i < us.length; i++) for (let j = 0; j < us.length; j++) {
      if (i === j) continue;
      // 1) ++n в одном операнде и n в другом
      for (const [name, at] of us[i].mod) {
        if (!us[j].read.has(name) && !us[j].mod.has(name)) continue;
        const key = 'v' + node.line + name;
        if (said.has(key)) continue;
        said.add(key);
        add('warning', `порядок вычисления не определён: «${name}» меняется в «${srcOf(at)}» и используется в другом ${what === 'аргумент' ? 'аргументе' : 'операнде'}`, node,
          `В C не определено, какой ${what} вычисляется первым, поэтому результат зависит от компилятора (побочный эффект). Измените «${name}» отдельной строкой до этого выражения.`, 'seq-point');
      }
      // 2) функции и внешние переменные
      for (const fi of us[i].calls) {
        const wi = fx.get(fi)?.w;
        if (!wi || !wi.size) continue;
        const other = new Set([...us[j].read].filter(x => globals.has(x)));
        let fj = null;
        for (const c of us[j].calls) { const e = fx.get(c); if (e) { for (const x of e.r) other.add(x); if (e.r.size) fj = fj || c; } }
        const hit = [...wi].find(x => other.has(x));
        if (!hit) continue;
        const key = 'f' + node.line + fi;
        if (said.has(key)) continue;
        said.add(key);
        add('warning', `результат зависит от порядка вызова: ${fi}() меняет внешнюю переменную «${hit}», а ${fj ? fj + '()' : 'другой ' + what} её использует`, node,
          `Порядок вычисления ${what === 'аргумент' ? 'аргументов функции' : 'операндов'} в C не определён — это побочный эффект. Вызовите функции по очереди отдельными операторами: s1 = ${fi}(); s2 = ...; s = s1 + s2;`, 'side-effect');
      }
    }
  }

  for (const f of defs.values()) walk(f.body, (n) => {
    if (n.type === 'Call' && n.args?.length > 1) check(n, n.args, 'аргумент');
    else if (n.type === 'Binary' && !SEQUENCED.has(n.op)) check(n, [n.left, n.right], 'операнд');
  });
}
