// The agent's hand on a page. A real mouse press takes the keyboard away from
// the person, whatever they are typing in and however it is sent, so presses
// happen inside the page: the same events in the same order, then what the
// browser would have done with them.

/** Installs `hand` in the page once; it remembers what it holds. */
const HAND = `const key = Symbol.for('multica.hand');
const hand = window[key] || (() => {
  const tick = (ms = 0) => new Promise((done) => setTimeout(done, ms));
  let held = null;
  let captured = null;

  // The page at a point: frames of the same site are part of it.
  const reach = (x, y) => {
    let doc = document;
    const frame = { left: 0, top: 0, scale: 1 };
    for (;;) {
      const px = (x - frame.left) / frame.scale;
      const py = (y - frame.top) / frame.scale;
      let el = doc.elementFromPoint(px, py);
      while (el && el.shadowRoot) {
        const inner = el.shadowRoot.elementFromPoint(px, py);
        if (!inner || inner === el) break;
        el = inner;
      }
      if (!el || !/^I?FRAME$/.test(el.tagName)) return { el, doc, frame };
      if (!el.contentDocument) return { el, doc, frame, closed: true };
      const box = el.getBoundingClientRect();
      const scale = box.width / el.offsetWidth || 1;
      frame.left += (box.left + el.clientLeft * scale) * frame.scale;
      frame.top += (box.top + el.clientTop * scale) * frame.scale;
      frame.scale *= scale;
      doc = el.contentDocument;
    }
  };

  const at = (x, y) => ({ clientX: (x - held.frame.left) / held.frame.scale, clientY: (y - held.frame.top) / held.frame.scale });
  const under = (x, y) => {
    const { clientX, clientY } = at(x, y);
    let el = held.doc.elementFromPoint(clientX, clientY);
    while (el && el.shadowRoot) {
      const inner = el.shadowRoot.elementFromPoint(clientX, clientY);
      if (!inner || inner === el) break;
      el = inner;
    }
    return el || held.doc.documentElement;
  };

  const send = (el, type, x, y, more = {}) => {
    const { view } = held;
    const bubbles = !/enter$|leave$/.test(type);
    const init = {
      bubbles, cancelable: bubbles, composed: true, view, ...at(x, y),
      screenX: view.screenX + x, screenY: view.screenY + y,
      button: 0, buttons: held.pressed ? 1 : 0, ...more,
    };
    if (!/^pointer|^click$/.test(type)) return el.dispatchEvent(new view.MouseEvent(type, init));
    return el.dispatchEvent(new view.PointerEvent(type, { ...init, pointerId: 1, pointerType: 'mouse', isPrimary: true, pressure: held.pressed ? 0.5 : 0 }));
  };

  // Moving from one element to another, for menus and drop targets.
  const cross = (to, x, y) => {
    const from = held.over;
    if (from === to) return;
    held.over = to;
    const chain = (el) => { const all = []; for (; el; el = el.parentElement || (el.getRootNode() || {}).host) all.push(el); return all; };
    const left = chain(from);
    const entered = chain(to);
    for (const kind of held.quiet ? ['pointer'] : ['pointer', 'mouse']) {
      const more = { button: kind === 'pointer' ? -1 : 0 };
      if (from) send(from, kind + 'out', x, y, { ...more, relatedTarget: to });
      for (const el of left) if (!entered.includes(el)) send(el, kind + 'leave', x, y, { ...more, relatedTarget: to });
      send(to, kind + 'over', x, y, { ...more, relatedTarget: from });
      for (const el of [...entered].reverse()) if (!left.includes(el)) send(el, kind + 'enter', x, y, { ...more, relatedTarget: from });
    }
  };

  // The browser only lets an element capture a mouse it saw pressed.
  const lend = (view) => {
    const proto = view.Element.prototype;
    const own = ['setPointerCapture', 'releasePointerCapture', 'hasPointerCapture'].map((name) => [name, proto[name]]);
    proto.setPointerCapture = function (id) {
      if (id !== 1) return own[0][1].call(this, id);
      if (captured === this) return;
      captured = this;
      queueMicrotask(() => this.dispatchEvent(new view.PointerEvent('gotpointercapture', { bubbles: true, composed: true, pointerId: 1, pointerType: 'mouse', isPrimary: true })));
    };
    const drop = (el) => {
      if (captured !== el) return;
      captured = null;
      el.dispatchEvent(new view.PointerEvent('lostpointercapture', { bubbles: true, composed: true, pointerId: 1, pointerType: 'mouse', isPrimary: true }));
    };
    proto.releasePointerCapture = function (id) { return id === 1 ? drop(this) : own[1][1].call(this, id); };
    proto.hasPointerCapture = function (id) { return id === 1 ? captured === this : own[2][1].call(this, id); };
    // The real mouse is elsewhere, with no button down: that would end a drag.
    const names = ['move', 'over', 'out', 'enter', 'leave'].flatMap((name) => ['pointer' + name, 'mouse' + name]);
    const mute = (event) => { if (event.isTrusted) event.stopImmediatePropagation(); };
    for (const name of names) view.addEventListener(name, mute, true);
    return () => {
      if (captured) drop(captured);
      for (const [name, method] of own) proto[name] = method;
      for (const name of names) view.removeEventListener(name, mute, true);
    };
  };

  const caret = (x, y) => {
    const { clientX, clientY } = at(x, y);
    return held.doc.caretRangeFromPoint(clientX, clientY);
  };

  const slide = (el, x) => {
    const box = el.getBoundingClientRect();
    const min = Number(el.min || 0);
    const max = Number(el.max || 100);
    const thumb = 16;
    const part = Math.min(1, Math.max(0, (at(x, 0).clientX - box.left - thumb / 2) / (box.width - thumb)));
    const before = el.value;
    Object.getOwnPropertyDescriptor(held.view.HTMLInputElement.prototype, 'value').set.call(el, String(min + part * (max - min)));
    if (el.value !== before) el.dispatchEvent(new held.view.Event('input', { bubbles: true, composed: true }));
  };

  const down = async (x, y, count = 1) => {
    if (held) await up(x, y);
    const { el, doc, frame, closed } = reach(x, y);
    if (!el) return { ok: false, status: 409, error: 'There is nothing to press there' };
    if (closed) return { ok: false, status: 409, error: 'This point is in a frame from another site. Open the address of the frame in the page to use it: ' + (el.src || 'it has none') };
    // Lists and color pickers are drawn by the system, on top of the person's work.
    const picker = el.closest('select,input[type="color"]');
    if (picker) return { ok: false, status: 409, error: 'A ' + (picker.tagName === 'SELECT' ? 'list' : 'color') + ' opens outside the page. Use multica-browser fill with the value you want.' };
    const view = doc.defaultView;
    held = { el, doc, frame, view, x, y, pressed: true, over: el, count, dead: Boolean(el.closest(':disabled')) };
    held.giveBack = lend(view);
    held.quiet = !send(el, 'pointerdown', x, y);
    await tick();
    if (held.dead || held.quiet) return { ok: true };
    const go = send(el, 'mousedown', x, y, { detail: count });
    await tick();
    if (!go || !el.isConnected) return { ok: true };
    const slider = el.closest('input[type="range"]');
    held.source = slider ? null : dragged(el);
    let field = el;
    while (field && !(field.matches('a[href],button,input,select,textarea,summary,iframe,[tabindex],[contenteditable]:not([contenteditable="false"])') && !field.matches(':disabled'))) field = field.parentElement || field.getRootNode().host;
    if (field) field.focus({ preventScroll: true });
    else if (!el.closest('label') && doc.activeElement && doc.activeElement !== doc.body) doc.activeElement.blur();
    if (slider) {
      held.slider = slider;
      held.was = slider.value;
      slide(slider, x);
    } else if (field && field.matches('input,textarea')) {
      try { field.setSelectionRange(field.value.length, field.value.length); } catch {}
    } else if (!held.source && !el.closest('button') && view.getComputedStyle(el).userSelect !== 'none') {
      const start = caret(x, y);
      if (start) {
        view.getSelection().collapse(start.startContainer, start.startOffset);
        held.text = start;
      }
    }
    await tick();
    return { ok: true };
  };

  const dragged = (el) => {
    for (; el; el = el.parentElement) if (el.draggable) return el;
    return null;
  };

  const carry = (el, type, x, y) =>
    el.dispatchEvent(new held.view.DragEvent(type, { bubbles: true, cancelable: !/leave|end/.test(type), composed: true, view: held.view, ...at(x, y), buttons: /end|drop/.test(type) ? 0 : 1, dataTransfer: held.data }));

  const move = async (x, y) => {
    if (!held) return { ok: true };
    if (held.source && !held.data && Math.hypot(x - held.x, y - held.y) > 4) {
      held.data = new held.view.DataTransfer();
      const { source } = held;
      if (source.href) held.data.setData('text/uri-list', source.href);
      if (carry(source, 'dragstart', held.x, held.y)) {
        held.carrying = true;
        send(captured || held.el, 'pointercancel', x, y);
        captured = null;
      } else held.source = null;
      await tick();
    }
    const el = under(x, y);
    if (held.carrying) {
      carry(held.source, 'drag', x, y);
      if (el !== held.onto) {
        carry(el, 'dragenter', x, y);
        if (held.onto) carry(held.onto, 'dragleave', x, y);
        held.onto = el;
      }
      held.welcome = !carry(el, 'dragover', x, y);
    } else {
      const to = captured || el;
      cross(to, x, y);
      send(to, 'pointermove', x, y, { button: -1 });
      if (!held.quiet) send(captured || el, 'mousemove', x, y);
      if (held.slider) slide(held.slider, x);
      if (held.text) {
        const end = caret(x, y);
        if (end) held.view.getSelection().setBaseAndExtent(held.text.startContainer, held.text.startOffset, end.startContainer, end.startOffset);
      }
    }
    await tick(16);
    return { ok: true };
  };

  const up = async (x, y) => {
    if (!held) return { ok: true };
    const { el, view, count, source, giveBack } = held;
    const now = under(x, y);
    held.pressed = false;
    try {
      if (held.carrying) {
        if (held.welcome) carry(now, 'drop', x, y);
        else carry(now, 'dragleave', x, y);
        await tick();
        carry(source, 'dragend', x, y);
        return { ok: true };
      }
      const to = captured || now;
      send(to, 'pointerup', x, y);
      if (!held.quiet && !held.dead) send(to, 'mouseup', x, y, { detail: count });
      if (held.slider && held.slider.value !== held.was) held.slider.dispatchEvent(new view.Event('change', { bubbles: true }));
      // Pressed on one element and let go on another, both inside a third: that one is clicked.
      let hit = captured || now;
      while (hit && !hit.contains(el) && !(hit.shadowRoot && el.getRootNode().host === hit)) hit = hit.parentElement || hit.getRootNode().host;
      if (captured) await tick();
      giveBack();
      await tick();
      if (!hit || held.dead || !hit.isConnected) return { ok: true };
      send(hit, 'click', x, y, { detail: count });
      await tick();
      if (count === 2 && hit.isConnected) send(hit, 'dblclick', x, y, { detail: 2 });
      return { ok: true };
    } finally {
      giveBack();
      held = null;
      await tick();
    }
  };

  const api = { down, move, up };
  Object.defineProperty(window, key, { value: api });
  return api;
})();`;

export interface HandMove {
  do: "down" | "move" | "up";
  x: number;
  y: number;
  count?: number;
}

/** Points are in the page's own pixels. Stops at the first thing that fails. */
export const handScript = (moves: HandMove[]) => `(async () => {
${HAND}
for (const { do: act, x, y, count } of ${JSON.stringify(moves)}) {
  const outcome = await hand[act](x, y, count);
  if (!outcome.ok) return outcome;
}
return { ok: true };
})()`;
