// Отрисовка вселенной на canvas: строгая сетка панелей и мини-таблиц.
// Управление: перетаскивание — перемещение, колесо/щипок — масштаб, касание — выбор.
import { G, colorForType, shortVal } from './scene.js';
import { settings } from '../ui/settings.js';

const TAU = Math.PI * 2;
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const ease = (t) => (t < 0.5 ? 2 * t * t : 1 - Math.pow(-2 * t + 2, 2) / 2);
const MONO = '"JetBrains Mono", ui-monospace, Menlo, Consolas, monospace';
const SANS = 'Onest, Inter, system-ui, -apple-system, "Segoe UI", Roboto, sans-serif';

export const C = {
  bg: '#0d0e10', panel: '#121418', panel2: '#181b20', card: '#181b20', line: '#282c33', line2: '#3a404a', line3: '#4d5460',
  faint: '#4c525c', muted: '#7f8792', text: '#eceef1', text2: '#b9bec7',
  accent: '#4f8cff', accent2: '#ffb224', yellow: '#f5c542', green: '#3fcf8e', red: '#ff5d5d', amber: '#ff9447', blue: '#4f8cff', violet: '#b08cff',
  screen: '#07080a', code: '#0f1013', cell: '#20242a', zebra: 'rgba(255,255,255,0.025)', ptr: '#e879c6', star: '160,170,185', screenText: '#eceef1',
};

function alpha(hex, a) {
  const n = parseInt(hex.slice(1), 16);
  return `rgba(${(n >> 16) & 255},${(n >> 8) & 255},${n & 255},${a})`;
}

export class Renderer {
  constructor(canvas, scene, opts = {}) {
    this.cv = canvas;
    this.ctx = canvas.getContext('2d');
    // строгий стиль: на поле памяти нет окружностей и скруглений — точки и кольца рисуются квадратами
    const cx = this.ctx;
    cx.arc = (x, y, r) => cx.rect(x - r, y - r, r * 2, r * 2);
    cx.roundRect = (x, y, w, h) => cx.rect(x, y, w, h);
    this.scene = scene;
    this.opts = opts;
    this.cam = { x: 400, y: 200, zoom: 0.8 };
    this.target = null;
    this.follow = true;
    this.lastUser = 0;
    this.pointers = new Map();
    this.mouse = null;
    this.hover = null;
    this.insets = { top: 0, bottom: 0, right: 56 };
    this.bindInput();
    this.ro = new ResizeObserver(() => this.resize());
    this.ro.observe(canvas.parentElement);
    this.resize();
    this.fitHome(true);
    const loop = (t) => { this.frame(t); this.raf = requestAnimationFrame(loop); };
    this.raf = requestAnimationFrame(loop);
  }

  resize() {
    const p = this.cv.parentElement.getBoundingClientRect();
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    this.W = Math.max(50, p.width);
    this.H = Math.max(50, p.height);
    this.cv.width = Math.round(this.W * dpr);
    this.cv.height = Math.round(this.H * dpr);
    this.cv.style.width = this.W + 'px';
    this.cv.style.height = this.H + 'px';
    this.dpr = dpr;
  }

  setInsets(ins) { this.insets = { ...this.insets, ...ins }; }

  // ——— координаты ———
  toScreen(x, y) { return { x: (x - this.cam.x) * this.cam.zoom + this.W / 2, y: (y - this.cam.y) * this.cam.zoom + this.H / 2 }; }
  toWorld(sx, sy) { return { x: (sx - this.W / 2) / this.cam.zoom + this.cam.x, y: (sy - this.H / 2) / this.cam.zoom + this.cam.y }; }

  /** Камера на прямоугольник с учётом панелей сверху/снизу. */
  frameRect(x0, y0, x1, y1, maxZoom = 1.25) {
    const vh = Math.max(80, this.H - this.insets.top - this.insets.bottom);
    const vw = Math.max(80, this.W - this.insets.right);
    const zoom = clamp(Math.min(vw / (x1 - x0 + 30), vh / (y1 - y0 + 30)), 0.12, maxZoom);
    const cy = (y0 + y1) / 2 + ((this.insets.bottom - this.insets.top) / 2) / zoom;
    return { x: (x0 + x1) / 2 + (this.insets.right / 2) / zoom, y: cy, zoom };
  }

  flyTo(x, y, zoom) { this.target = { x, y, zoom: zoom ?? this.cam.zoom }; }

  fitHome(instant) {
    const L = this.scene.L || this.scene.layout((s) => s.length * 7);
    const x1 = (L.heap || L.files) ? G.sideX + G.sideW : G.colW;
    const y1 = Math.max(L.totalH || 300, L.sideH || 0, 300);
    const t = this.frameRect(this.scene.recFuncs?.size ? -90 : 0, 0, x1, y1, 1.1);
    if (instant) Object.assign(this.cam, t); else this.target = t;
  }

  /** Куда смотреть при слежении: активный кадр (и текущая строка, если кадр высокий). */
  followTarget() {
    const L = this.scene.L;
    if (!L) return null;
    const id = this.scene.focus;
    const box = id && L.frames.get(id);
    const vh = Math.max(80, this.H - this.insets.top - this.insets.bottom);
    const lm = this.scene.recFuncs?.size ? 60 : 0; // место слева для лестницы рекурсии
    const zoom = clamp((this.W - this.insets.right) / (G.colW + 30 + lm), 0.2, 1.25);
    if (!box) return this.frameRect(0, 0, G.colW, Math.max(L.totalH, 260), 1.1);
    const want = vh / zoom;
    let y0, y1;
    // ждём ввода или только что был ввод/вывод — показываем экран компьютера и текущую строку
    const io = this.scene.waitingInput || performance.now() - (this.scene.inputBuf.consumedAt || 0) < 1500;
    const ly0 = box.codeY + (box.fr.curLine - box.fr.span.start) * G.lineH;
    if (io && L.computer && ly0 + 40 - L.computer.y <= want * 1.6) {
      y0 = L.computer.y - 10; y1 = Math.max(ly0 + 40, Math.min(box.y + box.h, y0 + want));
    } else if (box.fr.func === 'main' && box.y + box.h < want * 0.95) { y0 = 0; y1 = box.y + box.h; }
    else if (box.h + 20 <= want) { y0 = box.y - 10; y1 = box.y + box.h; }
    else {
      // интересное: текущая строка, активная таблица цикла, последняя изменённая переменная
      const ly = box.codeY + (box.fr.curLine - box.fr.span.start) * G.lineH;
      let a = ly - 30, b = ly + 30;
      const tr = (box.traces || []).find(t => t.lp.active);
      if (tr) { a = Math.min(a, tr.y); b = Math.max(b, tr.y + tr.h); }
      if (b - a > want) { a = ly - 30; b = ly + 30; }
      const wc = L.cards.get(this.scene.lastWriteId);
      if (wc && wc.y >= box.y && wc.y < box.y + box.h) {
        const a2 = Math.min(a, wc.y), b2 = Math.max(b, wc.y + Math.min(wc.h, 160));
        if (b2 - a2 <= want) { a = a2; b = b2; }
      }
      const mid = (a + b) / 2;
      y0 = clamp(mid - want / 2, box.y - 10, Math.max(box.y - 10, box.y + box.h - want)); y1 = y0 + want;
    }
    const cy = (y0 + y1) / 2 + ((this.insets.bottom - this.insets.top) / 2) / zoom;
    const z = Math.min(zoom, vh / (y1 - y0 + 20));
    const zz = clamp(z, 0.2, 1.25);
    return { x: G.colW / 2 - lm / 2 + (this.insets.right / 2) / zz, y: cy, zoom: zz };
  }

  focusRect(r, zoom) {
    if (!r) return;
    const t = this.frameRect(r.x - 20, r.y - 20, r.x + r.w + 20, r.y + r.h + 20, zoom ?? 1.3);
    this.target = t;
    this.lastUser = performance.now();
  }

  zoomBy(f, sx = this.W / 2, sy = this.H / 2) {
    const before = this.toWorld(sx, sy);
    this.cam.zoom = clamp(this.cam.zoom * f, 0.1, 3);
    const after = this.toWorld(sx, sy);
    this.cam.x += before.x - after.x;
    this.cam.y += before.y - after.y;
    this.target = null;
  }

  // ——— ввод ———
  bindInput() {
    const cv = this.cv;
    cv.style.touchAction = 'none';
    let moved = 0, pinch = null;
    cv.addEventListener('pointerdown', (e) => {
      cv.setPointerCapture(e.pointerId);
      this.pointers.set(e.pointerId, { x: e.offsetX, y: e.offsetY });
      moved = 0;
      if (this.pointers.size === 2) {
        const [a, b] = [...this.pointers.values()];
        pinch = { d: Math.hypot(a.x - b.x, a.y - b.y), z: this.cam.zoom };
      }
    });
    cv.addEventListener('pointermove', (e) => {
      this.mouse = { x: e.offsetX, y: e.offsetY };
      const p = this.pointers.get(e.pointerId);
      if (!p) { this.updateHover(); return; }
      const dx = e.offsetX - p.x, dy = e.offsetY - p.y;
      p.x = e.offsetX; p.y = e.offsetY;
      if (this.pointers.size === 1) {
        moved += Math.abs(dx) + Math.abs(dy);
        if (moved > 4) {
          this.cam.x -= dx / this.cam.zoom;
          this.cam.y -= dy / this.cam.zoom;
          this.target = null;
          this.lastUser = performance.now();
        }
      } else if (this.pointers.size === 2 && pinch) {
        const [a, b] = [...this.pointers.values()];
        const d = Math.hypot(a.x - b.x, a.y - b.y);
        this.zoomBy((pinch.z * (d / pinch.d)) / this.cam.zoom, (a.x + b.x) / 2, (a.y + b.y) / 2);
        moved = 100;
        this.lastUser = performance.now();
      }
    });
    const up = (e) => {
      const had = this.pointers.has(e.pointerId);
      this.pointers.delete(e.pointerId);
      if (this.pointers.size < 2) pinch = null;
      if (had && moved <= 6 && e.type === 'pointerup') {
        const hit = this.hitTest(e.offsetX, e.offsetY);
        this.scene.selected = hit?.key || null;
        this.opts.onSelect?.(hit);
      }
    };
    cv.addEventListener('pointerup', up);
    cv.addEventListener('pointercancel', up);
    cv.addEventListener('pointerleave', () => { this.mouse = null; this.hover = null; });
    cv.addEventListener('wheel', (e) => {
      e.preventDefault();
      this.zoomBy(Math.exp(-e.deltaY * 0.0015), e.offsetX, e.offsetY);
      this.lastUser = performance.now();
    }, { passive: false });
  }

  updateHover() {
    if (!this.mouse) return;
    const h = this.hitTest(this.mouse.x, this.mouse.y);
    this.hover = h?.key || null;
    this.hoverHit = h;
    this.cv.style.cursor = h ? 'pointer' : 'grab';
  }

  hitTest(sx, sy) {
    const L = this.scene.L;
    if (!L) return null;
    const w = this.toWorld(sx, sy);
    const inR = (r) => r && w.x >= r.x && w.x <= r.x + r.w && w.y >= r.y && w.y <= r.y + r.h;
    for (const [id, c] of L.cards) if (inR(c)) return { kind: 'var', key: 'obj:' + id, o: c.o, rect: c };
    for (const [id, b] of L.frames) {
      for (const t of b.traces) if (inR(t)) return { kind: 'loop', key: `loop:${id}:${t.lp.nodeId}`, lp: t.lp, fr: b.fr, rect: t };
      const code = { x: b.codeX, y: b.codeY, w: b.codeW, h: (b.fr.span.end - b.fr.span.start + 1) * G.lineH };
      if (inR(code)) {
        const line = b.fr.span.start + Math.floor((w.y - code.y) / G.lineH);
        return { kind: 'line', key: `line:${id}:${line}`, fr: b.fr, line, rect: b };
      }
      if (inR(b)) return { kind: 'frame', key: 'frame:' + id, fr: b.fr, rect: b };
    }
    if (inR(L.computer)) return { kind: 'computer', key: 'computer', rect: L.computer };
    if (L.globals && inR(L.globals)) return { kind: 'globals', key: 'globals', rect: L.globals };
    if (L.heap && inR(L.heap)) return { kind: 'heap', key: 'heap', rect: L.heap };
    if (L.files && inR(L.files)) return { kind: 'files', key: 'files', rect: L.files };
    return null;
  }

