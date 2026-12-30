// fisheye-card 0.1.0 - dewarping for ceiling or wall mounted fisheye cameras. No external libraries. MIT license.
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

const rad = d => d * Math.PI / 180;
const defaults = wall => ({
  quad: [0, 1, 2, 3].map(i => wall
    ? { pan: rad(i % 2 ? 40 : -40), tilt: rad(i < 2 ? 20 : -30), zoom: rad(80) }
    : { pan: -Math.PI/2 + i*Math.PI/2, tilt: rad(50), zoom: rad(90) }),
  single: wall ? { pan: 0, tilt: 0, zoom: 1.6 } : { pan: -Math.PI/2, tilt: 0.9, zoom: 1.6 },
});
const TEXT = {
  en: { original: 'Original', error: 'Video unavailable: ', failed: 'connection failed' },
  it: { original: 'Originale', error: 'Video non disponibile: ', failed: 'connessione fallita' },
};

class FisheyeCard extends HTMLElement {
  setConfig(config) {
    if (!config.entity) throw new Error('Missing "entity"');
    if (config.mount && !['ceiling', 'wall'].includes(config.mount)) throw new Error('"mount" must be ceiling or wall');
    this.wall = config.mount === 'wall';
    this.config = config;
    this.key = 'fisheye-card:' + config.entity + (this.wall ? ':wall' : '');
    this.views = defaults(this.wall);
    try { Object.assign(this.views, JSON.parse(localStorage.getItem(this.key)) || {}); } catch (e) {}
    this.mode = 4;
    this.build();
  }

  set hass(hass) {
    this._hass = hass;
    this.t = TEXT[hass.language?.startsWith('it') ? 'it' : 'en'];
    this.shadowRoot.querySelector('[data-m="0"]').textContent = this.t.original;
    const t = this.config.hd_toggle;
    const hd = !!(t && this.config.entity_hd && hass.states[t]?.state === 'on');
    this.hdBtn.hidden = !t || !this.config.entity_hd;
    this.hdBtn.classList.toggle('on', hd);
    const wanted = hd ? this.config.entity_hd : this.config.entity;
    if (wanted !== this.current && this.isConnected) this.start(wanted);
  }

  getCardSize() { return 6; }

  connectedCallback() {
    if (this._hass) this.hass = this._hass;
    const loop = () => { this.draw(); this.raf = requestAnimationFrame(loop); };
    cancelAnimationFrame(this.raf);
    loop();
  }

  disconnectedCallback() { cancelAnimationFrame(this.raf); this.stop(); }

