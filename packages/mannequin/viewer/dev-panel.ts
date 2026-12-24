/**
 * The character-creator panel for trying the mannequin in a browser: base, body type, pose, shape sliders, finish and
 * backdrop. Floats over the viewer at viewer.html?dev=1, or docks into the playground page's #mq-panel. The app has
 * its own native editor; this panel only sends the same ViewerCommands.
 */
import { DEFAULT_SHAPE, PRESETS, SHAPE_KEYS, TONES, TONE_KEYS, heightCm, shapeLabel, type Base, type Shape } from '../src/body';
import { POSES, type PoseId } from '../src/poses';
import type { Backdrop, ViewerCommand } from '../src/protocol';

export type PanelState = { shape: Shape; pose: PoseId; backdrop: Backdrop; preset: string };

// I Styles tokens: ivory and porcelain, ink for actions, olive for focus. The page may set --bg, --card, --well,
// --ink, --ink2, --line and --brand (light and dark); these are the fallbacks.
const css = `
.mq-panel{--p-ink:var(--ink,#17160F);--p-ink2:var(--ink2,#6B665B);--p-card:var(--card,#FFFFFF);--p-well:var(--well,#EFE9E0);
  --p-line:var(--line,rgba(23,22,15,.10));--p-brand:var(--brand,#3D481E);color:var(--p-ink);
  font:15px/1.4 -apple-system,BlinkMacSystemFont,"SF Pro Text",Inter,"Segoe UI",Roboto,sans-serif}
.mq-panel.float{position:fixed;right:16px;top:16px;bottom:16px;width:340px;overflow:auto;padding:22px 20px 26px;
  background:rgba(248,245,239,.9);backdrop-filter:blur(18px);-webkit-backdrop-filter:blur(18px);border-radius:24px;
  box-shadow:0 16px 48px rgba(40,32,16,.14)}
.mq-panel.dock{padding:22px max(16px,min(4vw,28px)) 32px}
.mq-panel h2{font-family:inherit;font-size:15px;font-weight:600;line-height:1.2;margin:26px 0 12px}
.mq-panel h2:first-child{margin-top:0}
.mq-seg{display:flex;background:var(--p-well);border-radius:14px;padding:4px;gap:4px}
.mq-seg button{flex:1;min-height:42px;border:0;background:transparent;border-radius:11px;font-family:inherit;font-size:15px;font-weight:600;color:var(--p-ink2);cursor:pointer}
.mq-seg button.on{background:var(--p-card);color:var(--p-ink);box-shadow:0 1px 3px rgba(23,22,15,.10)}
.mq-chips{display:flex;flex-wrap:wrap;gap:8px}
.mq-chips button{min-height:42px;padding:0 16px;border-radius:999px;border:1px solid var(--p-line);background:var(--p-card);
  color:var(--p-ink);font-family:inherit;font-size:14px;font-weight:500;cursor:pointer}
.mq-chips button.on{background:var(--p-ink);border-color:var(--p-ink);color:var(--p-card)}
.mq-row{display:grid;grid-template-columns:88px minmax(0,1fr) 56px;align-items:center;gap:12px;min-height:40px}
.mq-row span{font-size:14px}
.mq-row output{text-align:right;color:var(--p-ink2);font-size:14px;font-variant-numeric:tabular-nums}
.mq-row input{width:100%;height:32px;margin:0;accent-color:var(--p-ink);cursor:pointer}
.mq-tones{display:flex;flex-wrap:wrap;gap:12px}
.mq-tones button{width:40px;height:40px;border-radius:50%;border:3px solid var(--p-card);box-shadow:0 0 0 1px var(--p-line);cursor:pointer}
.mq-tones button.on{box-shadow:0 0 0 2px var(--p-ink)}
.mq-panel button:focus-visible,.mq-panel input:focus-visible{outline:2px solid var(--p-brand);outline-offset:2px}
@media (max-width:700px){.mq-panel.float{left:10px;right:10px;top:auto;bottom:10px;width:auto;max-height:46vh}}
`;

const BACKDROPS: { id: Backdrop; label: string }[] = [{ id: 'studio', label: 'Studio' }, { id: 'gallery', label: 'Gallery' }, { id: 'dusk', label: 'Dusk' }];
const esc = (s: string) => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
const valueText = (k: string, s: Shape) => (k === 'height' ? `${heightCm(s.height, s.base)} cm` : String(Math.round((s as Record<string, number>)[k] * 100)));