  // ——— кадр ———
  frame(t) {
    const sc = this.scene;
    sc.tick(t);
    this.t = t;
    this.ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    this.ctx.font = `12px ${MONO}`;
    sc.layout(() => 0);
    if (this.follow && !this.target && t - this.lastUser > 3500 && this.pointers.size === 0) {
      const ft = this.followTarget();
      if (ft && (Math.abs(ft.x - this.cam.x) > 2 || Math.abs(ft.y - this.cam.y) > 2 || Math.abs(ft.zoom - this.cam.zoom) > 0.01)) this.target = ft;
    }
    if (this.target) {
      const k = 0.12;
      this.cam.x += (this.target.x - this.cam.x) * k;
      this.cam.y += (this.target.y - this.cam.y) * k;
      this.cam.zoom += (this.target.zoom - this.cam.zoom) * k;
      if (Math.abs(this.target.x - this.cam.x) < 0.5 && Math.abs(this.target.y - this.cam.y) < 0.5 && Math.abs(this.target.zoom - this.cam.zoom) < 0.001) this.target = null;
    }
    this.draw();
    this.opts.onFrame?.(this);
  }

  draw() {
    const { ctx, W, H } = this;
    ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    ctx.fillStyle = C.bg;
    ctx.fillRect(0, 0, W, H);
    // чертёжная сетка: точки привязаны к полю и двигаются вместе с камерой
    const gs = 40 * this.cam.zoom;
    if (gs >= 14) {
      const ox = ((W / 2 - this.cam.x * this.cam.zoom) % gs + gs) % gs, oy = ((H / 2 - this.cam.y * this.cam.zoom) % gs + gs) % gs;
      ctx.fillStyle = `rgba(${C.star},0.16)`;
      for (let x = ox; x < W; x += gs) for (let y = oy; y < H; y += gs) ctx.fillRect(Math.round(x), Math.round(y), 1, 1);
    }
    ctx.save();
    ctx.translate(W / 2, H / 2);
    ctx.scale(this.cam.zoom, this.cam.zoom);
    ctx.translate(-this.cam.x, -this.cam.y);
    const L = this.scene.L;
    this.lod = this.cam.zoom < 0.33 ? 0 : 1;
    this.drawComputer(L.computer);
    if (L.globals) this.drawPanel(L.globals, 'глобальные переменные', 'видны во всех функциях, живут всю программу');
    for (const b of L.frames.values()) this.drawFrame(b);
    this.drawCallChain(L);
    this.drawRecLadder(L);
    if (L.heap) this.drawPanel(L.heap, 'куча (heap)', 'память из malloc — живёт до free');
    if (L.files) this.drawFiles(L.files);
    for (const c of L.cards.values()) this.drawCard(c);
    this.drawPointers(L);
    this.drawSwap(L);
    this.drawGlobalLinks(L);
    for (const a of this.scene.anims) this.drawAnim(a, L);
    ctx.restore();
    // поверх поля, в углу экрана: таблица трассировки рекурсии — видна, куда бы ни смотрела камера
    this.drawRecHud();
  }

  // ——— текст ———
  px(n) { return this.hud ? n : n / this.cam.zoom; }
  font(size, weight = 400, mono = true) { this.ctx.font = `${weight} ${size}px ${mono ? MONO : SANS}`; }
  fit(str, maxW) {
    str = String(str ?? '');
    const ctx = this.ctx;
    if (ctx.measureText(str).width <= maxW) return str;
    let lo = 0, hi = str.length;
    while (lo < hi) { const mid = (lo + hi + 1) >> 1; if (ctx.measureText(str.slice(0, mid) + '…').width <= maxW) lo = mid; else hi = mid - 1; }
    return str.slice(0, lo) + '…';
  }
  text(str, x, y, { size = 12, color = C.text, weight = 400, mono = true, align = 'left', base = 'middle', maxW = Infinity } = {}) {
    if (size * this.cam.zoom < 4) return 0;
    const ctx = this.ctx;
    this.font(size, weight, mono);
    ctx.textAlign = align;
    ctx.textBaseline = base;
    const s = maxW < Infinity ? this.fit(str, maxW) : String(str);
    ctx.fillStyle = color;
    ctx.fillText(s, x, y);
    return ctx.measureText(s).width;
  }
  rect(x, y, w, h, { fill, stroke, lw = 1, r = 4 } = {}) {
    const ctx = this.ctx;
    ctx.beginPath();
    ctx.rect(x, y, w, h);
    if (fill) { ctx.fillStyle = fill; ctx.fill(); }
    if (stroke) { ctx.strokeStyle = stroke; ctx.lineWidth = this.px(lw); ctx.stroke(); }
  }
  flashA(at, ms = 900) { return clamp(1 - (this.t - (at || 0)) / ms, 0, 1); }

  // ——— компьютер: экран и буфер ввода ———
  drawComputer(r) {
    const sc = this.scene;
    const sel = sc.selected === 'computer';
    this.rect(r.x, r.y, r.w, r.h, { fill: C.panel, stroke: sel ? C.text2 : C.line, r: 8 });
    this.text('компьютер', r.x + 14, r.y + 20, { size: 12, color: C.text2, weight: 500, mono: false });
    const status = sc.waitingInput ? 'ждёт ввода с клавиатуры' : sc.finished ? `программа завершилась (код ${sc.finished.code})` : sc.frameStack.length ? 'выполняет программу' : 'готов';
    this.text(status, r.x + r.w - 14, r.y + 20, { size: 11, color: sc.waitingInput ? C.yellow : sc.finished ? C.green : C.text2, align: 'right', mono: false });
    // экран
    const sx = r.x + 14, sy = r.y + 36, sw = 486, sh = r.screenLines * 20 + 30;
    this.rect(sx, sy, sw, sh, { fill: C.screen, r: 5 });
    this.text('экран', sx + 10, sy + 12, { size: 9.5, color: C.faint, mono: false });
    const scr = sc.screen;
    const n = r.screenLines;
    const first = Math.max(0, scr.lines.length - n);
    const fresh = this.flashA(scr.lastAt, 1200);
    // печатная машинка: сколько символов уже «напечатано»
    const tp = scr.typeDur ? clamp((this.t - scr.typeAt) / scr.typeDur, 0, 1) : 1;
    const visible = tp < 1 ? Math.floor(scr.typeFrom + (scr.typeTo - scr.typeFrom) * tp) : Infinity;
    for (let i = 0; i < n && first + i < scr.lines.length; i++) {
      const li = first + i;
      const ly = sy + 32 + i * 20;
      const start = scr.starts?.[li] ?? 0;
      if (start > visible) break;
      const full = scr.lines[li];
      const line = visible === Infinity ? full : full.slice(0, Math.max(0, visible - start));
      const typing = line.length < full.length || (visible !== Infinity && start + full.length + 1 > visible);
      this.font(13);
      const shown = this.fit(line, sw - 60);
      const w = this.text(shown, sx + 12, ly, { size: 13, color: C.screenText });
      const isLast = li === scr.lines.length - 1 || typing;
      if (scr.ended[li] && !typing) this.text('↵', sx + 16 + w, ly, { size: 12, color: alpha(C.accent, 0.55) });
      if (isLast) {
        const blink = typing || Math.floor(this.t / 530) % 2 === 0;
        if (blink || sc.waitingInput) this.rect(sx + 14 + w, ly - 8, 8, 16, { fill: sc.waitingInput ? C.yellow : alpha(C.accent, 0.8), r: 1 });
        if (typing) break;
      }
    }
    if (fresh > 0 && scr.fresh) {
      const t = scr.fresh.replace(/\n/g, '↵');
      this.text(`+ ${t}`, sx + sw - 12, sy + 12, { size: 10, color: alpha(C.green, fresh), align: 'right', maxW: sw - 120 });
    }
    // буфер ввода
    const bx = sx + sw + 12, bw = r.x + r.w - 14 - bx, bh = 92;
    this.rect(bx, sy, bw, bh, { fill: C.screen, stroke: sc.waitingInput ? alpha(C.yellow, 0.7) : undefined, r: 5 });
    this.text('буфер клавиатуры', bx + 10, sy + 12, { size: 9.5, color: C.faint, mono: false });
    const cw = 16, perRow = Math.floor((bw - 20) / cw);
    const recent = sc.inputBuf.recent || '';
    const rest = sc.inputBuf.text || '';
    const rf = this.flashA(sc.inputBuf.consumedAt, 1500);
    const chars = [...(rf > 0 ? recent : '')].map(ch => ({ ch, used: true })).concat([...rest].map(ch => ({ ch, used: false })));
    if (!chars.length) this.text(sc.waitingInput ? 'введите значение в терминале…' : 'пусто', bx + 10, sy + 40, { size: 10.5, color: sc.waitingInput ? C.yellow : C.faint, mono: false });
    const live = settings.get('run.anims') !== false;
    const nUsed = rf > 0 ? [...recent].length : 0;
    const since = this.t - (sc.inputBuf.consumedAt || 0);
    const eatEnd = nUsed * 70 + 380;
    chars.slice(0, perRow * 3).forEach((c, i) => {
      let slot = i, dy = 0, fade = 1;
      if (live && nUsed) {
        if (c.used) {
          // съеденные символы по очереди взлетают и тают — их забрал scanf
          const k = clamp((since - i * 70) / 380, 0, 1);
          dy = -16 * ease(k); fade = 1 - k;
          if (fade <= 0) return;
        } else {
          // оставшиеся съезжают влево на освободившееся место
          const k = ease(clamp((since - eatEnd + 200) / 380, 0, 1));
          slot = i - nUsed * k;
        }
      }
      const x = bx + 10 + (slot % perRow) * cw, y = sy + 26 + Math.floor(Math.max(0, Math.round(slot * 1000) / 1000) / perRow) * 20 + dy;
      if (fade < 1) { this.ctx.save(); this.ctx.globalAlpha *= fade; }
      this.rect(x, y, cw - 2, 18, { fill: c.used ? alpha(C.yellow, 0.15 * rf) : 'transparent', stroke: c.used ? alpha(C.yellow, 0.5 * rf + 0.1) : C.line2, r: 2 });
      const g = c.ch === '\n' ? '↵' : c.ch === ' ' ? '·' : c.ch;
      this.text(g, x + (cw - 2) / 2, y + 9, { size: 11, color: c.used ? alpha(C.yellow, 0.4 + 0.6 * rf) : c.ch === '\n' || c.ch === ' ' ? C.faint : C.screenText, align: 'center' });
      if (fade < 1) this.ctx.restore();
    });
    // ждёт ввода: буфер мягко светится, стрелка подсказывает, куда печатать
    if (sc.waitingInput && live) {
      const ph = (Math.sin(this.t / 260) + 1) / 2;
      this.rect(bx - 3, sy - 3, bw + 6, bh + 6, { stroke: alpha(C.yellow, 0.25 + 0.45 * ph), lw: 2, r: 7 });
      const ay = sy + bh + 8 + ph * 6;
      this.text('↓ введите в терминале и нажмите Enter', bx + bw / 2, ay + 8, { size: 10.5, weight: 600, color: C.yellow, align: 'center', mono: false });
    }
    // программа завершилась: штамп с кодом возврата
    const fin = sc.finished || (sc.crashed ? { code: null, at: sc.crashed.at } : null);
    if (fin && live) {
      const age = this.t - (fin.at || 0);
      if (age >= 0) {
        const ok = fin.code === 0;
        const col = fin.code == null ? C.red : ok ? C.green : C.orange || C.amber;
        const k = clamp(age / 420, 0, 1), s = 1 + (1 - ease(k)) * 0.8;
        const cx = sx + sw - 64, cy = sy + sh - 26;
        const ctx = this.ctx;
        ctx.save();
        ctx.globalAlpha *= Math.min(1, k * 2) * (age > 6000 ? Math.max(0.35, 1 - (age - 6000) / 2000) : 1);
        ctx.translate(cx, cy); ctx.rotate(-0.12 * (1 - ease(k)) - 0.06); ctx.scale(s, s);
        ctx.strokeStyle = col; ctx.lineWidth = this.px(2);
        this.rect(-52, -15, 104, 30, { stroke: col, lw: 2, r: 6 });
        this.text(fin.code == null ? '✗ ошибка' : ok ? '✓ код 0' : `✗ код ${fin.code}`, 0, 0, { size: 13, weight: 700, color: col, align: 'center' });
        ctx.restore();
      }
    }
    // библиотеки и константы
    const ly = sy + sh + 20;
    let x = r.x + 14;
    this.text('подключено:', x, ly, { size: 10.5, color: C.muted, mono: false });
    x += 76;
    for (const h of sc.headers) {
      this.font(11);
      const w = this.ctx.measureText(h.name).width + 12;
      if (x + w > r.x + r.w - 14) break;
      this.rect(x, ly - 9, w, 18, { fill: alpha(C.green, 0.08), r: 3 });
      this.text(h.name, x + 6, ly, { size: 11, color: C.green });
      x += w + 6;
    }
    if (!sc.headers.length) this.text('ничего (нет #include)', x, ly, { size: 10.5, color: C.faint, mono: false });
    if (sc.defines.length) {
      x = Math.max(x + 12, r.x + 330);
      this.text('#define:', x, ly, { size: 10.5, color: C.muted, mono: false });
      x += 52;
      for (const d of sc.defines) {
        const s = `${d.name}${d.params ? '(' + d.params.join(',') + ')' : ''} = ${d.text}`;
        this.font(11);
        const w = Math.min(this.ctx.measureText(s).width + 12, 200);
        if (x + w > r.x + r.w - 14) { this.text('…', x, ly, { size: 11, color: C.muted }); break; }
        this.rect(x, ly - 9, w, 18, { fill: alpha(C.yellow, 0.08), r: 3 });
        this.text(s, x + 6, ly, { size: 11, color: C.yellow, maxW: w - 12 });
        x += w + 6;
      }
    }
  }

