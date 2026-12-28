// What the agent bridge runs inside a page. Each builder returns source text.

/**
 * `find(target)`: `@e3` from a snapshot, `text=Save` for the smallest visible
 * element saying so, or a CSS selector.
 */
const FIND = `const visible = (el) => {
  const box = el.getBoundingClientRect();
  return box.width > 0 && box.height > 0 && getComputedStyle(el).visibility !== 'hidden';
};
const words = (el) => (el.innerText || el.textContent || '').replace(/\\s+/g, ' ').trim();
const find = (target) => {
  const ref = /^@?(e\\d+)$/.exec(target);
  if (ref) return document.querySelector('[data-mc-ref="' + ref[1] + '"]');
  if (!target.startsWith('text=')) return document.querySelector(target);
  const wanted = target.slice(5).trim().toLowerCase();
  const said = [...document.body.querySelectorAll('*')].filter((el) => visible(el) && words(el).toLowerCase().includes(wanted));
  const exact = said.filter((el) => words(el).toLowerCase() === wanted);
  return (exact.length ? exact : said).filter((el, _, all) => !all.some((other) => other !== el && el.contains(other)))[0] || null;
};
const name = (el) => {
  const text = words(el).slice(0, 60);
  const own = el.id ? '#' + el.id : typeof el.className === 'string' && el.className ? '.' + el.className.trim().split(/\\s+/)[0] : '';
  return el.tagName.toLowerCase() + own + (text ? ' ' + JSON.stringify(text) : '');
};
const missing = (target) => ({ ok: false, status: 404, error: 'No element matches ' + target + '. Take a new snapshot.' });`;

const run = (target: string, body: string) =>
  `(async () => {
${FIND}
const target = ${JSON.stringify(target.trim())};
let el;
try { el = find(target); } catch { return { ok: false, status: 400, error: 'Not a valid selector: ' + target }; }
if (!el) return missing(target);
${body}
})()`;

const SETTLE = `el.scrollIntoViewIfNeeded ? el.scrollIntoViewIfNeeded(true) : el.scrollIntoView({ block: 'center' });
const place = () => { const r = [...el.getClientRects()].find((box) => box.width > 0 && box.height > 0); return r ? [r.left, r.top, r.width, r.height] : null; };
let box = place();
// An element that is still moving would be missed.
for (let i = 0; i < 20; i++) {
  await new Promise((done) => setTimeout(done, 40));
  const next = place();
  if (String(next) === String(box)) break;
  box = next;
}`;

/** Where to put the pointer on an element, once it is in view and still. */
export const pointScript = (target: string, mustReceive: boolean) =>
  run(
    target,
    `${SETTLE}
if (!box) return { ok: false, status: 409, error: name(el) + ' is not visible' };
const x = Math.min(Math.max(box[0] + box[2] / 2, 0), innerWidth - 1);
const y = Math.min(Math.max(box[1] + box[3] / 2, 0), innerHeight - 1);
if (${mustReceive}) {
  if (el.matches(':disabled') || el.getAttribute('aria-disabled') === 'true') return { ok: false, status: 409, error: name(el) + ' is disabled' };
  let hit = document.elementFromPoint(x, y);
  while (hit && hit.shadowRoot && hit.shadowRoot.elementFromPoint(x, y) && hit.shadowRoot.elementFromPoint(x, y) !== hit) hit = hit.shadowRoot.elementFromPoint(x, y);
  const label = hit && hit.closest('label');
  const reached = hit && (el.contains(hit) || hit.contains(el) && hit.tagName === 'LABEL' || (label && label.control === el) || (hit.getRootNode().host && el.contains(hit.getRootNode().host)));
  if (!reached) return { ok: false, status: 409, error: name(el) + ' cannot be clicked: ' + (hit ? name(hit) + ' covers it' : 'it is off screen') };
}
const view = { x: scrollX, y: scrollY, width: innerWidth, height: innerHeight };
return { ok: true, x, y, box: { x: box[0] + scrollX, y: box[1] + scrollY, width: box[2], height: box[3] }, view, element: name(el), checked: 'checked' in el ? el.checked : el.getAttribute('aria-checked') === 'true' };`,
  );

