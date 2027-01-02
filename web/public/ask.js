/* Quorum ask box: <script src="https://quorumchamber.com/ask.js" defer></script> then <quorum-ask></quorum-ask> anywhere on the page.
   Attributes: model="glm" (GLM-4.7-Flash, default) or "olmoe" (OLMoE 7B), question="…" to prefill, theme="light" (default) or "dark".
   No cookies, no storage, no tracking: the box sends the question to the model and draws the seats each word calls. */
(() => {
  if (customElements.get('quorum-ask')) return;
  const HOME = 'https://quorumchamber.com';
  const MODELS = {
    glm: { name: 'GLM-4.7-Flash', url: HOME + '/glm/v1/chat', page: HOME + '/glm-4-7-flash/', layers: 46, per: 64, seats: (d) => (d.calls || []).flatMap((c) => c.seats), ev: 'word' },
    olmoe: { name: 'OLMoE 7B', url: 'https://quorum-floor.onrender.com/v1/chat', page: HOME + '/live/', layers: 16, per: 64, seats: (d) => (d.e || []).flatMap((l, layer) => l.map((e) => layer * 64 + e)), ev: 'token' },
  };
  const STOPS = [[0, 154, 107, 255], [0.34, 91, 124, 255], [0.67, 34, 181, 236], [1, 63, 224, 164]];
  const hue = (t, a) => {
    const x = Math.min(1, Math.max(0, t));
    for (let i = 1; i < STOPS.length; i++) {
      const [b, r1, g1, b1] = STOPS[i];
      if (x <= b) { const [p, r0, g0, b0] = STOPS[i - 1], k = (x - p) / (b - p); return `rgba(${Math.round(r0 + (r1 - r0) * k)},${Math.round(g0 + (g1 - g0) * k)},${Math.round(b0 + (b1 - b0) * k)},${a})`; }
    }
    return `rgba(63,224,164,${a})`;
  };
  const n = (v) => Math.round(v).toLocaleString('en-US');
  const CSS = `
    :host { all: initial; display: block; max-width: 640px; font: 400 15px/1.55 system-ui, -apple-system, "Segoe UI", Roboto, sans-serif; color: var(--t1); contain: content;
      --bg: #fbfaf7; --bg2: #ffffff; --line: rgba(13,20,36,0.1); --t1: #0d1424; --t2: #4d5668; --t3: #737c8d; --acc: #4b33d6; --accText: #ffffff; --deck: #0d1424; }
    :host([theme="dark"]) { --bg: #10151f; --bg2: #161c28; --line: rgba(230,236,248,0.12); --t1: #eef1f7; --t2: #b3bac8; --t3: #8a92a2; --acc: #eef1f7; --accText: #0d1424; --deck: #070a10; }
    .box { background: var(--bg); border: 1px solid var(--line); border-radius: 14px; padding: 16px; display: grid; gap: 12px; }
    .top { display: flex; align-items: baseline; justify-content: space-between; gap: 12px; }
    .top b { font-weight: 500; font-size: 15px; letter-spacing: -0.01em; }
    .top span { font-size: 12px; color: var(--t3); font-variant-numeric: tabular-nums; }
    form { display: grid; grid-template-columns: minmax(0, 1fr) auto; gap: 8px; }
    textarea { box-sizing: border-box; width: 100%; min-height: 44px; max-height: 160px; resize: none; overflow-y: auto; padding: 10px 12px; font: inherit; color: var(--t1); background: var(--bg2); border: 1px solid var(--line); border-radius: 10px; }
    textarea::placeholder { color: var(--t3); }
    textarea:focus-visible, button:focus-visible, a:focus-visible { outline: 2px solid var(--acc); outline-offset: 2px; }
    button { font: 500 14px/1 system-ui, -apple-system, "Segoe UI", Roboto, sans-serif; padding: 0 16px; min-height: 44px; border-radius: 10px; border: 0; background: var(--acc); color: var(--accText); cursor: pointer; }
    button[data-stop] { background: transparent; color: var(--t1); border: 1px solid var(--line); }
    .say { margin: 0; min-height: 24px; white-space: pre-wrap; overflow-wrap: break-word; color: var(--t1); }
    .say:empty::before { content: attr(data-empty); color: var(--t3); }
    canvas { display: block; width: 100%; height: auto; border-radius: 6px; background: var(--deck); }
    .foot { display: flex; justify-content: space-between; gap: 12px; flex-wrap: wrap; font-size: 12px; color: var(--t3); font-variant-numeric: tabular-nums; }
    .foot a { color: var(--t2); text-decoration: underline; text-decoration-color: var(--line); text-underline-offset: 3px; }
    .foot a:hover { color: var(--t1); }
  `;
  class QuorumAsk extends HTMLElement {
    connectedCallback() {
      if (this.shadowRoot) return;
      const m = MODELS[this.getAttribute('model')] || MODELS.glm;
      this.m = m;
      const root = this.attachShadow({ mode: 'open' });
      root.innerHTML = `<style>${CSS}</style><div class="box" part="box">
        <div class="top"><b></b><span></span></div>
        <form><textarea rows="1" aria-label="Your question" placeholder="Ask anything"></textarea><button type="submit">Ask</button></form>
        <p class="say" aria-live="polite" data-empty="The answer appears here, and the board lights the seats each word calls"></p>
        <canvas width="${m.per * 10}" height="${m.layers * 6}" role="img" aria-label="Seats of ${m.name}"></canvas>
        <div class="foot"><span class="meta"></span><a target="_blank" rel="noopener">Answered on Quorum</a></div></div>`;
      const $ = (s) => root.querySelector(s);
      this.ui = { name: $('.top b'), count: $('.top span'), form: $('form'), q: $('textarea'), go: $('button'), say: $('.say'), canvas: $('canvas'), meta: $('.meta'), link: $('.foot a') };
      this.ui.name.textContent = 'Ask ' + m.name;
      this.ui.count.textContent = n(m.layers * m.per) + ' seats';
      this.ui.link.href = m.page;
      this.ui.q.value = this.getAttribute('question') || '';
      const fit = () => { const q = this.ui.q; q.style.height = 'auto'; q.style.height = Math.min(160, q.scrollHeight + 2) + 'px'; };
      this.ui.q.addEventListener('input', fit);
      requestAnimationFrame(fit);
      if ('ResizeObserver' in window) new ResizeObserver(fit).observe(this);
      this.heat = new Float32Array(m.layers * m.per);
      this.ever = new Uint8Array(m.layers * m.per);
      this.ui.form.addEventListener('submit', (e) => { e.preventDefault(); this.busy ? this.stop() : this.ask(); });
      this.ui.q.addEventListener('keydown', (e) => { if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) { e.preventDefault(); if (!this.busy) this.ask(); } });
      this.draw();
    }
    disconnectedCallback() { this.stop(); }
    stop() { if (this.ctl) this.ctl.abort(); }
    state(busy) { this.busy = busy; this.ui.go.textContent = busy ? 'Stop' : 'Ask'; busy ? this.ui.go.setAttribute('data-stop', '') : this.ui.go.removeAttribute('data-stop'); }
    draw() {
      const { canvas } = this.ui, g = canvas.getContext('2d'), m = this.m, cw = canvas.width / m.per, rh = canvas.height / m.layers;
      g.clearRect(0, 0, canvas.width, canvas.height);
      let warm = false;
      for (let s = 0; s < this.heat.length; s++) {
        const col = s % m.per, x = col * cw, y = Math.floor(s / m.per) * rh, v = this.heat[s];
        if (v > 0.02) { g.fillStyle = hue(col / (m.per - 1), Math.min(1, 0.35 + v)); g.fillRect(x + 1, y + 1, cw - 2, rh - 2); this.heat[s] = v * 0.9; warm = true; }
        else { g.fillStyle = this.ever[s] ? hue(col / (m.per - 1), 0.22) : 'rgba(206,224,255,0.08)'; g.fillRect(x + 2, y + 1.5, cw - 4, rh - 3); }
      }
      this.raf = warm || this.busy ? requestAnimationFrame(() => this.draw()) : 0;
    }
    async ask() {
      const q = this.ui.q.value.trim();
      if (!q) { this.ui.q.focus(); return; }
      const m = this.m, ui = this.ui;
      this.heat.fill(0); this.ever.fill(0);
      ui.say.textContent = ''; ui.meta.textContent = 'Sending';
      this.ctl = new AbortController(); this.state(true);
      if (!this.raf) this.draw();
      const t0 = performance.now();
      let words = 0, first = 0, lit = 0, said = '';
      try {
        const res = await fetch(m.url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ messages: [{ role: 'user', content: q }], maxTokens: 220 }), signal: this.ctl.signal });
        if (!res.ok) throw new Error(res.status === 503 || res.status === 429 ? 'busy' : 'http ' + res.status);
        const rd = res.body.getReader(), dec = new TextDecoder();
        let buf = '';
        for (;;) {
          const { value, done } = await rd.read();
          if (done) break;
          buf += dec.decode(value, { stream: true });
          let cut;
          while ((cut = buf.indexOf('\n\n')) >= 0) {
            const block = buf.slice(0, cut); buf = buf.slice(cut + 2);
            let ev = '', data = '';
            for (const line of block.split('\n')) { if (line.startsWith('event:')) ev = line.slice(6).trim(); else if (line.startsWith('data:')) data += line.slice(5).trim(); }
            if (!data) continue;
            const d = JSON.parse(data);
            if (ev === 'queue') ui.meta.textContent = 'Waiting for a turn';
            if (ev === m.ev) {
              for (const s of m.seats(d)) { if (s < 0 || s >= this.heat.length) continue; this.heat[s] = 1; if (!this.ever[s]) { this.ever[s] = 1; lit++; } }
              if (!d.stop && d.text) { said += d.text; ui.say.textContent = said; words++; if (words === 1) first = (performance.now() - t0) / 1000; }
              ui.meta.textContent = `${first ? first.toFixed(1) + ' s to the first word · ' : ''}${n(lit)} of ${n(this.heat.length)} seats called`;
            }
          }
        }
        ui.meta.textContent = `${words} words · first after ${first.toFixed(1)} s · ${n(lit)} of ${n(this.heat.length)} seats called`;
      } catch (e) {
        if (e.name === 'AbortError') ui.meta.textContent = `Stopped · ${n(lit)} seats called`;
        else { ui.meta.textContent = e.message === 'busy' ? 'The model is busy, try again in a moment' : 'Could not reach the model, try again'; }
      } finally { this.ctl = null; this.state(false); if (!this.raf) this.draw(); }
    }
  }
  customElements.define('quorum-ask', QuorumAsk);
})();