  drawPanel(r, title, sub) {
    this.rect(r.x, r.y, r.w, r.h, { fill: C.panel, stroke: C.line, r: 8 });
    this.text(title, r.x + 14, r.y + 18, { size: 13, color: C.text2, weight: 500 });
    this.font(14, 500);
    const w = this.ctx.measureText(title).width;
    this.text(sub, r.x + 26 + w, r.y + 18, { size: 10.5, color: C.muted, mono: false, maxW: r.w - w - 40 });
  }

  // ——— кадр функции ———
  drawFrame(b) {
    const sc = this.scene, fr = b.fr;
    const active = sc.current === fr.id;
    const a = fr.dying ? clamp(1 - (this.t - fr.dying) / 700, 0, 1) : 1;
    const ctx = this.ctx;
    ctx.save();
    ctx.globalAlpha = a;
    // вызов: кадр разворачивается сверху вниз; возврат — сворачивается к заголовку
    const live = settings.get('run.anims') !== false;
    const open = fr.func === 'main' || !live ? 1 : ease(clamp((this.t - (fr.born || 0)) / 480, 0, 1));
    const close = fr.closeAt && live ? 1 - ease(clamp((this.t - fr.closeAt) / 700, 0, 1)) : 1;
    const vis = Math.min(open, close);
    if (vis < 1) {
      const hh = 44 + (b.h - 44) * vis;
      ctx.beginPath();
      ctx.rect(b.x - 4, b.y - 4, b.w + 8, hh + 8);
      ctx.clip();
      if (open < 1) { ctx.strokeStyle = alpha('#b08cff', 0.6 * (1 - open)); ctx.lineWidth = this.px(2); ctx.beginPath(); ctx.moveTo(b.x + 8, b.y + hh); ctx.lineTo(b.x + b.w - 8, b.y + hh); ctx.stroke(); }
    }
    const sel = sc.selected === 'frame:' + fr.id;
    // ошибка выполнения: кадр, где она случилась, «трясётся» и краснеет
    const ca = sc.crashed && active && settings.get('run.anims') !== false ? this.t - sc.crashed.at : -1;
    if (ca >= 0 && ca < 650) ctx.translate(Math.sin(ca / 22) * 6 * (1 - ca / 650), 0);
    this.rect(b.x, b.y, b.w, b.h, { fill: C.panel, stroke: sel ? C.text2 : ca >= 0 ? alpha(C.red, 0.8) : active ? alpha(C.accent2, 0.75) : C.line2, lw: active ? 1.5 : 1 });
    // пока программа работает, по рамке выполняемой функции бежит «комета» — как планета по орбите
    if (active && !fr.ended && ca < 0 && settings.get('run.anims') !== false && document.documentElement.dataset.run === 'running') this.drawOrbit(b);
    // заголовок
    const title = `${fr.func}(${(fr.args || []).map(x => x.name + '=' + shortVal(x.display)).join(', ')})`;
    this.text(title, b.x + 14, b.y + 20, { size: 15, color: active ? C.text : C.text2, weight: 500, maxW: b.w * 0.55 });
    const sub = fr.ended ? (fr.ret != null ? `вернула ${fr.ret}` : 'завершилась') : active ? `выполняется · строка ${fr.curLine}` : `ждёт возврата из вызова (строка ${fr.curLine})`;
    this.text(sub, b.x + b.w - 14, b.y + 20, { size: 11, color: fr.ended ? C.green : active ? C.accent2 : C.muted, align: 'right', mono: false });
    if (fr.callLine && fr.func !== 'main') this.text(`вызвана в строке ${fr.callLine}`, b.x + 14, b.y + 36, { size: 9.5, color: C.faint, mono: false });
    // рекурсия: у каждого кадра рекурсивной функции — номер уровня
    if (fr.recLevel && sc.recFuncs.has(fr.func)) {
      this.font(9.5, 400, false);
      const lx = b.x + 14 + (fr.callLine ? this.ctx.measureText(`вызвана в строке ${fr.callLine}`).width + 10 : 0);
      const label = `рекурсия · уровень ${fr.recLevel}`;
      this.font(9.5, 700);
      const tw = this.ctx.measureText(label).width + 12;
      this.rect(lx, b.y + 29, tw, 14, { fill: active ? C.accent2 : alpha(C.accent2, 0.18) });
      this.text(label, lx + 6, b.y + 36, { size: 9.5, weight: 700, color: active ? C.bg : C.accent2 });
    }
    // глубина вызова: столько квадратиков, сколько функций сейчас в стеке до этой включительно
    const depth = sc.frameStack.indexOf(fr.id);
    if (depth >= 0 && settings.get('run.anims') !== false) {
      for (let i = 0; i <= depth; i++) { ctx.fillStyle = i === depth && active ? C.accent2 : alpha(C.accent, 0.55); ctx.fillRect(b.x + b.w - 14 - (depth - i) * 8 - 6, b.y + 30, 6, 6); }
    }
    // вызывающая функция ждёт: её рамка заштрихована, штриховка медленно ползёт
    if (!active && !fr.ended && depth >= 0 && settings.get('run.anims') !== false) {
      ctx.save();
      ctx.beginPath(); ctx.rect(b.x + 1, b.y + 1, b.w - 2, b.h - 2); ctx.clip();
      ctx.strokeStyle = alpha(C.muted, 0.12); ctx.lineWidth = this.px(1);
      const step = 14, off = (this.t / 60) % step;
      ctx.beginPath();
      for (let d = -b.h + off; d < b.w; d += step) { ctx.moveTo(b.x + d, b.y + b.h); ctx.lineTo(b.x + d + b.h, b.y); }
      ctx.stroke();
      ctx.restore();
    }
    // листинг
    this.drawListing(b);
    if (!fr.vars.length && this.lod) this.text('переменных пока нет', b.x + G.varsX, b.codeY + 16, { size: 11, color: C.faint, mono: false });
    for (const t of b.traces) this.drawTrace(t, fr);
    this.drawJump(b);
    this.drawRetStamp(b);
    ctx.restore();
  }

  /** Лестница рекурсии: слева от кадров одной рекурсивной функции — ступени уровней,
   *  по ним бежит импульс вниз (спуск, янтарный) или вверх (возврат, зелёный). */
  drawRecLadder(L) {
    const sc = this.scene;
    if (!sc.recFuncs.size || settings.get('run.anims') === false) return;
    const ctx = this.ctx;
    for (const f of sc.recFuncs) {
      const boxes = [...L.frames.values()].filter(b => b.fr.func === f && b.fr.recLevel && !(b.fr.dying && this.t > b.fr.dying));
      if (boxes.length < 2) continue;
      boxes.sort((a, b) => a.y - b.y);
      const x = boxes[0].x - 22, y0 = boxes[0].y + 20, y1 = boxes[boxes.length - 1].y + 20;
      ctx.save();
      ctx.strokeStyle = alpha(C.accent2, 0.45); ctx.lineWidth = this.px(1.5);
      ctx.beginPath(); ctx.moveTo(x, y0); ctx.lineTo(x, y1); ctx.stroke();
      for (const b of boxes) {
        const y = b.y + 20, act = sc.current === b.fr.id;
        ctx.beginPath(); ctx.moveTo(x, y); ctx.lineTo(b.x, y); ctx.stroke();
        this.rect(x - 9, y - 9, 18, 18, { fill: act ? C.accent2 : C.panel, stroke: C.accent2 });
        this.text(String(b.fr.recLevel), x, y, { size: 10, weight: 700, color: act ? C.bg : C.accent2, align: 'center' });
      }
      const mv = sc.recMove;
      const a = mv && mv.func === f ? this.t - mv.at : -1;
      if (a >= 0 && a < 1100) {
        const k = ease(clamp(a / 900, 0, 1)), down = mv.dir === 'down';
        const col = down ? C.accent2 : C.green;
        const yy = down ? y0 + (y1 - y0) * k : y1 - (y1 - y0) * k;
        ctx.globalAlpha *= a > 800 ? 1 - (a - 800) / 300 : 1;
        ctx.fillStyle = col;
        ctx.beginPath();
        if (down) { ctx.moveTo(x - 7, yy - 6); ctx.lineTo(x + 7, yy - 6); ctx.lineTo(x, yy + 4); }
        else { ctx.moveTo(x - 7, yy + 6); ctx.lineTo(x + 7, yy + 6); ctx.lineTo(x, yy - 4); }
        ctx.fill();
        this.text(down ? 'спуск' : 'возврат', x - 12, yy, { size: 9.5, weight: 700, color: col, align: 'right', mono: false });
      }
      ctx.restore();
    }
  }

  /** Таблица трассировки рекурсии в углу экрана: строка уровня появляется на спуске,
   *  графа «возврат» заполняется при выходе. Видна, пока рекурсивная функция в работе. */
  drawRecHud() {
    const sc = this.scene;
    if (!sc.recFuncs.size || this.W < 640) return;
    const f = [...sc.recFuncs].reverse().find(fn => sc.frameStack.some(id => sc.frames.get(id)?.func === fn)) || [...sc.recFuncs].pop();
    const tr = sc.recTrace.get(f);
    if (!tr || !tr.rows.length) return;
    const n = Math.min(tr.rows.length, 8);
    const w = Math.min(340, this.W * 0.42), h = 40 + 22 + n * 20 + (tr.rows.length > n ? 16 : 0) + 8;
    const x = this.W - this.insets.right - w - 12, y = Math.max(this.insets.top + 12, this.H - this.insets.bottom - h - 12);
    this.hud = true;
    this.drawRecTrace({ x, y, w, h, tr, n });
    this.hud = false;
  }

  drawRecTrace(r) {
    const { tr } = r;
    const anim = settings.get('run.anims') !== false;
    this.ctx.save();
    this.ctx.globalAlpha = 0.96;
    this.rect(r.x, r.y, r.w, r.h, { fill: C.panel, stroke: alpha(C.accent2, 0.6) });
    this.text(`трассировка: ${tr.func}`, r.x + 12, r.y + 18, { size: 12.5, weight: 600, color: C.text, maxW: r.w - 90 });
    this.text('рекурсия', r.x + r.w - 12, r.y + 18, { size: 10, color: C.accent2, align: 'right', mono: false });
    const cx = [r.x + 12, r.x + 62, r.x + r.w * 0.62], hy = r.y + 42;
    this.text('уровень', cx[0], hy, { size: 9.5, color: C.muted, mono: false });
    this.text('спуск', cx[1], hy, { size: 9.5, color: C.muted, mono: false });
    this.text('возврат', cx[2], hy, { size: 9.5, color: C.muted, mono: false });
    this.ctx.fillStyle = C.line; this.ctx.fillRect(r.x + 8, hy + 10, r.w - 16, 1);
    const rows = tr.rows.slice(-r.n);
    if (tr.rows.length > r.n) this.text(`… ещё ${tr.rows.length - r.n} выше`, r.x + 12, r.y + r.h - 12, { size: 9.5, color: C.faint, mono: false });
    rows.forEach((row, i) => {
      const y = hy + 22 + i * 20;
      const born = anim ? this.t - row.at : 1e9;
      const k = ease(clamp(born / 350, 0, 1));
      this.ctx.save(); this.ctx.globalAlpha *= k;
      const cur = this.scene.current === row.frameId;
      if (cur) { this.ctx.fillStyle = alpha(C.accent2, 0.14); this.ctx.fillRect(r.x + 6, y - 10, r.w - 12, 20); }
      const ind = Math.min(row.level - 1, 4) * 6;
      this.text(String(row.level), cx[0] + ind, y, { size: 11, weight: 700, color: C.accent2 });
      this.text('↓ ' + row.args, cx[1] + (1 - k) * 20, y, { size: 11, color: C.text2, maxW: cx[2] - cx[1] - 8 });
      if (row.ret != null) {
        const ra = anim ? this.t - row.retAt : 1e9;
        if (ra < 900) { this.ctx.fillStyle = alpha(C.green, 0.25 * (1 - ra / 900)); this.ctx.fillRect(cx[2] - 6, y - 10, r.x + r.w - cx[2], 20); }
        this.text('↑ ' + shortVal(row.ret), cx[2], y, { size: 11, weight: 600, color: C.green, maxW: r.x + r.w - cx[2] - 10 });
      } else this.text('ждёт…', cx[2], y, { size: 10, color: C.faint, mono: false });
      this.ctx.restore();
    });
    this.ctx.restore();
  }

