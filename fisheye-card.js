// fisheye-card 0.5.0 - dewarping for ceiling or wall mounted fisheye cameras. No external libraries. MIT license.
const VS = 'attribute vec2 p;varying vec2 v;void main(){v=vec2(p.x+1.,1.-p.y)*.5;gl_Position=vec4(p,0.,1.);}';
const FS = `
precision highp float;
varying vec2 v;
uniform sampler2D tex;
uniform vec2 center, radius;   // cerchio, in coordinate 0..1 del fotogramma
uniform float aspect, ia, halfFov;
uniform bool wall;
uniform int mode;
uniform vec3 q0, q1, q2, q3;   // pan, tilt, zoom
const float PI = 3.14159265;
const vec4 BLACK = vec4(0.,0.,0.,1.);
vec4 dirColor(vec3 d){
  d = normalize(d);
  float th = acos(clamp(d.z,-1.,1.));
  if (th > halfFov) return BLACK;
  float n = length(d.xy);
  vec2 u = n > 1e-5 ? d.xy/n : vec2(0.);
  return texture2D(tex, center + u*radius*th/halfFov);
}
vec4 ptz(vec2 uv, vec3 q){
  // ceiling: q.y = angle from nadir; wall: q.y = elevation
  vec3 f = wall ? vec3(cos(q.y)*sin(q.x), -sin(q.y), cos(q.y)*cos(q.x))
                : vec3(sin(q.y)*cos(q.x), sin(q.y)*sin(q.x), cos(q.y));
  vec3 r = wall ? vec3(cos(q.x), 0., -sin(q.x)) : vec3(-sin(q.x), cos(q.x), 0.);
  vec3 dn = cross(f, r);
  vec2 s = (uv*2.-1.) * tan(q.z*.5);
  return dirColor(f + r*s.x + dn*s.y/aspect);
}
vec4 pano(vec2 uv, float start, float span){
  float pan = start + uv.x*span;
  if (wall) {
    float a = (uv.x-.5)*PI, e = radians(60.)*(1.-2.*uv.y);
    return dirColor(vec3(cos(e)*sin(a), -sin(e), cos(e)*cos(a)));
  }
  float th = mix(PI*.5, radians(20.), uv.y);
  return dirColor(vec3(sin(th)*cos(pan), sin(th)*sin(pan), cos(th)));
}
void main(){
  if (mode == 0) {
    vec2 q = (v-.5)*vec2(max(aspect/ia,1.), max(ia/aspect,1.)) + .5;
    gl_FragColor = (q.x<0.||q.x>1.||q.y<0.||q.y>1.) ? BLACK : texture2D(tex, q);
  } else if (mode == 1) gl_FragColor = ptz(v, q0);
  else if (mode == 2) gl_FragColor = pano(v, -PI, 2.*PI);
  else if (mode == 3) gl_FragColor = pano(vec2(v.x, fract(v.y*2.)), -PI + step(.5,v.y)*PI, PI);
  else {
    vec2 c = step(vec2(.5), v);
    float i = c.x + c.y*2.;
    vec3 q = i<.5 ? q0 : i<1.5 ? q1 : i<2.5 ? q2 : q3;
    bool line = abs(v.x-.5)<.0015 || abs(v.y-.5)<.0025;
    gl_FragColor = line ? vec4(1.) : ptz(fract(v*2.), q);
  }
}`;

// a copy of this file named *-dev.js registers a second card, so it can live next to the released one
const TAG = import.meta.url.includes('-dev') ? 'fisheye-card-dev' : 'fisheye-card';
const VERSION = '0.5.0';
const LABEL = 'v' + VERSION + (TAG.endsWith('-dev') ? ' dev' : '');
console.info('fisheye-card ' + LABEL);
const rad = d => d * Math.PI / 180;
const defaults = wall => ({
  quad: [0, 1, 2, 3].map(i => wall
    ? { pan: rad(i % 2 ? 40 : -40), tilt: rad(i < 2 ? 20 : -30), zoom: rad(80) }
    : { pan: -Math.PI/2 + i*Math.PI/2, tilt: rad(50), zoom: rad(90) }),
  single: wall ? { pan: 0, tilt: 0, zoom: 1.6 } : { pan: -Math.PI/2, tilt: 0.9, zoom: 1.6 },
});
const TEXT = {
  en: { original: 'Original', error: 'Video unavailable: ', failed: 'connection failed', audio: 'Audio', connecting: 'Connecting…', tap: 'Tap ▶ to start the video', live: 'LIVE', stalled: 'STALLED', paused: 'PAUSED', rec: 'REC', webgl: 'WebGL not available' },
  it: { original: 'Originale', error: 'Video non disponibile: ', failed: 'connessione fallita', audio: 'Audio', connecting: 'Connessione…', tap: 'Tocca ▶ per avviare il video', live: 'LIVE', stalled: 'FERMO', paused: 'PAUSA', rec: 'REG', webgl: 'WebGL non disponibile' },
};