  build() {
    const root = this.shadowRoot || this.attachShadow({ mode: 'open' });
    root.innerHTML = `<style>
      ha-card{overflow:hidden;position:relative}
      canvas{display:block;width:100%;background:#000;touch-action:none;cursor:grab}
      video{position:absolute;width:1px;height:1px;opacity:0}
      .bar{display:flex;flex-wrap:wrap;gap:4px;padding:6px}
      button{font:inherit;padding:6px 10px;border:0;border-radius:8px;cursor:pointer;
        background:var(--secondary-background-color);color:var(--primary-text-color)}
      button.on{background:var(--primary-color);color:var(--text-primary-color)}
      .msg{padding:0 8px 6px;color:var(--error-color)}
    </style><ha-card><canvas></canvas><video muted autoplay playsinline></video>
    <div class="bar">
      <button data-m="4">4</button><button data-m="1">1</button><button data-m="2">${this.wall ? '180°' : '360°'}</button>
      <button data-m="3" ${this.wall ? 'hidden' : ''}>2×180°</button><button data-m="0">Originale</button>
      <button id="hd">HD</button><button id="reset">Reset</button><button id="full">⛶</button>
    </div><div class="msg"></div></ha-card>`;
    const $ = s => root.querySelector(s);
    this.canvas = $('canvas'); this.video = $('video'); this.msg = $('.msg'); this.hdBtn = $('#hd');
    root.querySelectorAll('[data-m]').forEach(b => b.onclick = () => this.setMode(+b.dataset.m));
    this.hdBtn.onclick = () => this._hass.callService('homeassistant', 'toggle', { entity_id: this.config.hd_toggle });
    $('#reset').onclick = () => { this.views = defaults(this.wall); this.save(); };
    $('#full').onclick = () => (this.canvas.requestFullscreen || this.canvas.webkitRequestFullscreen)?.call(this.canvas);
    this.setMode(this.mode);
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
    const prog = gl.createProgram();
    for (const [type, src] of [[gl.VERTEX_SHADER, VS], [gl.FRAGMENT_SHADER, FS]]) {
      const s = gl.createShader(type);
      gl.shaderSource(s, src); gl.compileShader(s); gl.attachShader(prog, s);
    }
    gl.linkProgram(prog); gl.useProgram(prog);
    if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) this.msg.textContent = 'WebGL error';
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
  }

  draw() {
    const v = this.video, gl = this.gl, L = this.loc;
    const W = v.videoWidth, H = v.videoHeight;
    const aspect = [W && H ? W/H : 16/9, 16/9, 3.2, 1.8, 16/9][this.mode];
    const width = Math.min(1920, Math.round(this.canvas.clientWidth * devicePixelRatio)) || 640;
    const height = Math.round(width / aspect);
    if (this.canvas.width !== width || this.canvas.height !== height) { this.canvas.width = width; this.canvas.height = height; }
    if (!W || v.readyState < 2) return;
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

  stop() {
    this.session = (this.session || 0) + 1;
    this.unsub?.then(u => u()).catch(() => {});
    this.pc?.close();
    this.unsub = this.pc = this.current = null;
    if (this.video) this.video.srcObject = null;
  }

  async start(entity_id) {
    this.stop();
    this.current = entity_id;
    const mine = this.session, hass = this._hass;
    this.msg.textContent = '';
    const fail = m => { if (mine === this.session) this.msg.textContent = this.t.error + m; };
    try {
      const cfg = await hass.callWS({ type: 'camera/webrtc/get_client_config', entity_id });
      if (mine !== this.session) return;
      const pc = this.pc = new RTCPeerConnection(cfg.configuration);
      if (cfg.dataChannel) pc.createDataChannel(cfg.dataChannel);
      pc.addTransceiver('audio', { direction: 'recvonly' });
      pc.addTransceiver('video', { direction: 'recvonly' });
      pc.ontrack = e => {
        if (e.track.kind !== 'video') return;
        this.video.srcObject = new MediaStream([e.track]);
        this.video.play().catch(() => {});
      };
      pc.onconnectionstatechange = () => { if (pc.connectionState === 'failed') fail(this.t.failed); };
      let sid; const pending = [];
      const send = cand => hass.callWS({ type: 'camera/webrtc/candidate', entity_id, session_id: sid, candidate: cand }).catch(() => {});
      pc.onicecandidate = e => { if (e.candidate) sid ? send(e.candidate.toJSON()) : pending.push(e.candidate.toJSON()); };
      await pc.setLocalDescription(await pc.createOffer());
      if (mine !== this.session) return;
      this.unsub = hass.connection.subscribeMessage(m => {
        if (mine !== this.session) return;
        if (m.type === 'session') { sid = m.session_id; pending.splice(0).forEach(send); }
        else if (m.type === 'answer') pc.setRemoteDescription({ type: 'answer', sdp: m.answer }).catch(e => fail(e.message));
        else if (m.type === 'candidate') pc.addIceCandidate(m.candidate).catch(() => {});
        else if (m.type === 'error') fail(m.message);
      }, { type: 'camera/webrtc/offer', entity_id, offer: pc.localDescription.sdp });
      await this.unsub;
    } catch (e) { fail(e.message || e.code); }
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
    cv.onpointerup = cv.onpointercancel = e => { pts.delete(e.pointerId); this.save(); };
    cv.onpointermove = e => {
      const cur = pts.get(e.pointerId); if (!cur) return;
      const old = cur.e, t = cur.t;
      const other = [...pts.values()].map(o => o.e).find(o => o.pointerId !== e.pointerId);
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
customElements.define('fisheye-card', FisheyeCard);
window.customCards = window.customCards || [];
window.customCards.push({ type: 'fisheye-card', name: 'Fisheye Card', description: 'Dewarping for fisheye cameras' });