  /** Функция меняет внешнюю переменную: пунктир от рамки функции к карточке с подписью. */
  drawGlobalLinks(L) {
    if (settings.get('run.anims') === false) return;
    const ctx = this.ctx;
    for (const g of this.scene.globalLinks) {
      const a = this.t - g.at;
      if (a < 0 || a > 2400) continue;
      const b = L.frames.get(g.frameId), c = L.cards.get(g.objId);
      if (!b || !c) continue;
      const k = ease(clamp(a / 500, 0, 1)), fade = a > 1800 ? 1 - (a - 1800) / 600 : 1;
      const x0 = b.x + b.w - 40, y0 = b.y, x1 = c.x + c.w / 2, y1 = c.y + c.h;
      const ym = y0 - (y0 - y1) * 0.5;
      ctx.save(); ctx.globalAlpha *= fade;
      ctx.strokeStyle = C.accent2; ctx.lineWidth = this.px(1.6);
      ctx.setLineDash([this.px(5), this.px(4)]); ctx.lineDashOffset = this.t / 30 / this.cam.zoom;
      // ортогональная линия: вверх от рамки, по горизонтали, вверх к карточке
      const pts = [[x0, y0], [x0, ym], [x1, ym], [x1, y1]];
      const total = Math.abs(y0 - ym) + Math.abs(x1 - x0) + Math.abs(ym - y1);
      let left = total * k;
      ctx.beginPath(); ctx.moveTo(x0, y0);
      for (let i = 1; i < pts.length && left > 0; i++) {
        const [px, py] = pts[i - 1], [qx, qy] = pts[i];
        const len = Math.abs(qx - px) + Math.abs(qy - py), t = Math.min(1, left / (len || 1));
        ctx.lineTo(px + (qx - px) * t, py + (qy - py) * t);
        left -= len;
      }
      ctx.stroke(); ctx.setLineDash([]);
      if (k >= 1) {
        const label = `${g.func} меняет ${g.name}`;
        this.font(10.5, 700);
        const tw = ctx.measureText(label).width + 14;
        const lx = Math.min(x0, x1) + Math.abs(x1 - x0) / 2 - tw / 2;
        this.rect(lx, ym - 9, tw, 18, { fill: C.accent2 });
        this.text(label, lx + 7, ym, { size: 10.5, weight: 700, color: C.bg });
      }
      ctx.restore();
    }
  }

  /** Возврат из функции: в строке вызова выезжает метка «↩ значение» — сюда пришёл результат. */
  drawRetStamp(b) {
    const st = b.fr.retStamp;
    if (!st || settings.get('run.anims') === false) return;
    const a = this.t - st.at;
    if (a < 0 || a > 2600 || st.line < b.fr.span.start || st.line > b.fr.span.end) return;
    const k = ease(clamp(a / 420, 0, 1)), fade = a > 2000 ? 1 - (a - 2000) / 600 : 1;
    const label = `↩ ${st.func} вернула ${st.val}`;
    this.font(10.5, 700);
    const tw = this.ctx.measureText(label).width + 14;
    const y = b.codeY + (st.line - b.fr.span.start) * G.lineH, x = b.codeX + b.codeW - tw - 4 + (1 - k) * 30;
    this.ctx.save(); this.ctx.globalAlpha *= fade * k;
    this.rect(x, y + 1, tw, G.lineH - 2, { fill: C.green });
    this.text(label, x + 7, y + G.lineH / 2, { size: 10.5, weight: 700, color: C.bg, mono: true });
    this.ctx.restore();
  }

  /** Огонёк обегает рамку кадра по периметру со светящимся хвостом. */
  drawOrbit(b) {
    const ctx = this.ctx, P = 2 * (b.w + b.h);
    const at = (d) => {
      d = ((d % P) + P) % P;
      if (d < b.w) return [b.x + d, b.y];
      if (d < b.w + b.h) return [b.x + b.w, b.y + d - b.w];
      if (d < 2 * b.w + b.h) return [b.x + b.w - (d - b.w - b.h), b.y + b.h];
      return [b.x, b.y + b.h - (d - 2 * b.w - b.h)];
    };
    const head = (this.t / 3200) * P;
    ctx.save();
    for (let i = 14; i >= 0; i--) {
      const [px, py] = at(head - i * 7);
      const k = 1 - i / 15;
      ctx.fillStyle = alpha(i < 5 ? (C.accent2 || C.accent) : C.accent, 0.75 * k * k);
      ctx.beginPath(); ctx.arc(px, py, this.px(1 + 2.2 * k), 0, TAU); ctx.fill();
    }
    const [hx, hy] = at(head);
    ctx.strokeStyle = alpha(C.accent2 || C.accent, 0.5); ctx.lineWidth = this.px(1);
    ctx.strokeRect(hx - this.px(6), hy - this.px(6), this.px(12), this.px(12));
    ctx.restore();
  }

  drawListing(b) {
    const fr = b.fr, sc = this.scene;
    const x = b.codeX, y0 = b.codeY, w = b.codeW;
    const n = fr.span.end - fr.span.start + 1;
    this.rect(x, y0 - 6, w, n * G.lineH + 12, { fill: C.code, r: 5 });
    const gutter = 30;
    // скобки циклов слева
    for (const lp of fr.loops.values()) {
      const ya = y0 + (lp.line - fr.span.start) * G.lineH + 3;
      const yb = y0 + (lp.endLine - fr.span.start) * G.lineH + G.lineH - 3;
      const bx = x + 4 + (lp.depth || 0) * 5;
      const ctx = this.ctx;
      ctx.strokeStyle = lp.active ? C.accent : C.line3;
      ctx.lineWidth = this.px(lp.active ? 1.4 : 1);
      ctx.beginPath(); ctx.moveTo(bx + 4, ya); ctx.lineTo(bx, ya); ctx.lineTo(bx, yb); ctx.lineTo(bx + 4, yb); ctx.stroke();
      // петля возврата: огонёк бежит от конца тела вверх к заголовку цикла
      const bk = lp.backAt && settings.get('run.anims') !== false ? (this.t - lp.backAt) / 520 : 2;
      if (bk >= 0 && bk < 1) {
        const e = ease(bk), hy = yb + (ya - yb) * e;
        ctx.strokeStyle = alpha(C.accent2, 0.6); ctx.lineWidth = this.px(2.6);
        ctx.beginPath(); ctx.moveTo(bx, hy); ctx.lineTo(bx, Math.min(yb, hy + 34)); ctx.stroke();
        ctx.fillStyle = C.accent;
        ctx.beginPath(); ctx.arc(bx, hy, this.px(3.2), 0, TAU); ctx.fill();
        ctx.fillStyle = alpha(C.accent, 0.25 * (1 - bk));
        ctx.beginPath(); ctx.arc(bx, hy, this.px(8), 0, TAU); ctx.fill();
        if (bk > 0.8) { // вспышка на заголовке: «снова проверяем условие»
          const r = (bk - 0.8) / 0.2;
          ctx.strokeStyle = alpha(C.accent, 0.6 * (1 - r)); ctx.lineWidth = this.px(1.2);
          ctx.beginPath(); ctx.arc(bx + 2, ya, this.px(4 + r * 10), 0, TAU); ctx.stroke();
        }
      }
    }
    const lodText = this.lod;
    // подсветка текущей строки не прыгает, а плавно переезжает, оставляя светящийся след
    if (!fr.ended && fr.curLine >= fr.span.start && fr.curLine <= fr.span.end) {
      const idx = fr.curLine - fr.span.start;
      const st = fr._hl || (fr._hl = { from: idx, to: idx, at: -1e9, cur: idx });
      if (st.to !== idx) { st.from = st.cur; st.to = idx; st.at = this.t; }
      const k = settings.get('run.anims') !== false ? ease(clamp((this.t - st.at) / 280, 0, 1)) : 1;
      st.cur = st.from + (st.to - st.from) * k;
      const hy = y0 + st.cur * G.lineH;
      if (k < 1 && Math.abs(st.to - st.from) >= 1) {
        const ty = y0 + st.from * G.lineH, top = Math.min(ty, hy), h = Math.abs(hy - ty) + G.lineH;
        this.ctx.fillStyle = alpha(C.accent2, 0.5 * (1 - k));
        this.ctx.fillRect(x + 1, top, 2, h);
        this.ctx.fillStyle = alpha(C.accent2, 0.07 * (1 - k));
        this.ctx.fillRect(x + 1, top, w - 2, h);
      }
      this.rect(x + 1, hy, w - 2, G.lineH, { fill: alpha(C.accent2, 0.14) });
      this.rect(x + 1, hy, 3, G.lineH, { fill: C.accent2 });
    }
    for (let i = 0; i < n; i++) {
      const ln = fr.span.start + i;
      const ly = y0 + i * G.lineH;
      const cur = ln === fr.curLine && !fr.ended;
      const sel = sc.selected === `line:${fr.id}:${ln}`;
      if (!cur && sel) this.rect(x + 1, ly, w - 2, G.lineH, { fill: alpha(C.text2, 0.08), r: 2 });
      // остановка на точке останова: строка пульсирует красными кольцами
      const bp = sc.bpHit;
      if (bp && bp.line === ln && bp.frame === fr.id && settings.get('run.anims') !== false) {
        const age = this.t - bp.at;
        if (age >= 0 && age < 2400) {
          const ctx = this.ctx;
          ctx.save();
          for (let k = 0; k < 2; k++) {
            const q = ((age / 900) + k * 0.5) % 1;
            ctx.strokeStyle = alpha(C.red, 0.6 * (1 - q) * (1 - age / 2400));
            ctx.lineWidth = this.px(1.5);
            const pad = q * 7;
            ctx.beginPath(); ctx.roundRect ? ctx.roundRect(x - pad, ly - pad, w + pad * 2, G.lineH + pad * 2, 4) : ctx.rect(x - pad, ly - pad, w + pad * 2, G.lineH + pad * 2); ctx.stroke();
          }
          ctx.fillStyle = C.red; ctx.beginPath(); ctx.arc(x - 9, ly + G.lineH / 2, this.px(4), 0, TAU); ctx.fill();
          ctx.restore();
          if (age < 1800) this.text('● стоп', x + w - 4, ly - 7, { size: 9.5, weight: 600, color: C.red, align: 'right', mono: false });
        }
      }
      if (!lodText) continue;
      this.text(String(ln), x + gutter - 4, ly + G.lineH / 2, { size: 10, color: cur ? C.accent2 : fr.visited.has(ln) ? C.muted : C.faint, align: 'right' });
      const src = (sc.srcLines[ln - 1] || '').replace(/\t/g, '    ');
      // справа — результат if/switch и счётчик цикла
      let tag = null, tagColor = C.muted;
      const s = fr.ifs.get(ln);
      if (s) { tag = s.sw !== undefined ? `= ${shortVal(s.sw)}` : s.value ? 'да' : 'нет'; tagColor = s.sw !== undefined ? C.yellow : s.value ? C.green : C.red; }
      const lp = [...fr.loops.values()].find(l => l.line === ln);
      if (lp) { tag = lp.active ? `×${lp.iter}` : `×${lp.iters ?? lp.iter}`; tagColor = lp.active ? C.accent : C.muted; }
      this.font(10.5);
      const tagW = tag ? this.ctx.measureText(tag).width + 10 : 0;
      this.text(src.trimEnd(), x + gutter + 4, ly + G.lineH / 2, { size: 11.5, color: cur ? C.text : fr.visited.has(ln) ? C.text2 : C.muted, maxW: w - gutter - 10 - tagW });
      // вспышка строки: условие проверено — зелёным (истина) или красным (ложь)
      const fsrc = lp ? (lp.lastCond !== undefined ? { at: lp.at, col: lp.lastCond ? C.green : C.red } : null) : s ? { at: s.at, col: tagColor } : null;
      if (fsrc && settings.get('run.flashes')) {
        const cf = this.flashA(fsrc.at, 900);
        if (cf > 0) this.rect(x + 1, ly, w - 2, G.lineH, { fill: alpha(fsrc.col, 0.16 * cf), r: 2 });
      }
      // развилка if: точка уходит по выбранной ветке «да» или «нет»
      if (s && s.sw === undefined && settings.get('run.anims') !== false) {
        const fa = this.t - (s.at || 0);
        if (fa >= 0 && fa < 1400) {
          const ctx = this.ctx, fx = x + w - tagW - 38, fy = ly + G.lineH / 2;
          const k = ease(clamp(fa / 500, 0, 1)), fade = fa > 1000 ? 1 - (fa - 1000) / 400 : 1;
          ctx.save(); ctx.globalAlpha *= fade; ctx.lineWidth = this.px(1.4);
          const br = (dy, on, col) => {
            ctx.strokeStyle = on ? col : alpha(C.faint, 0.6);
            ctx.beginPath(); ctx.moveTo(fx + 8, fy); ctx.lineTo(fx + 22, fy + dy); ctx.stroke();
            if (!on) { this.text('×', fx + 26, fy + dy, { size: 9, color: C.faint, align: 'center' }); return; }
            const px2 = k < 0.4 ? fx + 8 * (k / 0.4) : fx + 8 + 14 * ((k - 0.4) / 0.6), py2 = k < 0.4 ? fy : fy + dy * ((k - 0.4) / 0.6);
            ctx.fillStyle = col; ctx.beginPath(); ctx.arc(px2, py2, this.px(2.6), 0, TAU); ctx.fill();
          };
          ctx.strokeStyle = C.text2; ctx.beginPath(); ctx.moveTo(fx, fy); ctx.lineTo(fx + 8, fy); ctx.stroke();
          br(-6, !!s.value, C.green);
          br(6, !s.value, C.red);
          ctx.restore();
        }
      }
      if (tag) {
        const fl = this.flashA(s?.at ?? lp?.at, 700);
        // счётчик итераций «подпрыгивает» при каждом новом проходе
        const ip = lp?.iterAt && settings.get('run.anims') !== false ? clamp((this.t - lp.iterAt) / 420, 0, 1) : 1;
        if (ip < 1) {
          const sc = 1 + Math.sin(ip * Math.PI) * 0.45, cx = x + w - tagW / 2 - 4, cy = ly + G.lineH / 2;
          this.ctx.save(); this.ctx.translate(cx, cy); this.ctx.scale(sc, sc); this.ctx.translate(-cx, -cy);
          this.rect(x + w - tagW - 4, ly + 3, tagW, G.lineH - 6, { fill: alpha(tagColor, 0.35 * (1 - ip)), r: 3 });
          this.text(tag, cx, cy, { size: 10.5, weight: 700, color: tagColor, align: 'center' });
          this.ctx.restore();
          continue;
        }
        this.rect(x + w - tagW - 4, ly + 3, tagW, G.lineH - 6, { fill: alpha(tagColor, 0.1 + fl * 0.25), r: 3 });
        this.text(tag, x + w - tagW / 2 - 4, ly + G.lineH / 2, { size: 10.5, color: tagColor, align: 'center' });
      }
    }
  }