export const fillScript = (target: string, value: string) =>
  run(
    target,
    `const value = ${JSON.stringify(value)};
if (el.matches(':disabled') || el.readOnly) return { ok: false, status: 409, error: name(el) + ' cannot be edited' };
el.scrollIntoViewIfNeeded && el.scrollIntoViewIfNeeded(true);
el.focus();
if (el instanceof HTMLSelectElement) {
  const option = [...el.options].find((item) => item.value === value) || [...el.options].find((item) => item.label.trim() === value.trim());
  if (!option) return { ok: false, status: 404, error: 'No such option. There is: ' + [...el.options].map((item) => item.label.trim()).join(', ') };
  el.value = option.value;
} else if (el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement) {
  // React listens to the prototype's setter, not to the property.
  Object.getOwnPropertyDescriptor(Object.getPrototypeOf(el), 'value').set.call(el, value);
} else if (el.isContentEditable) {
  getSelection().selectAllChildren(el);
  document.execCommand('insertText', false, value);
  return { ok: true, element: name(el), value: words(el) };
} else return { ok: false, status: 409, error: name(el) + ' is not a field' };
el.dispatchEvent(new Event('input', { bubbles: true }));
el.dispatchEvent(new Event('change', { bubbles: true }));
await new Promise((done) => setTimeout(done, 0));
return { ok: true, element: name(el).replace(/ ".*/, ''), value: el.type === 'password' ? undefined : el.value };`,
  );

/** What an element says and how it stands. */
export const describeScript = (target: string) =>
  run(
    target,
    `const r = el.getBoundingClientRect();
const style = getComputedStyle(el);
return {
  ok: true,
  element: name(el),
  count: /^(@?e\\d+$|text=)/.test(target) ? 1 : document.querySelectorAll(target).length,
  text: words(el).slice(0, 4000),
  value: 'value' in el && el.type !== 'password' ? el.value : undefined,
  checked: 'checked' in el ? el.checked : undefined,
  visible: visible(el),
  enabled: !el.matches(':disabled') && el.getAttribute('aria-disabled') !== 'true',
  focused: document.activeElement === el,
  inView: r.bottom > 0 && r.right > 0 && r.top < innerHeight && r.left < innerWidth,
  box: { x: Math.round(r.left), y: Math.round(r.top), width: Math.round(r.width), height: Math.round(r.height) },
  attributes: Object.fromEntries([...el.attributes].filter((item) => item.name !== 'data-mc-ref').map((item) => [item.name, item.value.slice(0, 300)])),
  style: { color: style.color, background: style.backgroundColor, font: style.fontSize + '/' + style.lineHeight + ' ' + style.fontWeight, opacity: style.opacity },
};`,
  );

/**
 * What a person would notice at this width: a page that scrolls sideways, text
 * cut by its container, pictures that did not load.
 */
export const AUDIT_SCRIPT = `(() => {
${FIND}
const doc = document.documentElement;
const width = doc.clientWidth;
const scrolls = (value) => value === 'auto' || value === 'scroll';
const hides = (value) => value === 'hidden' || value === 'clip';
const cut = [];
const wide = [];
const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
const seen = new Set();
for (let node = walker.nextNode(); node && cut.length < 20; node = walker.nextNode()) {
  const el = node.parentElement;
  if (!node.data.trim() || !el || seen.has(el) || /^(SCRIPT|STYLE|NOSCRIPT|TEMPLATE)$/.test(el.tagName)) continue;
  seen.add(el);
  if (!el.checkVisibility({ opacityProperty: true, visibilityProperty: true })) continue;
  const range = document.createRange();
  range.selectNodeContents(node);
  const text = range.getBoundingClientRect();
  if (text.width < 2 || text.height < 2) continue;
  for (let box = el; box && box !== document.body; box = box.parentElement) {
    const style = getComputedStyle(box);
    const r = box.getBoundingClientRect();
    // One pixel boxes hold text meant for screen readers only.
    if (r.width <= 2 || r.height <= 2 || (style.clipPath !== 'none' && style.position === 'absolute')) break;
    const x = hides(style.overflowX) ? Math.max(text.right - r.right, r.left - text.left) : 0;
    const y = hides(style.overflowY) ? Math.max(text.bottom - r.bottom, r.top - text.top) : 0;
    if (x > 1 || y > 3) {
      cut.push({ element: name(el), text: node.data.trim().replace(/\\s+/g, ' ').slice(0, 120), by: name(box).replace(/ ".*/, ''), pixels: Math.round(Math.max(x, y)), ellipsis: style.textOverflow === 'ellipsis' || style.webkitLineClamp !== 'none' });
      break;
    }
    if (scrolls(style.overflowX) || scrolls(style.overflowY) || style.position === 'fixed') break;
  }
}
const sideways = doc.scrollWidth - width;
if (sideways > 1) {
  for (const el of document.body.querySelectorAll('*')) {
    if (wide.length >= 5) break;
    const r = el.getBoundingClientRect();
    if (r.width > 0 && r.right + scrollX > width + 1 && ![...el.children].some((child) => child.getBoundingClientRect().right + scrollX > width + 1)) wide.push(name(el));
  }
}
return {
  url: location.href,
  title: document.title,
  width: innerWidth,
  height: innerHeight,
  scrollsSideways: sideways > 1 ? { pixels: sideways, because: wide } : null,
  cutText: cut,
  brokenImages: [...document.images].filter((img) => img.complete && img.src && !img.naturalWidth).map((img) => img.src.slice(0, 200)).slice(0, 10),
};
})()`;