class FisheyeCard extends HTMLElement {
  setConfig(config) {
    if (!config.entity) throw new Error('Missing "entity"');
    if (config.mount && !['ceiling', 'wall'].includes(config.mount)) throw new Error('"mount" must be ceiling or wall');
    this.wall = config.mount === 'wall';
    this.config = config;
    this.key = 'fisheye-card:' + config.entity + (this.wall ? ':wall' : '');
    this.views = this.makeViews();
    const ok = q => q && [q.pan, q.tilt, q.zoom].every(Number.isFinite);
    try {
      const d = JSON.parse(localStorage.getItem(this.key));
      if (ok(d?.single)) this.views.single = d.single;
      if (d?.quad?.length === 4 && d.quad.every(ok)) this.views.quad = d.quad;
    } catch (e) {}
    this.mode = 4;
    this.build();
  }

  set hass(hass) {
    this._hass = hass;
    if (this.player) {
      this.player.hass = hass;
      const state = hass.states[this.current];
      if (this.player.stateObj && state && this.player.stateObj !== state) this.player.stateObj = state;
    }
    if (this.recording) return;
    this.t = TEXT[hass.language?.startsWith('it') ? 'it' : 'en'];
    this.shadowRoot.querySelector('[data-m="0"]').textContent = this.t.original;
    const t = this.config.hd_toggle;
    const hd = !!(t && this.config.entity_hd && hass.states[t]?.state === 'on');
    this.hdBtn.hidden = !t || !this.config.entity_hd;
    this.hdBtn.classList.toggle('on', hd);
    const wanted = hd ? this.config.entity_hd : this.config.entity;
    if (wanted !== this.current && this.isConnected) { this.retries = 0; this.changed = 0; this.wantAudio = false; this.start(wanted); }
  }

  // optional YAML: views: { quad: [[pan, tilt, zoom] x4], single: [pan, tilt, zoom] } in degrees
  makeViews() {
    const views = defaults(this.wall);
    const read = a => Array.isArray(a) && a.length === 3 && a.every(Number.isFinite)
      ? { pan: rad(a[0]), tilt: rad(a[1]), zoom: rad(a[2]) } : null;
    const quad = this.config.views?.quad?.map?.(read);
    if (quad?.length === 4 && quad.every(Boolean)) views.quad = quad;
    views.single = read(this.config.views?.single) || views.single;
    return views;
  }

  async copyLog(button) {
    const text = (this.lines || []).join('\n');
    let ok = true;
    try { await navigator.clipboard.writeText(text); }   // https only
    catch (e) {
      const area = Object.assign(document.createElement('textarea'), { value: text });
      document.body.append(area);
      area.select();
      ok = document.execCommand('copy');
      area.remove();
    }
    button.textContent = ok ? 'Copied ✓' : 'Copy failed';
    setTimeout(() => { button.textContent = 'Copy log'; }, 2000);
  }

  getGridOptions() { return { columns: 'full' }; }

  togglePause() {
    const v = this.media();
    if (!v) return;
    if (this.recording) { v.paused ? v.play().catch(() => {}) : v.pause(); return; }
    if (this.userPaused) this.restart();   // live: resume from now, not from where it stopped
    else { this.userPaused = true; this.videos().forEach(o => o.pause()); }
  }

  restart() {
    this.wantAudio = this.audioOn;
    this.start(this.current);
  }