  /** Стрелка break/continue: откуда и куда перешло выполнение (гаснет за 2 с). */
  drawJump(b) {
    const j = b.fr.jump;
    if (!j) return;
    const a = this.flashA(j.at, 2200);
    if (a <= 0) return;
    const ctx = this.ctx;
    const y = (ln) => b.codeY + (ln - b.fr.span.start) * G.lineH + G.lineH / 2;
    const x = b.codeX + 1, y0 = y(j.from), y1 = y(j.to);
    const col = j.kind === 'break' ? C.red : j.kind === 'switch' ? '#b08cff' : C.yellow;
    ctx.save();
    ctx.globalAlpha = a;
    ctx.strokeStyle = col;
    ctx.lineWidth = this.px(1.4);
    if (j.kind === 'continue') ctx.setLineDash([this.px(4), this.px(3)]);
    ctx.beginPath();
    // дуга слева от листинга, стрелка указывает на строку, куда перешло выполнение
    ctx.moveTo(x + 4, y0);
    ctx.bezierCurveTo(x - 13, y0, x - 13, y1, x + 1, y1);
    ctx.stroke();
    ctx.setLineDash([]);
    ctx.fillStyle = col;
    ctx.beginPath(); ctx.moveTo(x + 7, y1); ctx.lineTo(x, y1 - 4); ctx.lineTo(x, y1 + 4); ctx.closePath(); ctx.fill();
    ctx.restore();
  }

  // ——— таблица трассировки цикла ———
  drawTrace(t, fr) {
    const lp = t.lp;
    const sel = this.scene.selected === `loop:${fr.id}:${lp.nodeId}`;
    this.rect(t.x, t.y, t.w, t.h, { fill: C.card, stroke: sel ? C.text2 : lp.active ? alpha(C.accent, 0.35) : C.line, r: 6 });
    const head = lp.head || lp.text || '';
    this.text(`цикл ${lp.kind === 'do' ? 'do-while' : lp.kind}`, t.x + 10, t.y + 15, { size: 10, color: C.muted, mono: false });
    this.text(head, t.x + 80, t.y + 15, { size: 11, color: lp.active ? C.accent : C.text2, maxW: t.w - 240 });
    const run = lp.runs > 1 ? `проход ${lp.runs} · ` : '';
    this.text(run + (lp.active ? `итерация ${lp.iter}` : `итераций: ${lp.iters ?? lp.iter}${lp.exitReason === 'break' ? ' (break)' : ''}`), t.x + t.w - 10, t.y + 15, { size: 10.5, color: lp.active ? C.accent : C.muted, align: 'right', mono: false });
    // выход из цикла: баннер выезжает справа и показывает причину
    const xa = !lp.active && lp.at && settings.get('run.anims') !== false ? this.t - lp.at : -1;
    if (xa >= 0 && xa < 1800) {
      const k = ease(clamp(xa / 380, 0, 1)), fade = xa > 1300 ? 1 - (xa - 1300) / 500 : 1;
      const label = lp.exitReason === 'break' ? '⤓ выход по break' : '⤓ условие ложно — выход из цикла';
      this.font(11, 600);
      const bw = this.ctx.measureText(label).width + 20, bx = t.x + t.w - bw - 8 + (1 - k) * 40, by = t.y + 24;
      this.ctx.save(); this.ctx.globalAlpha *= fade * k;
      const col = lp.exitReason === 'break' ? C.red : C.yellow;
      this.rect(bx, by, bw, 20, { fill: alpha(col, 0.16), stroke: alpha(col, 0.7), r: 10 });
      this.text(label, bx + bw / 2, by + 10, { size: 11, weight: 600, color: col, align: 'center', mono: false });
      this.ctx.restore();
    }
    if (!this.lod) return;
    // счётчик итераций квадратиками: каждый проход добавляет квадрат, текущий — янтарный
    if (settings.get('run.anims') !== false && (lp.iter || lp.iters)) {
      const total = lp.active ? lp.iter : (lp.iters ?? lp.iter), max = Math.floor((t.w - 24) / 7), n = Math.min(total, max);
      const pop = lp.active && lp.iterAt ? clamp((this.t - lp.iterAt) / 300, 0, 1) : 1;
      for (let i = 0; i < n; i++) {
        const last = i === n - 1 && lp.active;
        const s = last ? 5 * (0.4 + 0.6 * ease(pop)) + (1 - pop) * 4 : 5;
        this.ctx.fillStyle = last ? C.accent2 : alpha(C.accent, lp.active ? 0.6 : 0.3);
        this.ctx.fillRect(t.x + 12 + i * 7 + (5 - s) / 2, t.y + 25 + (5 - s) / 2, s, s);
      }
      if (total > max) this.text(`+${total - max}`, t.x + t.w - 10, t.y + 28, { size: 9, color: C.muted, align: 'right' });
    }
    const cols = lp.trace.cols;
    const colW = Math.min(110, (t.w - 70 - 90) / Math.max(1, cols.length));
    const hy = t.y + 38;
    this.text('итер.', t.x + 12, hy, { size: 10, color: C.faint, mono: false });
    cols.forEach((c, i) => this.text(c.path, t.x + 50 + i * colW, hy, { size: 10.5, color: C.muted, maxW: colW - 8 }));
    const prevRun = !lp.trace.rows.length;
    this.text(prevRun ? 'прошлый проход' : 'условие', t.x + t.w - 12, hy, { size: 10, color: prevRun ? C.yellow : C.faint, align: 'right', mono: false });
    const ctx = this.ctx;
    ctx.strokeStyle = C.line;
    ctx.lineWidth = this.px(1);
    ctx.beginPath(); ctx.moveTo(t.x + 8, hy + 10); ctx.lineTo(t.x + t.w - 8, hy + 10); ctx.stroke();
    const prev = !lp.trace.rows.length;
    const all = prev ? lp.trace.prevRows || [] : lp.trace.rows;
    const rows = all.slice(-t.rows);
    const hidden = all.length - rows.length;
    let y = hy + 22;
    if (hidden > 0) { this.text(`… ещё ${hidden} строк выше`, t.x + 14, y - 2, { size: 9.5, color: C.faint, mono: false }); y += 18; }
    if (prev) { ctx.save(); ctx.globalAlpha *= 0.4; }
    rows.forEach((row, ri) => {
      const last = ri === rows.length - 1;
      if (last && lp.active) this.rect(t.x + 6, y - 10, t.w - 12, 20, { fill: alpha(C.accent, 0.07), r: 3 });
      this.text(row.iter != null ? String(row.iter) : '—', t.x + 14, y, { size: 11, color: C.text2 });
      cols.forEach((c, i) => {
        const v = row.closed ? row.vals[c.key] ?? '' : '…';
        this.text(v, t.x + 50 + i * colW, y, { size: 11.5, color: row.closed ? C.text : C.faint, maxW: colW - 8 });
      });
      if (row.cond !== null && row.cond !== undefined) this.text(row.cond ? 'истина' : 'ложь → выход', t.x + t.w - 12, y, { size: 10.5, color: row.cond ? C.green : C.red, align: 'right', mono: false });
      y += 20;
    });
    if (prev) ctx.restore();
  }

