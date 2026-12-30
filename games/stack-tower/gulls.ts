import * as T from "three";

// A few gulls below the observation deck give the climb a fixed depth cue.
// Body, tail, two articulated wing sections and dark primary feathers.
export function gulls() {
  const geometry = new T.BufferGeometry();
  const points = [
    4, 0, 0, 1, 0.83, 0, 1, -0.53, 0, -3, 0.0, -0.7, -3, 0.0, 0.7, -4.4, 0.27, -1.4, -4.4, 0.27, 1.4, 1.4, 0.3, 0,
    -1.5, 0.0, 0, 1.2, 0.4, 5, -0.9, 0.25, 5, -1.4, 0.1, 8, -2.7, 0, 10,
  ];
  const vertices = [],
    indices = [];
  for (const side of [-1, 1]) {
    const base = vertices.length / 3;
    for (let i = 0; i < points.length; ++i) vertices.push(i % 3 === 2 ? points[i] * side : points[i]);
    for (const index of [0, 1, 2, 1, 3, 2, 1, 4, 2, 3, 5, 6, 3, 6, 4, 7, 8, 9, 8, 10, 9, 9, 10, 11, 9, 11, 12]) {
      indices.push(base + index);
    }
  }
  geometry.setAttribute("position", new T.Float32BufferAttribute(vertices, 3));
  geometry.setIndex(indices);
  const material = new T.ShaderMaterial({
    uniforms: { time: { value: 0 } },
    side: T.DoubleSide,
    vertexShader: `
      uniform float time;
      varying vec3 tint;
      void main() {
        float id = float(gl_InstanceID);
        float phase = time + id*.73;
        vec3 p = position;
        float wing = abs(p.z);
        // Close to 3 Hz for a short burst, then settle into a shallow glide.
        float flap = sin(18.*phase)*smoothstep(.18,.8,sin(1.37*phase));
        float roll = .28*sin(phase*1.62);
        p.y += wing*(.26+.64*flap) - .52*max(0.,wing-5.) + roll*p.z;
        p.z *= 1.-.30*abs(flap);
        float drift = 48.*sin(.7*phase);
        vec3 centre = vec3(-839.+42.*time-53.*id, 71.+sin(phase)*8.-18.*id,
                            -36.-117.*time+id*8.+drift);
        tint = mix(vec3(.085,.132,.159),vec3(.88,.81,.68),
          (.4+.3*flap+.28*sign(p.z))*(1.-smoothstep(5.,9.,wing)));
        gl_Position = projectionMatrix * viewMatrix * vec4(centre+p,1.);
      }
    `,
    fragmentShader: `
      varying vec3 tint;
      void main(){gl_FragColor=vec4(tint,1.);}
    `,
  });
  const flock = new T.InstancedMesh(geometry, material, 4);
  flock.frustumCulled = false;
  return flock;
}