  // small copy of the frame (whole picture + camera clock, top right) reduced to one number
  fingerprint(v) {
    try {
      const c = this.probe ||= Object.assign(document.createElement('canvas'), { width: 200, height: 88 });
      const x = this.probeCtx ||= c.getContext('2d', { willReadFrequently: true });
      const W = v.videoWidth, H = v.videoHeight;
      x.drawImage(v, 0, 0, 64, 64);
      x.drawImage(v, W * 0.5, 0, W * 0.5, H * 0.06, 0, 64, 200, 24);
      const d = x.getImageData(0, 0, 200, 88).data;
      let h = 0;
      for (let i = 0; i < d.length; i += 4) h = (Math.imul(h, 31) + d[i] + d[i + 1] * 3 + d[i + 2] * 7) | 0;
      return h;
    } catch (e) {
      this.log('fingerprint', e.message);
      return null;
    }
  }

  // once a second: label the picture and restart a live stream with no new frames for 5 s
  tick() {
    if (!this.badge) return;
    const show = text => { this.badge.hidden = !text; this.badge.textContent = text; };
    const v = this.media(), now = performance.now();
    if (this.recording) return show(v?.videoWidth ? (v.paused ? '⏸ ' + this.t.paused : '📼 ' + this.t.rec) : '');
    if (!this.changed) return show('');
    if (this.userPaused) { this.changed = now; return show('⏸ ' + this.t.paused); }
    if (document.hidden || !this.visible) { this.changed = now; return; }
    if (this.playing && v) {
      // compare the picture itself: browser frame counters and clocks can keep running on a frozen stream
      const token = this.fingerprint(v);
      if (token === null) return show('');   // cannot compare pictures: claim nothing
      if (token !== this.token) { this.token = token; this.changed = now; }
    }
    const idle = (now - this.changed) / 1000;
    if (idle >= 2 && !this.still) this.log('picture unchanged');
    this.still = idle >= 2;
    show(idle < 2 ? '🔴 ' + this.t.live : '⚠️ ' + this.t.stalled + ' ' + Math.floor(idle) + ' s');
    if (!this.playing) return;
    if (idle >= 10) { this.log('still frozen after 10s, new stream'); this.restart(); }
  }

  getCardSize() { return 6; }

  connectedCallback() {
    if (this._hass) this.hass = this._hass;
    this.visible = true;
    this.ticker = setInterval(() => this.tick(), 1000);
    this.io = new IntersectionObserver(es => { this.visible = es[es.length - 1].isIntersecting; this.sig = ''; });
    this.io.observe(this);
    this.onAudio = e => { if (e.detail !== this) this.setAudio(false); };
    window.addEventListener('fisheye-audio', this.onAudio);
    const loop = () => {
      this.raf = requestAnimationFrame(loop);
      try { if (this.visible) this.draw(); } catch (e) { this.msg.textContent = 'WebGL: ' + e.message; }
    };
    cancelAnimationFrame(this.raf);
    this.raf = requestAnimationFrame(loop);
  }

  disconnectedCallback() {
    cancelAnimationFrame(this.raf);
    this.io?.disconnect();
    clearInterval(this.ticker);
    window.removeEventListener('fisheye-audio', this.onAudio);
    this.setAudio(false);
    this.closeRecordings();
    this.stop();
  }

  setAudio(on) {
    this.audioOn = on;
    const v = this.media();
    if (this.player) this.player.muted = !on;
    if (v) v.muted = !on;
    if (on) {
      v?.play().catch(() => {});
      window.dispatchEvent(new CustomEvent('fisheye-audio', { detail: this }));
    }
    this.audioBtn.textContent = on ? '🔊' : '🔇';
    this.audioBtn.classList.toggle('on', on);
  }

  media() { return this.videos()[0] || null; }

  videos() {
    const c = this.found;
    if (c && c.player === this.player && performance.now() - c.at < 500 && c.list[0]?.videoWidth) return c.list;
    const found = [];
    const walk = root => {
      if (!root) return;
      found.push(...root.querySelectorAll('video'));
      root.querySelectorAll('*').forEach(el => walk(el.shadowRoot));
    };
    walk(this.player?.shadowRoot);
    // the stream element may keep a hidden WebRTC and a hidden HLS player: prefer the shown one
    const score = v => (v.videoWidth ? 2 : 0) + (v.getRootNode?.().host?.classList.contains('hidden') ? 0 : 1);
    found.sort((a, b) => score(b) - score(a));
    this.found = { player: this.player, at: performance.now(), list: found };
    return found;
  }