  // ——— карточки переменных ———
  drawCard(c) {
    const o = c.o;
    const t = this.t;
    let a = clamp((t - (o.ui?.born ?? 0)) / 300, 0, 1);
    const dk = o.dying && t > o.dying ? clamp((t - o.dying) / 700, 0, 1) : 0;
    if (o.dying) a *= 1 - dk;
    if (a <= 0) return;
    const ctx = this.ctx;
    if (dk > 0 && settings.get('run.anims') !== false) this.drawDust(c, o, dk);
    ctx.save();
    ctx.globalAlpha = a;
    // чтение «мусора»: карточка вздрагивает, вспыхивает красным и предупреждает
    const ga = o.ui?.garbAt && settings.get('run.anims') !== false ? t - o.ui.garbAt : -1;
    if (ga >= 0 && ga < 1600) {
      if (ga < 500) ctx.translate(Math.sin(ga / 18) * 4 * (1 - ga / 500), 0);
      const q = (ga % 800) / 800, fade = 1 - ga / 1600;
      this.rect(c.x - 2 - q * 8, c.y - 2 - q * 8, c.w + 4 + q * 16, c.h + 4 + q * 16, { stroke: alpha(C.red, 0.7 * (1 - q) * fade), lw: 2, r: 9 + q * 8 });
      const lb = '⚠ мусор!', lx = c.x + c.w / 2, ly = c.y - 12 - 6 * ease(clamp(ga / 300, 0, 1));
      this.font(11, 700);
      const lw = this.ctx.measureText(lb).width + 14;
      this.ctx.save(); this.ctx.globalAlpha *= Math.min(1, fade * 1.6);
      this.rect(lx - lw / 2, ly - 9, lw, 18, { fill: C.red, r: 9 });
      this.text(lb, lx, ly, { size: 11, weight: 700, color: '#fff', align: 'center', mono: false });
      this.ctx.restore();
    }
    if (dk > 0) {
      // карточка сжимается к центру — переменная перестаёт существовать
      const s = 1 - 0.18 * ease(dk), cx = c.x + c.w / 2, cy = c.y + c.h / 2;
      ctx.translate(cx, cy); ctx.scale(s, s); ctx.translate(-cx, -cy);
    }
    const col = o.freed ? C.faint : colorForType(o.typeName);
    const sel = this.scene.selected === 'obj:' + o.id || this.hover === 'obj:' + o.id;
    const fl = this.flashA(o.ui?.flash, 900);
    this.rect(c.x, c.y, c.w, c.h, { fill: fl > 0 ? alpha(col, 0.02 + fl * 0.07) : C.card, stroke: sel ? C.text2 : fl > 0 ? alpha(col, 0.25 + fl * 0.45) : C.line, r: 6 });
    if (o.shape === 'scalar') this.drawScalar(c, o, col);
    else if (o.shape === 'array') this.drawArray(c, o, col);
    else this.drawRecord(c, o, col);
    this.drawOverflow(c, o);
    if (settings.get('run.anims') !== false && o.ui?.copyAt) {
      // параметр функции: метка «копия x» или «адрес &x» и пунктир к переменной-источнику
      const ca = t - o.ui.copyAt;
      if (ca >= 0 && ca < 2600) {
        const k = ease(clamp(ca / 350, 0, 1)), fade = ca > 2000 ? 1 - (ca - 2000) / 600 : 1;
        const col = o.ui.copyAddr ? C.ptr : C.accent;
        const lb = o.ui.copyAddr ? `адрес ${o.ui.copySrc}` : `копия ${o.ui.copySrc || 'аргумента'}`;
        ctx.save(); ctx.globalAlpha *= fade;
        const src = o.ui.copyFrom != null ? this.scene.L?.cards?.get(o.ui.copyFrom) : null;
        if (src && !o.ui.copyAddr) {
          const x0 = src.x + src.w / 2, y0 = src.y + src.h, x1 = c.x + c.w / 2, y1 = c.y;
          ctx.strokeStyle = alpha(col, 0.8); ctx.lineWidth = this.px(1.4); ctx.setLineDash([this.px(5), this.px(4)]);
          ctx.lineDashOffset = -ca / 30;
          ctx.beginPath(); ctx.moveTo(x0, y0); ctx.lineTo(x0, y0 + (y1 - y0) / 2); ctx.lineTo(x1, y0 + (y1 - y0) / 2); ctx.lineTo(x1, y1); ctx.stroke();
          ctx.setLineDash([]);
        }
        this.font(10.5, 700);
        const tw = ctx.measureText(lb).width + 14, tx = c.x, ty = c.y - 18 * k;
        this.rect(tx, ty, tw, 16, { fill: col });
        this.text(lb, tx + 7, ty + 8, { size: 10.5, weight: 700, color: C.bg, mono: true });
        ctx.restore();
      }
    }
    if (settings.get('run.anims') !== false) {
      // «сонар»: из этой переменной сейчас читают значение
      const ra = o.ui?.readAt ? this.t - o.ui.readAt : 1e9;
      if (ra >= 0 && ra < 900) {
        for (let k = 0; k < 2; k++) {
          const q = clamp((ra - k * 220) / 680, 0, 1);
          if (q <= 0 || q >= 1) continue;
          const pad = 3 + q * 12;
          this.rect(c.x - pad, c.y - pad, c.w + pad * 2, c.h + pad * 2, { stroke: alpha(C.blue || C.ptr, 0.55 * (1 - q)), lw: 1.5, r: 8 + pad });
        }
        if (ra < 700 && this.lod) this.text('читаем', c.x + c.w - 8, c.y - 7, { size: 9.5, weight: 600, color: C.blue || C.ptr, align: 'right', mono: false });
      }
      // объявление: память выделяется побайтно — квадратики заполняются слева направо
      const ba = this.t - (o.ui?.born ?? -1e9);
      if (ba >= 0 && ba < 1300 && o.size && this.lod && !o.cells?.[0]?.fbits) {
        const n = Math.min(o.size, 32), bw = Math.min(9, (c.w - 24) / n - 2);
        const k = clamp(ba / 700, 0, 1), fade = ba > 1000 ? 1 - (ba - 1000) / 300 : 1;
        this.ctx.save(); this.ctx.globalAlpha *= fade;
        for (let i = 0; i < n; i++) {
          const on = i / n < k;
          this.rect(c.x + 12 + i * (bw + 2), c.y + c.h - 9, bw, 5, { fill: on ? alpha(col, 0.85) : alpha(col, 0.15), r: 1 });
        }
        if (k < 1) this.text(`выделяется ${o.size} Б`, c.x + c.w - 10, c.y + c.h - 7, { size: 9, color: col, align: 'right', mono: false });
        this.ctx.restore();
      }
    }
    ctx.restore();
  }

  /** Переменная «рассыпается» на частицы, когда кончается её область видимости или вызывается free. */
  drawDust(c, o, dk) {
    const ctx = this.ctx;
    let seed = 0;
    for (const ch of String(o.id)) seed = (seed * 31 + ch.charCodeAt(0)) >>> 0;
    const rnd = () => ((seed = (seed * 1664525 + 1013904223) >>> 0) / 4294967296);
    const col = o.freed ? C.red : colorForType(o.typeName);
    const e = ease(dk);
    ctx.save();
    for (let i = 0; i < 26; i++) {
      const side = rnd(), along = rnd(), ang = rnd() * TAU, sp = 18 + rnd() * 30, sz = 1.2 + rnd() * 2.2;
      const px = side < 0.5 ? c.x + along * c.w : side < 0.75 ? c.x : c.x + c.w;
      const py = side < 0.5 ? (side < 0.25 ? c.y : c.y + c.h) : c.y + along * c.h;
      ctx.globalAlpha = (1 - dk) * 0.85;
      ctx.fillStyle = col;
      ctx.fillRect(px + Math.cos(ang) * sp * e, py + Math.sin(ang) * sp * e - 10 * e, this.px(sz), this.px(sz));
    }
    ctx.globalAlpha = 1 - dk;
    this.text(o.freed ? 'free: память освобождена' : 'конец области видимости', c.x + c.w / 2, c.y - 8 - 6 * e, { size: 10, color: o.freed ? C.red : C.muted, align: 'center', mono: false });
    ctx.restore();
  }

  /** Заголовок карточки: имя слева, тип справа — без рамок. */
  cardHead(c, name, typeLabel, col) {
    this.font(10.5);
    const tw = Math.min(this.ctx.measureText(typeLabel).width, c.w * 0.55);
    this.text(typeLabel, c.x + c.w - 12, c.y + 15, { size: 10.5, color: alpha(col, 0.8), align: 'right', maxW: c.w * 0.55 });
    this.text(name, c.x + 12, c.y + 15, { size: 13, color: C.text, weight: 500, maxW: c.w - tw - 34 });
  }

  /** Неинициализированная память: мягкая красная штриховка. */
  hatch(x, y, w, h, r = 3) {
    const ctx = this.ctx;
    ctx.save();
    ctx.beginPath();
    ctx.roundRect ? ctx.roundRect(x, y, w, h, r) : ctx.rect(x, y, w, h);
    ctx.fillStyle = alpha(C.red, 0.07);
    ctx.fill();
    ctx.clip();
    ctx.strokeStyle = alpha(C.red, 0.22);
    ctx.lineWidth = this.px(1);
    ctx.beginPath();
    for (let k = -h; k < w; k += 6) { ctx.moveTo(x + k, y + h); ctx.lineTo(x + k + h, y); }
    ctx.stroke();
    ctx.restore();
    this.rect(x, y, w, h, { stroke: alpha(C.red, 0.45), r });
  }

  drawScalar(c, o, col) {
    const cell = o.cells[0] || { display: '?' };
    const role = o.kind === 'static' ? 'static ' : o.isConst ? 'const ' : '';
    this.cardHead(c, role + o.name, `${o.typeName} · ${o.size} Б`, col);
    const x = c.x + 12, w = c.w - 24;
    if (!cell.init) {
      this.hatch(x, c.y + 26, Math.min(w, 120), 20);
      this.text('мусор', x + 10, c.y + 36, { size: 11.5, color: C.red, mono: false });
    } else {
      const isPtr = cell.ptr !== undefined;
      const val = isPtr ? (cell.ptr === 0 || cell.display === 'NULL' ? 'NULL' : `→ ${cell.desc || cell.targetPath || cell.display}`) : cell.display;
      const rk = !isPtr && o.ui?.rollAt && settings.get('run.anims') !== false ? clamp((this.t - o.ui.rollAt) / 520, 0, 1) : 1;
      if (rk < 1) {
        // одометр: старое значение уезжает вверх, новое въезжает снизу
        const e = ease(rk), ctx = this.ctx;
        ctx.save();
        ctx.beginPath(); ctx.rect(x - 2, c.y + 25, w + 4, 23); ctx.clip();
        ctx.globalAlpha *= 1 - e;
        this.text(String(o.ui.prevVal), x, c.y + 36 - 18 * e, { size: 16, color: C.muted, maxW: w });
        ctx.globalAlpha = (ctx.globalAlpha / Math.max(1e-3, 1 - e)) * e;
        this.text(val, x, c.y + 36 + 18 * (1 - e), { size: 16, color: C.text, maxW: w });
        ctx.restore();
      } else this.text(val, x, c.y + 36, { size: 16, color: C.text, maxW: w });
      // на сколько изменилось: всплывает и тает
      const dk = o.ui?.rollAt && o.ui.delta ? clamp((this.t - o.ui.rollAt) / 1500, 0, 1) : 1;
      if (dk < 1 && this.lod) {
        const d = o.ui.delta, s = (d > 0 ? '+' : '−') + shortVal(String(Math.abs(d)));
        this.font(11.5, 600);
        const tw = this.ctx.measureText(s).width + 12;
        const bx = c.x + c.w - 12 - tw, by = c.y + 28 - 10 * ease(dk);
        this.ctx.save();
        this.ctx.globalAlpha *= dk < 0.7 ? 1 : 1 - (dk - 0.7) / 0.3;
        const dc = d > 0 ? C.green : C.red;
        this.rect(bx, by, tw, 17, { fill: alpha(dc, 0.14), stroke: alpha(dc, 0.5), r: 8 });
        this.text(s, bx + tw / 2, by + 9, { size: 11.5, weight: 600, color: dc, align: 'center' });
        this.ctx.restore();
      }
    }
    if (!this.lod) return;
    if (cell.init && cell.fbits && settings.get('run.anims') !== false) { this.drawBits(c, o, cell); return; }
    const meta = [o.kind === 'param' ? 'параметр' : '', cell.ptr !== undefined && cell.init ? `адрес ${cell.display}` : ''].filter(Boolean).join(' · ');
    if (meta) this.text(meta, x, c.y + c.h - 9, { size: 9.5, color: C.faint, mono: false, maxW: w });
  }

