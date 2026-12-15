// Проверка разборов ЛР и СР: этапы компилируются и работают, «ошибки» применяются и меняют вывод.
import { WORKS, WORK_GROUPS, applyMistake, checkRules } from '../js/content/works.js';
import { TASKS } from '../js/content/tasks.js';
import { runToEnd } from '../js/compiler/index.js';

let pass = 0, fail = 0;
const sandbox = (t, code) => (t?.offline?.demo || []).reduce((c, [from, to]) => c.replace(from, to), code);
const bad = (m) => { fail++; console.log('FAIL', m); };
const ids = new Set(WORK_GROUPS.flatMap(g => g.ids));
for (const w of WORKS) {
  const t = TASKS.find(x => x.id === w.task);
  if (!t) { bad(`${w.id}: нет задачи ${w.task}`); continue; }
  if (!ids.has(w.id)) bad(`${w.id}: не входит ни в одну группу`);
  const input = (w.input ?? t.tests[0]) + '\n';
  const ref = runToEnd(sandbox(t, t.solution), input, { stepLimit: 5e6 });
  if (ref.error || ref.compileError) { bad(`${w.id}: эталон не работает`); continue; }
  for (const r of checkRules(w, t, t.solution)) if (!r.ok) bad(`${w.id}: эталон нарушает требование «${r.msg}»`); else pass++;
  if (!w.stages?.length || w.stages[w.stages.length - 1].code !== null) bad(`${w.id}: последний этап должен быть эталоном (code: null)`);
  w.stages.forEach((st, i) => {
    if (st.code === null) return;
    const r = runToEnd(sandbox(t, st.code), input, { stepLimit: 5e6 });
    if (r.compileError) bad(`${w.id} этап ${i + 1}: ${r.diagnostics.filter(d => d.severity === 'error').map(d => d.line + ': ' + d.message).join('; ')}`);
    else if (r.error) bad(`${w.id} этап ${i + 1}: ${r.error.message}`);
    else pass++;
  });
  for (const m of w.mistakes || []) {
    const n = t.solution.split(m.from).length - 1;
    if (n !== 1) { bad(`${w.id} ошибка «${m.t}»: фрагмент найден ${n} раз`); continue; }
    const src = applyMistake(t.solution, m);
    const inp = (m.input ?? w.input ?? t.tests[0]) + '\n';
    const good = runToEnd(sandbox(t, t.solution), inp, { stepLimit: 5e6 }).output;
    const r = runToEnd(sandbox(t, src), inp, { stepLimit: 2e6 });
    if (r.compileError) { bad(`${w.id} ошибка «${m.t}» не компилируется: ${r.diagnostics.filter(d => d.severity === 'error').map(d => d.message).join('; ')}`); continue; }
    const same = r.output === good && !r.error;
    if (same && !m.same) bad(`${w.id} ошибка «${m.t}»: вывод совпал с эталоном (нужен другой input или same: true)`);
    else if (!same && m.same) bad(`${w.id} ошибка «${m.t}»: помечена same, но вывод другой`);
    else pass++;
  }
}
console.log(`works: ${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
