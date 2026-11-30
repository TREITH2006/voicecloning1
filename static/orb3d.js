/**
 * VoiceOrb — a small three.js orb used in exactly two places:
 *   · the cloning screen
 *   · the AI Voice Chat panel
 *
 * It tilts toward the cursor and swells with the voice level. Three.js is
 * vendored in /static/vendor so the app keeps working offline.
 */

import * as THREE from "/static/vendor/three.module.min.js";

const VERT = /* glsl */ `
  uniform float uTime;
  uniform float uLevel;
  varying vec3 vNormal;
  varying vec3 vView;
  varying float vNoise;

  float wobble(vec3 p, float t) {
    return sin(p.x * 2.6 + t * 1.1) *
           sin(p.y * 2.2 - t * 0.8) *
           sin(p.z * 2.9 + t * 1.3);
  }

  void main() {
    float n = wobble(position, uTime);
    float amp = 0.05 + uLevel * 0.14;
    vec3 displaced = position + normal * n * amp;
    vNoise = n;
    vNormal = normalize(normalMatrix * normal);
    vec4 mv = modelViewMatrix * vec4(displaced, 1.0);
    vView = -mv.xyz;
    gl_Position = projectionMatrix * mv;
  }
`;

const FRAG = /* glsl */ `
  uniform vec3 uDeep;
  uniform vec3 uSage;
  uniform vec3 uAmber;
  uniform float uLevel;
  varying vec3 vNormal;
  varying vec3 vView;
  varying float vNoise;

  void main() {
    vec3 n = normalize(vNormal);
    vec3 v = normalize(vView);
    vec3 lightDir = normalize(vec3(0.35, 0.75, 0.55));

    float diff = clamp(dot(n, lightDir), 0.0, 1.0);
    vec3 base = mix(uDeep, uSage, smoothstep(-0.8, 0.9, vNoise));
    vec3 color = base * (0.45 + 0.55 * diff);

    // soft specular highlight
    vec3 h = normalize(lightDir + v);
    color += vec3(1.0, 1.0, 0.95) * pow(max(dot(n, h), 0.0), 36.0) * 0.4;

    // warm rim that grows with the voice
    float fres = pow(1.0 - clamp(dot(n, v), 0.0, 1.0), 2.5);
    color += uAmber * fres * (0.26 + uLevel * 0.45);

    gl_FragColor = vec4(color, 1.0);
  }
`;

const HALO_VERT = /* glsl */ `
  varying vec3 vNormal;
  varying vec3 vView;
  void main() {
    vec4 mv = modelViewMatrix * vec4(position, 1.0);
    vNormal = normalize(normalMatrix * normal);
    vView = -mv.xyz;
    gl_Position = projectionMatrix * mv;
  }
`;

const HALO_FRAG = /* glsl */ `
  uniform vec3 uColor;
  uniform float uLevel;
  varying vec3 vNormal;
  varying vec3 vView;
  void main() {
    float rim = pow(1.0 - abs(dot(normalize(vNormal), normalize(vView))), 4.0);
    gl_FragColor = vec4(uColor, rim * (0.16 + uLevel * 0.2));
  }
`;

const STATE_COLORS = {
  idle: 0x9fbf6e,
  listening: 0x9fbf6e,
  recording: 0xa9c77a,
  thinking: 0xd9c08a,
  speaking: 0xbfd49a,
};