  /** Вещественное число изнутри: полоска битов IEEE 754 — знак, порядок, мантисса.
   *  Биты, которые изменились при последней записи, вспыхивают. Для inf и nan — предупреждающая рамка. */
  drawBits(c, o, cell) {
    const n = cell.fbits, ne = n === 32 ? 8 : 11;
    const dv = new DataView(new ArrayBuffer(8));
    let bits = '';
    if (n === 32) { dv.setFloat32(0, cell.num); bits = dv.getUint32(0).toString(2).padStart(32, '0'); }
    else { dv.setFloat64(0, cell.num); bits = dv.getUint32(0).toString(2).padStart(32, '0') + dv.getUint32(4).toString(2).padStart(32, '0'); }
    const ui = o.ui;
    if (ui.bits !== bits) { ui.bitsPrev = ui.bits || bits; ui.bits = bits; ui.bitsAt = this.t; }
    const fa = clamp((this.t - (ui.bitsAt || 0)) / 900, 0, 1);
    const x0 = c.x + 12, w = c.w - 24, bw = w / n, y = c.y + c.h - 11, h = 6, ctx = this.ctx;
    for (let i = 0; i < n; i++) {
      const on = bits[i] === '1';
      const col = i === 0 ? C.red : i <= ne ? C.yellow : C.accent;
      const flip = fa < 1 && ui.bitsPrev[i] !== bits[i];
      ctx.fillStyle = flip ? alpha(C.text, 1 - fa * 0.6) : alpha(col, on ? 0.95 : 0.16);
      const up = flip ? Math.sin(fa * Math.PI) * 3 : 0;
      ctx.fillRect(x0 + i * bw, y - up, Math.max(0.6, bw - (n === 32 ? 1 : 0.5)), h + up);
    }
    // границы полей: знак | порядок | мантисса
    ctx.fillStyle = C.card;
    ctx.fillRect(x0 + bw - 0.5, y - 4, 1.2, h + 5);
    ctx.fillRect(x0 + (1 + ne) * bw - 0.5, y - 4, 1.2, h + 5);
    const special = Number.isNaN(cell.num) ? 'не число' : !Number.isFinite(cell.num) ? 'бесконечность' : '';
    if (special) {
      const blink = ((this.t - (ui.bitsAt || 0)) % 900) < 450 || this.t - (ui.bitsAt || 0) > 2700;
      this.rect(c.x, c.y, c.w, c.h, { stroke: alpha(C.accent2, blink ? 0.95 : 0.25), lw: 2 });
      this.font(10, 700);
      const tw = ctx.measureText(special).width + 12;
      this.rect(c.x + c.w - tw, c.y + c.h - 30, tw, 16, { fill: C.accent2 });
      this.text(special, c.x + c.w - tw / 2, c.y + c.h - 22, { size: 10, weight: 700, color: '#1a1000', align: 'center', mono: false });
    } else if (fa < 1) {
      const p = (cell.num === 0 ? '' : `порядок ${Math.floor(Math.log2(Math.abs(cell.num)))}`);
      if (p) { ctx.save(); ctx.globalAlpha *= 1 - fa; this.text(p, c.x + c.w - 12, c.y + c.h - 20, { size: 9, color: C.yellow, align: 'right', mono: false }); ctx.restore(); }
    }
  }

  drawArray(c, o, col) {
    const title = o.kind === 'heap' ? `${o.name}${o.freed ? ' · освобождён' : ''}` : o.name;
    this.cardHead(c, title, o.kind === 'heap' ? `${o.freed ? '' : o.typeName + ' · '}${o.size} Б` : `${o.typeName} · ${o.size} Б`, col);
    if (!this.lod) return;
    const perRow = Math.max(1, Math.floor((c.w - 40) / G.cellW));
    const dims = o.dims || [o.cells.length];
    const multi = dims.length >= 2 && !o.cells[0]?.label.includes('.');
    const inner = multi ? o.cells.length / Math.max(1, dims[0]) : o.cells.length;
    let y = c.y + 34;
    const cw = G.cellW - 4, ch = G.cellH - 8;
    const pos = {};
    if (o.ui) o.ui.nulDrawn = false;
    const drawCell = (cell, idx, cx, cy, label) => {
      pos[idx] = { x: cx, y: cy };
      const fl = o.ui?.flashCell === idx ? this.flashA(o.ui.flash, 900) : 0;
      // ячейка «подпрыгивает», когда в неё пишут
      const pop = fl > 0.6 ? Math.sin(((1 - fl) / 0.4) * Math.PI) * 3 : 0;
      cy -= pop;
      if (!cell.init) this.hatch(cx, cy, cw, ch);
      else this.rect(cx, cy, cw, ch, { fill: fl ? alpha(col, 0.12 + fl * 0.3) : C.cell, stroke: fl ? alpha(col, 0.7) : undefined, r: 3 });
      let v = cell.init ? shortVal(cell.ptr !== undefined ? (cell.ptr === 0 ? 'NULL' : '→') : cell.display) : '';
      if (v === "'\\0'") v = '\\0';
      if (v) this.text(v, cx + cw / 2, cy + ch / 2, { size: 11, color: v === '\\0' ? C.muted : C.text, align: 'center', maxW: G.cellW - 8 });
      // '\0' — конец строки: флажок над первым нулевым символом строки
      if (v === '\\0' && o.str != null && !o.ui.nulDrawn && settings.get('run.anims') !== false) {
        o.ui.nulDrawn = true;
        const wave = Math.sin(this.t / 300) * 1.5, fx = cx + cw - 4, fy = cy - 2;
        this.ctx.strokeStyle = C.red; this.ctx.lineWidth = this.px(1.2);
        this.ctx.beginPath(); this.ctx.moveTo(fx, fy); this.ctx.lineTo(fx, fy - 13); this.ctx.stroke();
        this.ctx.fillStyle = C.red; this.ctx.beginPath(); this.ctx.moveTo(fx, fy - 13); this.ctx.lineTo(fx + 8, fy - 10 + wave); this.ctx.lineTo(fx, fy - 7); this.ctx.closePath(); this.ctx.fill();
        if (fl > 0 || this.hover === 'obj:' + o.id) this.text('конец строки', fx + 10, fy - 10, { size: 9, color: C.red, mono: false });
      }
      this.text(label, cx + cw / 2, cy + G.cellH + 1, { size: 9, color: C.faint, align: 'center', maxW: G.cellW });
    };
    if (multi) {
      const rowsShown = Math.min(dims[0], 12);
      for (let r = 0; r < rowsShown; r++) {
        this.text(`[${r}]`, c.x + 12, y + 13, { size: 9.5, color: C.faint });
        for (let k = 0; k < inner; k++) {
          const idx = r * inner + k;
          const cell = o.cells[idx];
          if (!cell) break;
          const cx = c.x + 36 + (k % perRow) * G.cellW, cy = y + Math.floor(k / perRow) * (G.cellH + 16);
          drawCell(cell, idx, cx, cy, cell.label.slice(cell.label.indexOf(']') + 1));
        }
        y += Math.ceil(inner / perRow) * (G.cellH + 16);
      }
    } else {
      const shown = Math.min(o.cells.length, 96);
      for (let i = 0; i < shown; i++) {
        const cell = o.cells[i];
        const cx = c.x + 14 + (i % perRow) * G.cellW, cy = y + Math.floor(i / perRow) * (G.cellH + 16);
        drawCell(cell, i, cx, cy, cell.label.replace(/^\[(\d+)\]$/, '$1'));
      }
      y += Math.ceil(shown / perRow) * (G.cellH + 16);
      if (o.cells.length > shown || o.truncated) this.text(`… ещё элементы`, c.x + c.w - 14, c.y + c.h - 12, { size: 9.5, color: C.faint, align: 'right', mono: false });
    }
    if (o.str != null) this.text(`строка: "${o.str}"`, c.x + 14, y + 6, { size: 11, color: C.amber, maxW: c.w - 28 });
    this.drawIndexCursor(o, pos, cw, col);
  }

  /** Курсор индекса массива: треугольник с подписью [i] переезжает к ячейке, куда идёт запись. */
  drawIndexCursor(o, pos, cw, col) {
    const ui = o.ui;
    if (!ui || ui.curTo == null || !pos[ui.curTo] || settings.get('run.anims') === false) return;
    const age = this.t - ui.curAt;
    if (age > 6000) return;
    const from = pos[ui.curFrom] || pos[ui.curTo], to = pos[ui.curTo];
    const k = ease(clamp(age / 380, 0, 1));
    const sameRow = Math.abs(from.y - to.y) < 1;
    const x = (sameRow ? from.x + (to.x - from.x) * k : to.x) + cw / 2;
    const y = to.y - 3;
    const a = age < 4500 ? 1 : 1 - (age - 4500) / 1500;
    const ctx = this.ctx;
    ctx.save();
    ctx.globalAlpha *= a * (sameRow ? 1 : k);
    ctx.fillStyle = col;
    ctx.beginPath(); ctx.moveTo(x, y); ctx.lineTo(x - 5, y - 7); ctx.lineTo(x + 5, y - 7); ctx.closePath(); ctx.fill();
    const s = ui.curLabel || '';
    if (s && this.lod) {
      this.font(9.5, 600);
      const tw = ctx.measureText(s).width + 8;
      this.rect(x - tw / 2, y - 21, tw, 13, { fill: alpha(col, 0.18), r: 6 });
      this.text(s, x, y - 14.5, { size: 9.5, weight: 600, color: col, align: 'center' });
    }
    ctx.restore();
  }

  drawRecord(c, o, col) {
    this.cardHead(c, o.name, `${o.typeName} · ${o.size} Б`, col);
    if (!this.lod) return;
    const shown = o.cells.slice(0, 24);
    const x = c.x + 12;
    shown.forEach((cell, i) => {
      const y = c.y + 34 + i * 22 + 11;
      const fl = o.ui?.flashCell === i ? this.flashA(o.ui.flash, 900) : 0;
      if (fl) this.rect(c.x + 6, y - 10, c.w - 12, 20, { fill: alpha(col, fl * 0.2), r: 3 });
      else if (i % 2 === 0) this.rect(c.x + 6, y - 10, c.w - 12, 20, { fill: C.zebra, r: 3 });
      this.text(cell.label.replace(/^\./, ''), x + 4, y, { size: 11.5, color: C.text2, maxW: c.w * 0.4 });
      this.text(cell.typeName, x + c.w * 0.42, y, { size: 10, color: C.faint, maxW: c.w * 0.2 });
      if (!cell.init) {
        const hw = Math.min(64, c.w * 0.3);
        this.hatch(c.x + c.w - 12 - hw, y - 8, hw, 16);
        this.text('мусор', c.x + c.w - 12 - hw / 2, y, { size: 10, color: C.red, align: 'center', mono: false });
        return;
      }
      const v = cell.ptr !== undefined ? (cell.ptr === 0 ? 'NULL' : '→ ' + (cell.desc || cell.display)) : cell.display;
      this.text(v, c.x + c.w - 14, y, { size: 12, color: C.text, align: 'right', maxW: c.w * 0.36 });
    });
  }

  drawFiles(r) {
    this.drawPanel(r, 'файлы', 'виртуальный диск программы');
    let y = r.y + 40;
    for (const f of r.files) {
      const fl = this.flashA(f.flash, 900);
      const lines = (f.text || '').split('\n');
      const n = Math.min(6, lines.length);
      const h = 26 + n * 17;
      this.rect(r.x + 14, y, r.w - 28, h, { fill: fl ? alpha(C.yellow, fl * 0.06) : C.card, stroke: alpha(C.yellow, 0.3 + fl * 0.4), r: 4 });
      this.text(f.name, r.x + 24, y + 13, { size: 12, color: C.yellow });
      this.text(f.state || '', r.x + r.w - 24, y + 13, { size: 10, color: C.muted, align: 'right', mono: false });
      lines.slice(0, n).forEach((l, i) => this.text(l + (i < lines.length - 1 ? '↵' : ''), r.x + 24, y + 30 + i * 17, { size: 11, color: C.text2, maxW: r.w - 60 }));
      y += h + 8;
    }
  }