/**
 * Scroll there at once and wait for it to be drawn. Bars that stay in place
 * would show up again in each picture of a long page, so all but the first go
 * without them.
 */
export const scrollScript = (top: number, hideFixed: boolean) => `(async () => {
  for (const el of document.querySelectorAll('[data-mc-fixed]')) { el.style.visibility = el.dataset.mcFixed; delete el.dataset.mcFixed; }
  if (${hideFixed}) for (const el of document.body.querySelectorAll('*')) {
    if (!/fixed|sticky/.test(getComputedStyle(el).position)) continue;
    el.dataset.mcFixed = el.style.visibility;
    el.style.visibility = 'hidden';
  }
  scrollTo({ top: ${top}, behavior: 'instant' });
  await new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done)));
  return Math.round(scrollY);
})()`;

const INTERACTIVE = `a[href],button,input,textarea,select,summary,[role="button"],[role="link"],[role="textbox"],[role="checkbox"],[role="radio"],[role="tab"],[role="menuitem"],[role="option"],[role="combobox"],[role="switch"],[role="slider"],[contenteditable="true"],[tabindex]:not([tabindex="-1"])`;
const SEMANTIC = `h1,h2,h3,h4,h5,h6,label,p,li,th,td,[role="heading"],[role="alert"],[role="status"],[role="dialog"],img[alt]`;

/** List what is on the page and give each line a ref to act on. */
export const snapshotScript = (interactiveOnly: boolean) => `(() => {
  const interactive = ${JSON.stringify(INTERACTIVE)};
  const selector = ${JSON.stringify(interactiveOnly ? INTERACTIVE : `${INTERACTIVE},${SEMANTIC}`)};
  document.querySelectorAll('[data-mc-ref]').forEach((el) => el.removeAttribute('data-mc-ref'));
  const lines = [];
  let left = 0;
  for (const el of document.querySelectorAll(selector)) {
    const box = el.getBoundingClientRect();
    if (box.width <= 0 || box.height <= 0 || !el.checkVisibility({ opacityProperty: true, visibilityProperty: true })) continue;
    const text = (el.getAttribute('aria-label') || el.getAttribute('placeholder') || el.getAttribute('alt') || el.innerText || el.textContent || '').replace(/\\s+/g, ' ').trim().slice(0, 120);
    if (!text && !el.matches(interactive)) continue;
    if (lines.length >= 300) { left += 1; continue; }
    const ref = 'e' + (lines.length + 1);
    el.setAttribute('data-mc-ref', ref);
    const extra = [];
    if (el instanceof HTMLInputElement) extra.push('type=' + el.type);
    if ('value' in el && typeof el.value === 'string' && el.value && el.type !== 'password' && el.tagName !== 'BUTTON') extra.push('value=' + JSON.stringify(el.value.slice(0, 60)));
    if (el.type === 'checkbox' || el.type === 'radio') extra.push(el.checked ? 'checked' : 'unchecked');
    for (const state of ['aria-checked', 'aria-selected', 'aria-expanded', 'aria-pressed', 'aria-current', 'aria-valuenow']) {
      if (el.hasAttribute(state)) extra.push(state.slice(5) + '=' + el.getAttribute(state));
    }
    if (el instanceof HTMLAnchorElement) extra.push('href=' + JSON.stringify((el.getAttribute('href') || '').slice(0, 80)));
    if (el.matches(':disabled') || el.getAttribute('aria-disabled') === 'true') extra.push('disabled');
    if (document.activeElement === el) extra.push('focused');
    lines.push('[' + ref + '] ' + (el.getAttribute('role') || el.tagName.toLowerCase()) + (text ? ' ' + JSON.stringify(text) : '') + (extra.length ? ' ' + extra.join(' ') : ''));
  }
  if (left) lines.push('... ' + left + ' more elements not listed');
  return { url: location.href, title: document.title, count: lines.length, snapshot: lines.join('\\n') };
})()`;