/* ---------------------------------------------------------------- hero field */
const HERO_VERT = /* glsl */ `
  uniform float uTime;
  uniform vec2 uPointer;
  uniform float uSize;
  varying float vHeight;
  varying float vFade;

  void main() {
    vec3 p = position;
    float w = sin(p.x * 0.55 + uTime * 0.6) * 0.32
            + sin(p.z * 0.8 - uTime * 0.5) * 0.22
            + sin((p.x + p.z) * 0.28 + uTime * 0.35) * 0.16;

    vec2 d = p.xz - uPointer;
    float dist = length(d);
    w += exp(-dist * dist * 0.9) * 1.1 * sin(dist * 5.0 - uTime * 3.0);

    p.y += w;
    vHeight = w;

    float radial = length(vec2(p.x * 0.55, p.z * 0.9));
    vFade = 1.0 - smoothstep(4.2, 7.2, radial);

    vec4 mv = modelViewMatrix * vec4(p, 1.0);
    gl_Position = projectionMatrix * mv;
    gl_PointSize = uSize * (1.0 + w * 0.35) * (10.0 / max(-mv.z, 0.1));
  }
`;

const HERO_FRAG = /* glsl */ `
  uniform vec3 uColorA;
  uniform vec3 uColorB;
  varying float vHeight;
  varying float vFade;

  void main() {
    vec2 c = gl_PointCoord - 0.5;
    float dotMask = 1.0 - smoothstep(0.15, 0.5, length(c));
    float h = clamp(vHeight * 1.4 + 0.5, 0.0, 1.0);
    vec3 color = mix(uColorA, uColorB, h);
    gl_FragColor = vec4(color, dotMask * vFade * 0.5);
  }
`;

const instances = new WeakMap();
const heroInstances = new WeakMap();