  // ——— стрелки указателей ———
  drawPointers(L) {
    const ctx = this.ctx;
    for (const c of L.cards.values()) {
      const o = c.o;
      if (o.dying) continue;
      o.cells.forEach((cell, i) => {
        if (cell.ptr === undefined || !cell.target || !cell.init) return;
        const tc = L.cards.get(cell.target);
        if (!tc || tc === c) return;
        const from = this.cellAnchor(c, i);
        const to = { x: tc.x, y: tc.y + 18 };
        const toRight = { x: tc.x + tc.w, y: tc.y + 18 };
        const end = Math.abs(toRight.x - from.x) < Math.abs(to.x - from.x) ? toRight : to;
        const sel = this.scene.selected === 'obj:' + o.id || this.scene.selected === 'obj:' + tc.o.id;
        ctx.strokeStyle = sel ? alpha(C.ptr, 0.95) : alpha(C.ptr, 0.45);
        ctx.lineWidth = this.px(sel ? 1.5 : 1);
        const mx = Math.max(from.x, end.x) + 40;
        const live = settings.get('run.anims') !== false;
        const grow = live && cell.ptrAt ? ease(clamp((this.t - cell.ptrAt) / 600, 0, 1)) : 1;
        const bez = (u) => { const v = 1 - u; return { x: v * v * v * from.x + 3 * v * v * u * mx + 3 * v * u * u * mx + u * u * u * end.x, y: v * v * v * from.y + 3 * v * v * u * from.y + 3 * v * u * u * end.y + u * u * u * end.y }; };
        ctx.beginPath();
        if (grow < 1) {
          // стрелка прорисовывается от указателя к цели: p = &x
          ctx.moveTo(from.x, from.y);
          for (let u = 0.05; u <= grow + 1e-6; u += 0.05) { const q = bez(Math.min(u, grow)); ctx.lineTo(q.x, q.y); }
          ctx.stroke();
          const h = bez(grow);
          ctx.fillStyle = C.ptr; ctx.beginPath(); ctx.arc(h.x, h.y, this.px(3.5), 0, TAU); ctx.fill();
          return;
        }
        ctx.moveTo(from.x, from.y);
        ctx.bezierCurveTo(mx, from.y, mx, end.y, end.x, end.y);
        ctx.stroke();
        // запись через указатель: по стрелке бежит импульс
        const d = live && this.scene.derefs.find(x => x.from === o.id && x.to === tc.o.id && this.t - x.at < 700);
        if (d) {
          const u = ease((this.t - d.at) / 700), q = bez(u);
          ctx.fillStyle = alpha(C.yellow, 0.3); ctx.beginPath(); ctx.arc(q.x, q.y, this.px(9), 0, TAU); ctx.fill();
          ctx.fillStyle = C.yellow; ctx.beginPath(); ctx.arc(q.x, q.y, this.px(4), 0, TAU); ctx.fill();
          if (u > 0.85) { this.ctx.strokeStyle = alpha(C.yellow, (1 - u) * 4); this.ctx.lineWidth = this.px(1.5); this.rect(tc.x - 2, tc.y - 2, tc.w + 4, tc.h + 4, { stroke: alpha(C.yellow, (1 - u) * 5), r: 8 }); }
          ctx.strokeStyle = sel ? alpha(C.ptr, 0.95) : alpha(C.ptr, 0.45);
          ctx.lineWidth = this.px(sel ? 1.5 : 1);
        }
        const ang = Math.atan2(end.y - end.y, end.x - mx);
        ctx.beginPath();
        ctx.moveTo(end.x, end.y);
        ctx.lineTo(end.x - Math.cos(ang - 0.4) * 8, end.y - Math.sin(ang - 0.4) * 8);
        ctx.moveTo(end.x, end.y);
        ctx.lineTo(end.x - Math.cos(ang + 0.4) * 8, end.y - Math.sin(ang + 0.4) * 8);
        ctx.stroke();
      });
    }
  }

  /** Цепочка вызовов: «бегущий» пунктир от строки вызова к кадру работающей функции. */
  drawCallChain(L) {
    if (settings.get('run.anims') === false) return;
    const ctx = this.ctx;
    for (const b of L.frames.values()) {
      const fr = b.fr;
      if (fr.ended || !fr.parentId || fr.func === 'main' || !L.frames.get(fr.parentId)) continue;
      const p0 = this.anchor({ frameLine: fr.parentId }, L);
      if (!p0) continue;
      const p1 = { x: b.x + 2, y: b.y + 20 };
      const mx = Math.max(p0.x, p1.x) + 50;
      ctx.save();
      ctx.strokeStyle = alpha('#b08cff', 0.55);
      ctx.lineWidth = this.px(1.4);
      ctx.setLineDash([this.px(6), this.px(5)]);
      ctx.lineDashOffset = -this.t / 40 / this.cam.zoom;
      ctx.beginPath(); ctx.moveTo(p0.x, p0.y); ctx.bezierCurveTo(mx, p0.y, mx, p1.y - 40, p1.x, p1.y); ctx.stroke();
      ctx.setLineDash([]);
      ctx.fillStyle = alpha('#b08cff', 0.8);
      ctx.beginPath(); ctx.arc(p0.x, p0.y, this.px(3), 0, TAU); ctx.fill();
      ctx.restore();
    }
  }

  /** Переполнение: красное кольцо прокручивается вокруг значения, подпись «было → стало». */
  drawOverflow(c, o) {
    const v = o.ui?.ovf;
    if (!v || settings.get('run.anims') === false) return;
    const age = this.t - v.at;
    if (age < 0 || age > 2200) return;
    const ctx = this.ctx;
    let cx = c.x + 24, cy = c.y + 36;
    if (o.shape === 'array' && v.cell >= 0) { const p = this.cellAnchor(c, v.cell); cx = p.x; cy = p.y; }
    const k = ease(clamp(age / 900, 0, 1)), fade = age > 1600 ? 1 - (age - 1600) / 600 : 1;
    ctx.save();
    ctx.globalAlpha *= fade;
    // карточка вспыхивает красным
    this.rect(c.x - 2, c.y - 2, c.w + 4, c.h + 4, { stroke: alpha(C.red, 0.7 * (1 - k * 0.6)), r: 8 });
    // кольцо-«спидометр»: значение пробегает весь круг диапазона и начинается заново
    const r = 15;
    ctx.strokeStyle = alpha(C.red, 0.25); ctx.lineWidth = this.px(3);
    ctx.beginPath(); ctx.arc(cx, cy, r, 0, TAU); ctx.stroke();
    ctx.strokeStyle = C.red;
    ctx.beginPath(); ctx.arc(cx, cy, r, -Math.PI / 2, -Math.PI / 2 + TAU * k); ctx.stroke();
    const ang = -Math.PI / 2 + TAU * k;
    ctx.fillStyle = C.red; ctx.beginPath(); ctx.arc(cx + Math.cos(ang) * r, cy + Math.sin(ang) * r, this.px(3), 0, TAU); ctx.fill();
    const s = `переполнение: ${shortVal(String(v.from))} → ${shortVal(String(v.to))}`;
    this.font(10.5, 600);
    const tw = Math.min(this.ctx.measureText(s).width + 14, c.w + 60);
    this.rect(c.x + c.w / 2 - tw / 2, c.y - 24, tw, 18, { fill: alpha(C.red, 0.16), stroke: alpha(C.red, 0.6), r: 9 });
    this.text(s, c.x + c.w / 2, c.y - 15, { size: 10.5, weight: 600, color: C.red, align: 'center', maxW: tw - 10 });
    ctx.restore();
  }

  /** Обмен значений: две дуги навстречу друг другу между ячейками/переменными и подпись «⇄ обмен». */
  drawSwap(L) {
    const sw = this.scene.swap;
    if (!sw || settings.get('run.anims') === false) return;
    const age = this.t - sw.at;
    if (age < 0 || age > 1600) return;
    const pa = this.swapPoint(sw.a, L), pb = this.swapPoint(sw.b, L);
    if (!pa || !pb) return;
    const ctx = this.ctx;
    const k = ease(clamp(age / 700, 0, 1)), fade = age > 1100 ? 1 - (age - 1100) / 500 : 1;
    const dx = pb.x - pa.x, dist = Math.max(30, Math.hypot(dx, pb.y - pa.y));
    const lift = Math.max(28, Math.min(60, dist * 0.45));
    const arc = (p0, p1, up, col, label) => {
      const cx = (p0.x + p1.x) / 2, cy = (p0.y + p1.y) / 2 + (up ? -lift : lift);
      ctx.strokeStyle = alpha(col, 0.8 * fade); ctx.lineWidth = this.px(1.6);
      ctx.beginPath(); ctx.moveTo(p0.x, p0.y);
      const steps = 16;
      for (let s = 1; s <= steps * k; s++) { const u = s / steps, v = 1 - u; ctx.lineTo(v * v * p0.x + 2 * v * u * cx + u * u * p1.x, v * v * p0.y + 2 * v * u * cy + u * u * p1.y); }
      ctx.stroke();
      const v = 1 - k, hx = v * v * p0.x + 2 * v * k * cx + k * k * p1.x, hy = v * v * p0.y + 2 * v * k * cy + k * k * p1.y;
      ctx.save(); ctx.globalAlpha *= fade;
      this.font(10.5, 600);
      const s = this.fit(String(label), 80), tw = this.ctx.measureText(s).width + 10;
      this.rect(hx - tw / 2, hy - 9, tw, 18, { fill: C.bg, stroke: alpha(col, 0.8), r: 9 });
      this.text(s, hx, hy, { size: 10.5, weight: 600, color: col, align: 'center' });
      ctx.restore();
    };
    arc(pa, pb, true, C.yellow, sw.y);
    arc(pb, pa, false, C.accent, sw.x);
    ctx.save(); ctx.globalAlpha *= fade;
    this.text('⇄ обмен', (pa.x + pb.x) / 2, Math.min(pa.y, pb.y) - lift - 14, { size: 11, weight: 600, color: C.yellow, align: 'center', mono: false });
    ctx.restore();
  }
  swapPoint(ref, L) {
    const c = L.cards.get(ref.obj);
    if (!c) return null;
    if (ref.cell != null && c.o.shape === 'array') { const p = this.cellAnchor(c, ref.cell); return { x: p.x, y: p.y - 4 }; }
    return { x: c.x + c.w / 2, y: c.y + c.h / 2 };
  }

  cellAnchor(c, i) {
    const o = c.o;
    if (o.shape === 'scalar' || i == null || i < 0) return { x: c.x + c.w, y: c.y + c.h / 2 };
    if (o.shape === 'record') return { x: c.x + c.w, y: c.y + 34 + i * 22 + 11 };
    const perRow = Math.max(1, Math.floor((c.w - 40) / G.cellW));
    return { x: c.x + 14 + (i % perRow) * G.cellW + G.cellW / 2, y: c.y + 34 + Math.floor(i / perRow) * (G.cellH + 16) + 12 };
  }

  anchor(ref, L) {
    if (!ref) return null;
    if (ref.obj) {
      const c = L.cards.get(ref.obj);
      if (!c) return null;
      if (ref.cell != null && c.o.shape !== 'scalar') { const p = this.cellAnchor(c, ref.cell); return { x: p.x - 10, y: p.y }; }
      return { x: c.x + c.w / 2, y: c.y + c.h / 2 };
    }
    const comp = L.computer;
    if (ref.screen) return { x: comp.x + 250, y: comp.y + 36 + comp.screenLines * 10 + 16 };
    if (ref.input) return { x: comp.x + comp.w - 140, y: comp.y + 80 };
    if (ref.core) return { x: comp.x + comp.w / 2, y: comp.y + comp.h };
    if (ref.frame) { const b = L.frames.get(ref.frame); return b ? { x: b.x + b.w / 2, y: b.y + 20 } : null; }
    if (ref.frameLine) { const b = L.frames.get(ref.frameLine); return b ? { x: b.codeX + b.codeW, y: b.codeY + (b.fr.curLine - b.fr.span.start) * G.lineH + G.lineH / 2 } : null; }
    return null;
  }

  drawAnim(a, L) {
    const t = (this.t - a.t0) / a.dur;
    if (t < 0 || t > 1 || a.type !== 'beam') return;
    const p0 = this.anchor(a.from, L), p1 = this.anchor(a.to, L);
    if (!p0 || !p1) return;
    const ctx = this.ctx;
    const k = ease(Math.min(1, t * 1.3));
    const hx = p0.x + (p1.x - p0.x) * k, hy = p0.y + (p1.y - p0.y) * k;
    const fade = t > 0.75 ? 1 - (t - 0.75) / 0.25 : 1;
    ctx.save();
    ctx.globalAlpha = fade;
    ctx.strokeStyle = alpha(a.color, 0.7);
    ctx.lineWidth = this.px(1.2);
    ctx.setLineDash([this.px(4), this.px(3)]);
    ctx.beginPath(); ctx.moveTo(p0.x, p0.y); ctx.lineTo(hx, hy); ctx.stroke();
    ctx.setLineDash([]);
    ctx.fillStyle = a.color;
    ctx.beginPath(); ctx.arc(hx, hy, this.px(3), 0, TAU); ctx.fill();
    if (a.label && k < 1) {
      this.font(11);
      const s = this.fit(String(a.label).replace(/\n/g, '↵'), 180);
      const w = this.ctx.measureText(s).width + 10;
      this.rect(hx + 8, hy - 20, w, 18, { fill: C.bg, stroke: alpha(a.color, 0.7), r: 3 });
      this.text(s, hx + 13, hy - 11, { size: 11, color: a.color });
    }
    ctx.restore();
  }
}

function typeDesc(t) {
  const m = {
    int: 'целые числа', 'unsigned int': 'целые ≥ 0', short: 'короткие целые', long: 'большие целые', 'long long': 'большие целые',
    'unsigned long': 'большие целые ≥ 0', size_t: 'размеры/количества', char: 'символ (код)', 'unsigned char': 'байт 0…255',
    float: 'дробные, ~7 цифр', double: 'дробные, ~15 цифр', _Bool: 'логическое 0/1', bool: 'логическое 0/1',
  };
  if (m[t]) return m[t];
  if (t.startsWith('enum')) return 'перечисление (целое)';
  if (t.includes('*')) return 'адрес';
  return '';
}