  // Home Assistant's built-in HLS player: used for recordings and when WebRTC cannot reach the server
  async ensureHls() {
    if (customElements.get('ha-hls-player')) return;
    (await window.loadCardHelpers()).createCardElement({ type: 'picture-entity', entity: this.config.entity, camera_view: 'live' });
    await Promise.race([customElements.whenDefined('ha-hls-player'),
      new Promise((_, no) => setTimeout(() => no(new Error('ha-hls-player not available')), 10000))]);
  }

  // the stream element used by the standard camera dialog: it picks WebRTC or HLS by itself
  async createStream(entity_id) {
    if (!customElements.get('ha-camera-stream')) {
      (await window.loadCardHelpers()).createCardElement({ type: 'picture-entity', entity: entity_id, camera_view: 'live' });
      await Promise.race([customElements.whenDefined('ha-camera-stream'),
        new Promise((_, no) => setTimeout(() => no(new Error('ha-camera-stream not available')), 10000))]);
    }
    return () => this.mount(Object.assign(document.createElement('ha-camera-stream'),
      { hass: this._hass, stateObj: this._hass.states[entity_id], muted: true, controls: false }));
  }

  mount(p) {
    this.removePlayer();
    this.player = p;
    this.shadowRoot.querySelector('.view').append(p);
    this.audioBtn.disabled = false;
    this.audioOn = false;
    this.audioBtn.textContent = '🔇';
    this.audioBtn.classList.remove('on');
    return p;
  }

  createPlayer(url) {
    return this.mount(Object.assign(document.createElement('ha-hls-player'),
      { hass: this._hass, url, autoPlay: true, muted: true, playsInline: true, controls: false }));
  }

  async browse(id) {
    return (await this._hass.callWS({ type: 'media_source/browse_media', media_content_id: id })).children || [];
  }

  fill(select, items) {
    select.items = items;
    select.replaceChildren(...items.map((c, i) => new Option(c.title, i)));
  }

  async openRecordings() {
    const norm = t => t.toLowerCase().replace(/[\s_]/g, '');
    const name = norm(this.config.recordings ||
      this.config.entity.split('.')[1].replace(/_(fluent|clear|sub|main)$/, ''));
    const cam = (await this.browse('media-source://reolink')).find(c => norm(c.title) === name);
    if (!cam) throw new Error('Reolink: "' + name + '" not found (option "recordings")');
    this.setAudio(false);
    this.stop();
    this.recording = true;
    this.panel.hidden = false;
    this.fill(this.res, await this.browse(cam.media_content_id));
    await this.loadDays();
  }

  async loadDays() {
    this.fill(this.day, (await this.browse(this.res.items[this.res.value].media_content_id)).reverse());
    await this.loadClips();
  }

  async loadClips() {
    const day = this.day.items[this.day.value];
    const clips = day ? (await this.browse(day.media_content_id)).reverse() : [];
    this.fill(this.clip, clips);
    this.clip.selectedIndex = -1;   // resolve only when the user picks a clip
  }

  async playClip() {
    const item = this.clip.items[this.clip.value];
    this.removePlayer();
    this.msg.textContent = this.t.connecting;
    await this.ensureHls();
    const r = await this._hass.callWS({ type: 'media_source/resolve_media', media_content_id: item.media_content_id });
    if (!this.recording) return;
    const p = this.createPlayer(r.url);
    setTimeout(() => {
      if (this.player === p && !this.media()?.videoWidth) this.msg.textContent = this.t.error + this.t.failed;
    }, 30000);
  }

  removePlayer() { this.player?.remove(); this.player = null; }

  closeRecordings() {
    if (!this.recording) return;
    this.setAudio(false);
    this.removePlayer();
    this.recording = false;
    this.panel.hidden = true;
    this.audioBtn.disabled = true;
    this.msg.textContent = '';
  }