function mount(el, options = {}) {
  if (!el) return null;
  if (instances.has(el)) return instances.get(el);

  let renderer;
  try {
    renderer = new THREE.WebGLRenderer({
      antialias: true,
      alpha: true,
      powerPreference: "high-performance",
    });
  } catch (error) {
    return null; // keep the CSS fallback
  }

  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
  renderer.setClearColor(0x000000, 0);
  renderer.domElement.style.width = "100%";
  renderer.domElement.style.height = "100%";
  renderer.domElement.style.display = "block";
  el.appendChild(renderer.domElement);
  el.classList.add("has-canvas");

  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(40, 1, 0.1, 100);
  camera.position.set(0, 0, 3.5);

  const uniforms = {
    uTime: { value: 0 },
    uLevel: { value: 0 },
    uDeep: { value: new THREE.Color(0x6b8f47) },
    uSage: { value: new THREE.Color(0xd3e3b0) },
    uAmber: { value: new THREE.Color(0xe8b87a) },
  };

  const group = new THREE.Group();
  scene.add(group);

  group.add(
    new THREE.Mesh(
      new THREE.IcosahedronGeometry(1, 5),
      new THREE.ShaderMaterial({
        uniforms,
        vertexShader: VERT,
        fragmentShader: FRAG,
      })
    )
  );

  const haloUniforms = { uColor: { value: new THREE.Color(0xb9d18a) }, uLevel: uniforms.uLevel };
  group.add(
    new THREE.Mesh(
      new THREE.IcosahedronGeometry(1.07, 3),
      new THREE.ShaderMaterial({
        uniforms: haloUniforms,
        vertexShader: HALO_VERT,
        fragmentShader: HALO_FRAG,
        transparent: true,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
        side: THREE.BackSide,
      })
    )
  );

  // optional particle ring, used while cloning
  let orbit = null;
  if (options.orbit) {
    const count = 110;
    const positions = new Float32Array(count * 3);
    for (let i = 0; i < count; i++) {
      const angle = (i / count) * Math.PI * 2;
      const radius = 1.46 + Math.random() * 0.2;
      positions[i * 3] = Math.cos(angle) * radius;
      positions[i * 3 + 1] = (Math.random() - 0.5) * 0.18;
      positions[i * 3 + 2] = Math.sin(angle) * radius;
    }
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute("position", new THREE.BufferAttribute(positions, 3));
    orbit = new THREE.Points(
      geometry,
      new THREE.PointsMaterial({
        color: 0xa9c77a,
        size: 0.045,
        transparent: true,
        opacity: 0.85,
        depthWrite: false,
      })
    );
    group.add(orbit);
  }

  let width = 0;
  let height = 0;
  let visible = true;
  let level = 0;
  let targetLevel = 0;
  let pointerX = 0;
  let pointerY = 0;
  let hasPointer = false;
  let raf = 0;

  const clock = new THREE.Clock();
  const autoPulse = options.autoPulse !== false;
  const reduceMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  const targetSage = new THREE.Color(STATE_COLORS.idle);

  const resize = () => {
    const w = el.clientWidth;
    const h = el.clientHeight;
    if (!w || !h) return;
    width = w;
    height = h;
    renderer.setSize(w, h, false);
    camera.aspect = w / h;
    camera.updateProjectionMatrix();
  };

  const resizeObserver = new ResizeObserver(resize);
  resizeObserver.observe(el);
  resize();

  const intersectionObserver = new IntersectionObserver(
    (entries) => {
      visible = entries[0].isIntersecting;
    },
    { threshold: 0.05 }
  );
  intersectionObserver.observe(el);

  const pointerTarget = options.pointerTarget || el;
  const onPointerMove = (event) => {
    const rect = pointerTarget.getBoundingClientRect();
    pointerX = ((event.clientX - rect.left) / Math.max(rect.width, 1)) * 2 - 1;
    pointerY = ((event.clientY - rect.top) / Math.max(rect.height, 1)) * 2 - 1;
    hasPointer = true;
  };
  const onPointerLeave = () => {
    hasPointer = false;
  };
  pointerTarget.addEventListener("pointermove", onPointerMove, { passive: true });
  pointerTarget.addEventListener("pointerleave", onPointerLeave, { passive: true });

  const animate = () => {
    raf = requestAnimationFrame(animate);
    if (!visible || !width || !height || document.hidden) return;

    const t = clock.getElapsedTime();
    const base = reduceMotion
      ? 0.12
      : autoPulse
        ? 0.14 + 0.1 * Math.sin(t * 1.7)
        : 0.08;
    const wanted = Math.max(base, targetLevel);
    level += (wanted - level) * 0.09;

    uniforms.uTime.value = reduceMotion ? 0.0 : t;
    uniforms.uLevel.value = level;
    uniforms.uSage.value.lerp(targetSage, 0.04);

    const rotY = reduceMotion
      ? 0
      : (hasPointer ? pointerX * 0.55 : 0) + Math.sin(t * 0.35) * 0.12;
    const rotX = reduceMotion
      ? 0
      : (hasPointer ? pointerY * 0.3 : 0) + Math.sin(t * 0.5) * 0.06;
    group.rotation.y += (rotY - group.rotation.y) * 0.06;
    group.rotation.x += (rotX - group.rotation.x) * 0.06;
    group.position.y = reduceMotion ? 0 : Math.sin(t * 0.9) * 0.04;
    group.scale.setScalar(1 + (reduceMotion ? 0 : level * 0.07));

    if (orbit) {
      orbit.rotation.y = reduceMotion ? 0 : t * 0.35;
      orbit.rotation.x = 0.5 + (reduceMotion ? 0 : Math.sin(t * 0.4) * 0.08);
      orbit.scale.setScalar(1 + level * 0.12);
    }

    renderer.render(scene, camera);
  };

  animate();

  const handle = {
    setLevel(value) {
      targetLevel = Math.min(1, Math.max(0, Number(value) || 0));
    },
    setState(state) {
      const color = STATE_COLORS[state];
      if (color !== undefined) targetSage.setHex(color);
    },
    destroy() {
      cancelAnimationFrame(raf);
      resizeObserver.disconnect();
      intersectionObserver.disconnect();
      pointerTarget.removeEventListener("pointermove", onPointerMove);
      pointerTarget.removeEventListener("pointerleave", onPointerLeave);
      renderer.dispose();
      el.removeChild(renderer.domElement);
      el.classList.remove("has-canvas");
    },
  };

  instances.set(el, handle);
  return handle;
}

