import * as THREE from 'three';

/**
 * Radial speed blur, applied in linear HDR before bloom/tone mapping. Samples toward the
 * screen centre; the middle of the frame (where the vehicle is) stays sharp.
 */
export const SpeedBlurShader = {
  name: 'SpeedBlurShader',
  uniforms: {
    tDiffuse: { value: null as THREE.Texture | null },
    uStrength: { value: 0 },
    uCenter: { value: new THREE.Vector2(0.5, 0.56) },
  },
  vertexShader: /* glsl */ `
    varying vec2 vUv;
    void main() { vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`,
  fragmentShader: /* glsl */ `
    uniform sampler2D tDiffuse;
    uniform float uStrength;
    uniform vec2 uCenter;
    varying vec2 vUv;
    void main() {
      vec4 base = texture2D(tDiffuse, vUv);
      if (uStrength <= 0.001) { gl_FragColor = base; return; }
      vec2 d = vUv - uCenter;
      float mask = smoothstep(0.12, 0.55, length(d * vec2(1.6, 1.0)));
      vec2 stepv = d * uStrength * mask * 0.06;
      vec3 acc = base.rgb;
      for (int i = 1; i < 10; i++) acc += texture2D(tDiffuse, vUv - stepv * float(i) / 9.0).rgb;
      gl_FragColor = vec4(acc / 10.0, base.a);
    }`,
};

/**
 * Display-space colour grade after tone mapping: a gentle S-curve for contrast, a little
 * saturation, warm highlights / cool shadows, vignette and fine film grain.
 */
export const GradeShader = {
  name: 'GradeShader',
  uniforms: {
    tDiffuse: { value: null as THREE.Texture | null },
    uTime: { value: 0 },
    uContrast: { value: 0.12 },
    uSaturation: { value: 1.1 },
    uVignette: { value: 0.32 },
    uGrain: { value: 0.018 },
  },
  vertexShader: SpeedBlurShader.vertexShader,
  fragmentShader: /* glsl */ `
    uniform sampler2D tDiffuse;
    uniform float uTime, uContrast, uSaturation, uVignette, uGrain;
    varying vec2 vUv;
    float hash(vec2 p) { return fract(sin(dot(p, vec2(12.9898, 78.233))) * 43758.5453); }
    void main() {
      vec4 c = texture2D(tDiffuse, vUv);
      vec3 col = c.rgb;
      // S-curve contrast around mid grey.
      col = mix(col, col * col * (3.0 - 2.0 * col), uContrast);
      float l = dot(col, vec3(0.2126, 0.7152, 0.0722));
      col = mix(vec3(l), col, uSaturation);
      // Split tone: cool shadows, warm highlights.
      col += mix(vec3(-0.008, 0.0, 0.014), vec3(0.016, 0.006, -0.012), smoothstep(0.2, 0.8, l));
      // Vignette.
      vec2 q = vUv - 0.5;
      col *= 1.0 - uVignette * smoothstep(0.25, 0.85, dot(q, q) * 2.2);
      // Grain.
      col += (hash(vUv * 1000.0 + uTime) - 0.5) * uGrain;
      gl_FragColor = vec4(clamp(col, 0.0, 1.0), c.a);
    }`,
};