  build() {
    const root = this.shadowRoot || this.attachShadow({ mode: 'open' });
    root.innerHTML = `<style>
      ha-card{overflow:hidden;position:relative}
      canvas{display:block;width:100%;background:#000;touch-action:none;cursor:grab}
      ha-hls-player,ha-camera-stream{position:absolute;display:block;top:0;left:0;width:100%;height:100%;overflow:hidden;z-index:0;pointer-events:none}
      canvas{position:relative;z-index:1}
      .view{position:relative;overflow:hidden}
      ha-card:fullscreen .view{flex:1;min-height:0;display:flex;flex-direction:column}
      select{font:inherit;border-radius:8px}
      .bar[hidden]{display:none}
      video{position:absolute;top:0;left:0;pointer-events:none;width:1px;height:1px;opacity:0}
      button:disabled{opacity:.4;cursor:default}
      ha-card:fullscreen{display:flex;flex-direction:column;justify-content:center;background:var(--card-background-color)}
      ha-card:fullscreen canvas{flex:1;min-height:0;object-fit:contain}
      .bar{display:flex;flex-wrap:wrap;gap:4px;padding:6px}
      button{font:inherit;padding:6px 10px;border:0;border-radius:8px;cursor:pointer;
        background:var(--secondary-background-color);color:var(--primary-text-color)}
      button.on{background:var(--primary-color);color:var(--text-primary-color)}
      .msg{padding:0 8px 6px;color:var(--error-color)}
    .msg{position:absolute;inset:0;z-index:2;display:flex;align-items:center;justify-content:center;
        pointer-events:none;color:#ddd;text-align:center;padding:8px}
      .msg.err{color:var(--error-color)}
    #badge{position:absolute;top:8px;left:8px;z-index:3;padding:2px 8px;border-radius:6px;pointer-events:none;
        font-size:13px;font-weight:600;color:#fff;background:rgba(0,0,0,.65)}
      #badge[hidden]{display:none}
    </style><ha-card><div class="view"><canvas></canvas><div class="msg"></div><div id="badge" hidden></div></div>
    <div class="bar">
      <button data-m="4">4</button><button data-m="1">1</button><button data-m="2">${this.wall ? '180°' : '360°'}</button>
      <button data-m="3" ${this.wall ? 'hidden' : ''}>2×180°</button><button data-m="0">Originale</button>
      <button id="hd">HD</button><button id="audio" disabled>🔇</button><button id="pause">⏸</button><button id="rec">📼</button><button id="reset">Reset</button><button id="full">⛶</button><span style="margin-left:auto;align-self:center;font-size:11px;opacity:.6">${LABEL}</span>
    </div><div class="bar" id="panel" hidden><select id="res"></select><select id="day"></select>
      <select id="clip"></select><input id="seek" type="range" min="0" max="1000" value="0" style="flex:1"><button id="live">Live</button></div>
    <button id="copy" hidden style="margin:0 8px">Copy log</button><pre id="log" hidden style="font-size:11px;white-space:pre-wrap;margin:8px;user-select:text;-webkit-user-select:text;cursor:text"></pre></ha-card>`;
    const $ = s => root.querySelector(s);
    this.canvas = $('canvas'); this.msg = $('.msg'); this.hdBtn = $('#hd');
    this.audioBtn = $('#audio');
    this.audioBtn.onclick = () => this.setAudio(!this.audioOn);
    this.panel = $('#panel'); this.res = $('#res'); this.day = $('#day'); this.clip = $('#clip'); this.seek = $('#seek');
    this.pauseBtn = $('#pause');
    this.badge = $('#badge');
    $('#copy').onclick = () => this.copyLog($('#copy'));
    this.pauseBtn.onclick = () => this.togglePause();
    $('#rec').onclick = () => this.openRecordings().catch(e => { this.msg.textContent = e.message || e.code; });
    $('#live').onclick = () => { this.closeRecordings(); this.hass = this._hass; };
    this.res.onchange = () => this.loadDays().catch(e => { this.msg.textContent = e.message; });
    this.day.onchange = () => this.loadClips().catch(e => { this.msg.textContent = e.message; });
    this.clip.onchange = () => this.playClip().catch(e => { this.msg.textContent = e.message || e.code; });
    this.seek.oninput = () => { const v = this.media(); if (v?.duration) v.currentTime = v.duration * this.seek.value / 1000; };
    root.querySelectorAll('[data-m]').forEach(b => b.onclick = () => this.setMode(+b.dataset.m));
    this.hdBtn.onclick = () => this._hass.callService('homeassistant', 'toggle', { entity_id: this.config.hd_toggle });
    $('#reset').onclick = () => { this.views = this.makeViews(); this.save(); };
    $('#full').onclick = () => {
      const card = $('ha-card');
      if (document.fullscreenElement) document.exitFullscreen();
      else (card.requestFullscreen || card.webkitRequestFullscreen)?.call(card);
    };
    this.setMode(this.mode);
    this.canvas.addEventListener('webglcontextlost', e => { e.preventDefault(); this.ready = false; });
    this.canvas.addEventListener('webglcontextrestored', () => this.initGL());
    this.initGL();
    this.gestures();
  }