/* ------------------------------------------------ landing-page point field */
function mountHero(el) {
  if (!el || heroInstances.has(el)) return heroInstances.get(el) || null;

  let renderer;
  try {
    renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true });
  } catch (error) {
    return null;
  }
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
  renderer.setClearColor(0x000000, 0);
  renderer.domElement.style.width = "100%";
  renderer.domElement.style.height = "100%";
  renderer.domElement.style.display = "block";
  el.appendChild(renderer.domElement);

  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(45, 1, 0.1, 60);
  camera.position.set(0, 2.9, 7.6);
  camera.lookAt(0, -0.5, 0);

  const COLS = 150;
  const ROWS = 64;
  const positions = new Float32Array(COLS * ROWS * 3);
  let cursor = 0;
  for (let x = 0; x < COLS; x++) {
    for (let z = 0; z < ROWS; z++) {
      positions[cursor++] = (x / (COLS - 1) - 0.5) * 19;
      positions[cursor++] = 0;
      positions[cursor++] = (z / (ROWS - 1)) * 9.5 - 6.8;
    }
  }

  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute("position", new THREE.BufferAttribute(positions, 3));

  const uniforms = {
    uTime: { value: 0 },
    uPointer: { value: new THREE.Vector2(40, 40) },
    uSize: { value: 2.4 * Math.min(window.devicePixelRatio || 1, 2) },
    uColorA: { value: new THREE.Color(0x6b8f47) },
    uColorB: { value: new THREE.Color(0xe8b87a) },
  };

  scene.add(
    new THREE.Points(
      geometry,
      new THREE.ShaderMaterial({
        uniforms,
        vertexShader: HERO_VERT,
        fragmentShader: HERO_FRAG,
        transparent: true,
        depthWrite: false,
      })
    )
  );

  let width = 0;
  let height = 0;
  let visible = true;
  let raf = 0;

  const pointerTarget = new THREE.Vector2(40, 40);
  const clock = new THREE.Clock();
  const reduceMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;

  const resize = () => {
    const w = el.clientWidth;
    const h = el.clientHeight;
    if (!w || !h) return;
    width = w;
    height = h;
    renderer.setSize(w, h, false);
    camera.aspect = w / h;
    camera.updateProjectionMatrix();
  };

  const resizeObserver = new ResizeObserver(resize);
  resizeObserver.observe(el);
  resize();

  const intersectionObserver = new IntersectionObserver(
    (entries) => {
      visible = entries[0].isIntersecting;
    },
    { threshold: 0.05 }
  );
  intersectionObserver.observe(el);

  const onPointerMove = (event) => {
    const rect = el.getBoundingClientRect();
    const nx = ((event.clientX - rect.left) / Math.max(rect.width, 1)) * 2 - 1;
    const ny = ((event.clientY - rect.top) / Math.max(rect.height, 1)) * 2 - 1;
    pointerTarget.set(nx * 9.2, ny * 4.2 - 1.5);
  };
  window.addEventListener("pointermove", onPointerMove, { passive: true });

  const animate = () => {
    raf = requestAnimationFrame(animate);
    if (!visible || !width || !height || document.hidden) return;
    uniforms.uTime.value = reduceMotion ? 0 : clock.getElapsedTime();
    uniforms.uPointer.value.lerp(pointerTarget, 0.06);
    renderer.render(scene, camera);
  };
  animate();

  const handle = {
    destroy() {
      cancelAnimationFrame(raf);
      resizeObserver.disconnect();
      intersectionObserver.disconnect();
      window.removeEventListener("pointermove", onPointerMove);
      renderer.dispose();
      el.removeChild(renderer.domElement);
    },
  };

  heroInstances.set(el, handle);
  return handle;
}

window.VoiceOrb = { mount, mountHero };
window.dispatchEvent(new Event("voiceorb-ready"));