export function mountDevPanel(send: (c: ViewerCommand) => void, init: PanelState, host?: HTMLElement, onChange?: (s: PanelState) => void) {
  const st = document.createElement('style');
  st.textContent = css;
  document.head.appendChild(st);
  const el = host ?? document.body.appendChild(document.createElement('div'));
  el.classList.add('mq-panel', host ? 'dock' : 'float');
  let state: PanelState = { ...init, shape: { ...init.shape } };
  let raf = 0;
  const changed = () => onChange?.(JSON.parse(JSON.stringify(state)));
  const pushShape = () => { cancelAnimationFrame(raf); raf = requestAnimationFrame(() => send({ type: 'shape', shape: state.shape })); changed(); };

  function render() {
    const s = state.shape;
    el.innerHTML = `
      <div class="mq-seg" role="group" aria-label="Body">${(['feminine', 'masculine'] as Base[]).map((b) => `<button type="button" id="mq-base-${b}" data-base="${b}" class="${s.base === b ? 'on' : ''}" aria-pressed="${s.base === b}">${b === 'feminine' ? 'Her' : 'Him'}</button>`).join('')}</div>
      <h2>Body type</h2>
      <div class="mq-chips">${PRESETS.filter((p) => p.base === s.base).map((p) => `<button type="button" id="mq-preset-${p.id}" data-preset="${p.id}" class="${state.preset === p.id ? 'on' : ''}" aria-pressed="${state.preset === p.id}">${esc(p.label)}</button>`).join('')}</div>
      <h2>Pose</h2>
      <div class="mq-chips">${POSES.map((p) => `<button type="button" id="mq-pose-${p.id}" data-pose="${p.id}" class="${state.pose === p.id ? 'on' : ''}" aria-pressed="${state.pose === p.id}">${esc(p.label)}</button>`).join('')}</div>
      <h2>Shape</h2>
      ${SHAPE_KEYS.map((k) => `<label class="mq-row"><span>${esc(shapeLabel(k, s.base))}</span><input type="range" id="mq-k-${k}" min="0" max="1" step="0.01" value="${s[k]}" data-k="${k}"><output data-v="${k}">${valueText(k, s)}</output></label>`).join('')}
      <h2>Finish</h2>
      <div class="mq-tones">${TONE_KEYS.map((t) => `<button type="button" id="mq-tone-${t}" title="${esc(TONES[t].label)}" aria-label="${esc(TONES[t].label)}" data-tone="${t}" style="background:${TONES[t].hex}" class="${s.tone === t ? 'on' : ''}" aria-pressed="${s.tone === t}"></button>`).join('')}</div>
      <h2>Backdrop</h2>
      <div class="mq-chips">${BACKDROPS.map((b) => `<button type="button" id="mq-backdrop-${b.id}" data-backdrop="${b.id}" class="${state.backdrop === b.id ? 'on' : ''}" aria-pressed="${state.backdrop === b.id}">${b.label}</button>`).join('')}</div>`;
  }
  render();
  el.addEventListener('input', (e) => {
    const t = e.target as HTMLInputElement;
    const k = t.dataset.k as keyof Shape | undefined;
    if (!k) return;
    (state.shape as Record<string, unknown>)[k] = Number(t.value);
    state.preset = '';
    const v = el.querySelector(`[data-v="${k}"]`);
    if (v) v.textContent = valueText(k, state.shape);
    el.querySelectorAll('[data-preset]').forEach((b) => { b.classList.remove('on'); b.setAttribute('aria-pressed', 'false'); });
    pushShape();
  });
  el.addEventListener('click', (e) => {
    const b = (e.target as HTMLElement).closest('button');
    if (!b) return;
    const d = b.dataset;
    if (d.base) {
      const p = PRESETS.find((x) => x.base === d.base && x.id.endsWith('average'))!;
      state.shape = { ...DEFAULT_SHAPE[d.base as Base], ...p.values, tone: state.shape.tone };
      state.preset = p.id;
      pushShape();
    } else if (d.preset) {
      const p = PRESETS.find((x) => x.id === d.preset)!;
      state.shape = { ...state.shape, ...p.values };
      state.preset = p.id;
      pushShape();
    } else if (d.tone) { state.shape = { ...state.shape, tone: d.tone as Shape['tone'] }; pushShape(); }
    else if (d.pose) { state.pose = d.pose as PoseId; send({ type: 'pose', pose: state.pose }); changed(); }
    else if (d.backdrop) { state.backdrop = d.backdrop as Backdrop; send({ type: 'view', backdrop: state.backdrop }); changed(); }
    else return;
    const focus = b.id;
    render();
    (el.querySelector(`#${focus}`) as HTMLElement | null)?.focus({ preventScroll: true });
  });
}