  setMode(m) {
    this.mode = m;
    this.shadowRoot.querySelectorAll('[data-m]').forEach(b => b.classList.toggle('on', +b.dataset.m === m));
  }

  save() { try { localStorage.setItem(this.key, JSON.stringify(this.views)); } catch (e) {} }

  initGL() {
    const gl = this.gl = this.canvas.getContext('webgl');
    this.ready = false;
    const error = m => { this.glError = m; this.msg.textContent = m; };
    if (!gl) return error(this.t?.webgl || 'WebGL not available');
    const prog = gl.createProgram();
    for (const [type, src] of [[gl.VERTEX_SHADER, VS], [gl.FRAGMENT_SHADER, FS]]) {
      const s = gl.createShader(type);
      gl.shaderSource(s, src); gl.compileShader(s);
      if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) return error('Shader: ' + gl.getShaderInfoLog(s));
      gl.attachShader(prog, s);
    }
    gl.linkProgram(prog); gl.useProgram(prog);
    if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) return error('WebGL: ' + gl.getProgramInfoLog(prog));
    gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1,-1, 1,-1, -1,1, 1,1]), gl.STATIC_DRAW);
    const p = gl.getAttribLocation(prog, 'p');
    gl.enableVertexAttribArray(p);
    gl.vertexAttribPointer(p, 2, gl.FLOAT, false, 0, 0);
    gl.bindTexture(gl.TEXTURE_2D, gl.createTexture());
    for (const [k, val] of [['WRAP_S','CLAMP_TO_EDGE'],['WRAP_T','CLAMP_TO_EDGE'],['MIN_FILTER','LINEAR'],['MAG_FILTER','LINEAR']])
      gl.texParameteri(gl.TEXTURE_2D, gl['TEXTURE_' + k], gl[val]);
    this.loc = {};
    for (const n of ['center','radius','halfFov','wall','aspect','ia','mode','q0','q1','q2','q3']) this.loc[n] = gl.getUniformLocation(prog, n);
    this.ready = true; this.sig = '';
  }

  draw() {
    const v = this.media(), gl = this.gl, L = this.loc;
    if (!v) return;
    if (v !== this.seen) {   // the stream element can switch player: follow frames and audio
      this.seen = v;
      // which of Home Assistant's players is on screen: WebRTC or HLS
      this.log('showing', v.getRootNode?.().host?.tagName.toLowerCase() || 'unknown');
      this.lastFrame = 0;
      const watch = () => {
        if (this.seen !== v) return;
        this.newFrame = true; this.lastFrame = performance.now();
        v.requestVideoFrameCallback(watch);
      };
      v.requestVideoFrameCallback?.(watch);
    }
    this.videos().forEach(o => { o.muted = o !== v || !this.audioOn; });
    if (!v.paused && v.videoWidth && this.msg.textContent === this.t.tap) this.status(this.glError || '', !!this.glError);
    this.pauseBtn.textContent = v.paused ? '▶' : '⏸';
    if (this.player && v.videoWidth) {
      if (this.recording) this.msg.textContent = this.glError || '';
    }
    if (this.recording) {
      if (v.duration) this.seek.value = 1000 * v.currentTime / v.duration;
    }
    const W = v.videoWidth, H = v.videoHeight;
    const aspect = [W && H ? W/H : 16/9, 16/9, 3.2, 1.8, 16/9][this.mode];
    const width = Math.min(1920, Math.round(this.canvas.clientWidth * devicePixelRatio)) || 640;
    const height = Math.round(width / aspect);
    if (this.canvas.width !== width || this.canvas.height !== height) { this.canvas.width = width; this.canvas.height = height; }
    if (!this.ready || !W || v.readyState < 2) return;
    // redraw only on a new frame or a view change; fall back to every tick if frame callbacks are silent
    const sig = [this.mode, width, height, JSON.stringify(this.views)].join();
    if (!this.recording && sig === this.sig && !this.newFrame && performance.now() - (this.lastFrame || 0) < 1000) return;
    this.sig = sig; this.newFrame = false;
    gl.viewport(0, 0, width, height);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGB, gl.RGB, gl.UNSIGNED_BYTE, v);
    const c = this.config;
    const r = c.radius ?? 0.478;   // frazione dell'altezza
    gl.uniform2f(L.center, c.center_x ?? 0.503, c.center_y ?? 0.499);
    gl.uniform2f(L.radius, r * H / W, r);
    gl.uniform1f(L.halfFov, rad((c.fov ?? 180) / 2));
    gl.uniform1i(L.wall, this.wall ? 1 : 0);
    gl.uniform1f(L.aspect, aspect);
    gl.uniform1f(L.ia, W / H);
    gl.uniform1i(L.mode, this.mode);
    const qs = this.mode === 1 ? [this.views.single] : this.views.quad;
    qs.forEach((q, i) => gl.uniform3f(L['q' + i], q.pan, q.tilt, q.zoom));
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
  }

  log(...a) {
    if (!this.config?.debug) return;
    const line = a.join(' ');
    console.log('[fisheye]', this.config.entity, line);
    this._hass?.callService?.('system_log', 'write', { level: 'warning', logger: 'fisheye_card',
      message: this.config.entity + ' ' + line.replace(/https?:\S+/g, '[url]') })?.catch(() => {});
    this.lines = [...(this.lines || []), new Date().toLocaleTimeString() + ' ' + line].slice(-200);
    const box = this.shadowRoot.querySelector('#log');
    box.hidden = false;
    box.textContent = this.lines.slice(-25).join('\n');
    this.shadowRoot.querySelector('#copy').hidden = false;
  }

  stop() {
    this.session = (this.session || 0) + 1;   // invalidates every callback of the old session
    (this.cleanups || []).splice(0).forEach(f => f());
    this.current = null;
    this.playing = this.userPaused = false;
    if (!this.recording) this.removePlayer();
    if (this.audioBtn) this.audioBtn.disabled = true;
  }

  // timer bound to the current session; returns its cancel function
  later(fn, ms) {
    const mine = this.session;
    const id = setTimeout(() => { if (mine === this.session) fn(); }, ms);
    const cancel = () => clearTimeout(id);
    (this.cleanups ||= []).push(cancel);
    return cancel;
  }

  // calls onReady only when a real frame is there; onPlayError when play() is refused
  monitor(onReady, onPlayError) {
    const mine = this.session, offs = [];
    let v = null, done = false, frameId, poll;
    const off = () => {
      clearInterval(poll);
      offs.splice(0).forEach(f => f());
      if (frameId !== undefined) v?.cancelVideoFrameCallback?.(frameId);
    };
    const check = () => {
      if (done || mine !== this.session || !v || !v.videoWidth || !v.videoHeight || v.readyState < 2) return;
      done = true;
      off();
      this.log('first frame', v.videoWidth + 'x' + v.videoHeight);
      onReady();
    };
    const attach = () => {
      const found = this.media();
      if (!found || found === v) return check();
      v = found;
      v.playsInline = true;
      for (const name of ['loadeddata', 'playing', 'stalled', 'error']) {
        const h = () => {
          if (name === 'stalled' || name === 'error') this.log('video', name, v.error?.message || '');
          check();
        };
        v.addEventListener(name, h);
        offs.push(() => v.removeEventListener(name, h));
      }
      frameId = v.requestVideoFrameCallback?.(check);
      this.tryPlay(v, onPlayError);
      check();
    };
    poll = setInterval(attach, 250);
    (this.cleanups ||= []).push(off);
    attach();
  }

  tryPlay(v, onError) {
    const mine = this.session;
    v.muted = !this.audioOn;
    v.play()?.catch(e => {
      if (mine !== this.session) return;
      if (e.name !== 'AbortError') this.log('play():', e.name, e.message);
      if (e.name !== 'AbortError') onError?.(e);   // AbortError: the source changed while starting
    });
  }

  async start(entity_id) {
    this.stop();
    this.current = entity_id;   // requested source: hass updates must not restart it
    const mine = this.session;
    this.status(this.glError || this.t.connecting, !!this.glError);
    const fail = why => {
      if (mine !== this.session) return;
      this.log('stream failed:', why);
      this.stop();
      this.current = entity_id;
      this.status(this.t.error + why, true);
      this.later(() => this.start(entity_id), this.retries++ ? 5000 : 2000);
    };
    this.log(LABEL, 'stream start');
    const cancel = this.later(() => fail('timeout'), 10000);
    try {
      const mountStream = await this.createStream(entity_id);
      if (mine !== this.session) return;
      mountStream();
      this.monitor(
        () => {
          cancel(); this.retries = 0; this.status(this.glError || '', !!this.glError);
          this.playing = true; this.changed = performance.now(); this.token = undefined;
          if (this.wantAudio) { this.wantAudio = false; this.setAudio(true); }
        },
        () => this.status(this.t.tap));
    } catch (e) { fail(e.message || e.code); }
  }

  status(text, error) {
    this.msg.textContent = text;
    this.msg.classList.toggle('err', !!error);
  }

  gestures() {
    const cv = this.canvas, pts = new Map();
    const target = e => {
      if (this.mode === 1) return this.views.single;
      if (this.mode !== 4) return null;
      const b = cv.getBoundingClientRect();
      return this.views.quad[(e.clientX > b.left + b.width/2 ? 1 : 0) + (e.clientY > b.top + b.height/2 ? 2 : 0)];
    };
    const zoom = (t, k) => { t.zoom = Math.min(2.2, Math.max(0.4, t.zoom * k)); };
    cv.onpointerdown = e => {
      const t = target(e); if (!t) return;
      pts.set(e.pointerId, { e, t }); cv.setPointerCapture(e.pointerId);
    };
    cv.onpointerup = cv.onpointercancel = e => {
      pts.delete(e.pointerId); this.save();
      const deg = q => '[' + [q.pan, q.tilt, q.zoom].map(x => Math.round(x * 180 / Math.PI)).join(', ') + ']';
      this.log('framing', this.mode === 4 ? 'quad: ' + this.views.quad.map(deg).join(' ') : 'single: ' + deg(this.views.single));
    };
    cv.onpointermove = e => {
      const cur = pts.get(e.pointerId); if (!cur) return;
      const old = cur.e, t = cur.t;
      const other = [...pts.values()].filter(o => o.t === t).map(o => o.e).find(o => o.pointerId !== e.pointerId);
      cur.e = e;
      if (other) {
        const dist = a => Math.hypot(a.clientX - other.clientX, a.clientY - other.clientY);
        return zoom(t, dist(old) / Math.max(dist(e), 1));
      }
      const k = t.zoom / (cv.clientWidth / (this.mode === 4 ? 2 : 1));
      t.pan -= (e.clientX - old.clientX) * k;
      t.tilt = Math.min(1.55, Math.max(this.wall ? -1.55 : 0, t.tilt + (e.clientY - old.clientY) * k));
    };
    cv.addEventListener('wheel', e => {
      const t = target(e); if (!t) return;
      e.preventDefault(); zoom(t, e.deltaY > 0 ? 1.08 : 1/1.08); this.save();
    }, { passive: false });
    let from = null;
    cv.ondblclick = e => {
      if (this.mode === 4) { from = target(e); Object.assign(this.views.single, from); this.setMode(1); }
      else if (this.mode === 1 && from) { Object.assign(from, this.views.single); from = null; this.setMode(4); this.save(); }
    };
  }
}
if (!customElements.get(TAG)) customElements.define(TAG, FisheyeCard);
window.customCards = window.customCards || [];
window.customCards.push({ type: TAG, name: TAG, description: 'Dewarping for fisheye cameras ' + LABEL });
