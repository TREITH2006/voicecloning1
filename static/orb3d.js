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

const instances = new WeakMap();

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

window.VoiceOrb = { mount };
window.dispatchEvent(new Event("voiceorb-ready"));
