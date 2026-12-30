import * as T from "three";
import { SUN, TERRACE_WIDTH, artwork, ready } from "./scene-art";

const vertexShader = /* glsl */ `
  attribute vec2 section;
  attribute vec4 footprint;
  attribute vec4 above;
  varying vec4 vFloor;
  varying vec4 vAbove;
  varying vec3 vNormal, vWorld, vLocal;
  varying float vFinish;
  void main() {
    vFloor = footprint;
    vAbove = above;
    vFinish = section.y;
    vec2 edge = footprint.xy - min(vec2(section.x), footprint.xy * 0.40);
    vLocal = vec3(position.x * edge.x, position.y, position.z * edge.y);
    vNormal = mat3(instanceMatrix) * normal;
    vec4 positionWS = instanceMatrix * vec4(vLocal, 1.);
    vWorld = positionWS.xyz;
    gl_Position = projectionMatrix * viewMatrix * positionWS;
  }
`;

const fragmentShader = /* glsl */ `
  uniform sampler2D uCity, uClouds, uStone, uRooms, uStars, uGarden;
  uniform vec4 uMoving, uMaps;
  uniform vec3 uEye;
  uniform vec2 uWeather;
  uniform float uBottom, uHeight, uPulse, uBaked;
  varying vec4 vFloor; // half-width, half-depth, actual level, part (0 locked, 1 moving, 2 cut, 3 terrace)
  varying vec4 vAbove;
  varying vec3 vNormal, vWorld, vLocal;
  varying float vFinish;

  const vec3 brass = vec3(1., .54, .20);
  const vec3 frost = vec3(.10, .90, .76);
  const vec3 sun = vec3(${SUN.join(",")});

  float sat(float x) { return clamp(x, 0., 1.); }
  float rnd(vec2 p) {
    vec3 p3 = fract(vec3(p.xyx) * .1031);
    p3 += dot(p3, p3.yzx + 33.33);
    return fract((p3.x + p3.y) * p3.z);
  }
  float stroke(float dist, float radius, float aa) {
    return 1. - smoothstep(radius - aa, radius + aa, abs(dist));
  }
  vec3 linearRGB(vec3 rgb) { return rgb * rgb; }
  vec3 film(vec3 c) {
    // A soft shoulder preserves coloured highlights on the metal and glass.
    return sqrt(max(vec3(0.), (c * (1.57*c + .18)) / (c * (1.51*c + .53) + .15)));
  }
  vec3 lamp() {
    return vFloor.w == 1. ? vec3(.18, 1.15, .92) : vec3(1., .43, .105);
  }
  vec3 daylight() {
    return mix(vec3(1., .69, .39), vec3(.29, .49, .82), uWeather.y);
  }
  vec3 ambient(vec3 n) {
    // Horizon bounce varies between floors. The underside sees softer light from the city.
    float t = n.y * .5 + .5;
    vec3 base = mix(vec3(.12,.078,.052),vec3(.35,.50,.62),t*t);
    return base * (1. - uWeather.y * .67);
  }
  vec3 surroundings(vec3 ray, float blur) {
    // Far-field probes. Adjacent window panes see slightly different azimuths.
    vec2 uv = vec2(.5 + .247 * (ray.x - ray.z), .53 + .74 * ray.y);
    vec3 city = textureLod(uCity, uv, blur).rgb;
    vec3 sky = textureLod(uClouds, uv, blur).rgb;
    city = mix(vec3(.2,.46,.60), city, uMaps.x);
    vec3 rgb = mix(city, sky, uWeather.x * uMaps.y);
    if (uWeather.y > 0.) rgb = mix(rgb, textureLod(uStars,uv,blur).rgb, uWeather.y);
    return linearRGB(rgb);
  }

  float stoneValue(vec2 uv) {
    vec3 texel = texture2D(uStone, uv).rgb;
    return mix(.40, dot(texel, vec3(.28,.55,.17)), uMaps.z);
  }

  // Individual bays have different transmission, curtains, and recessed rooms.
  // Coordinates stay in metres across a cut instead of squeezing a whole room.
  vec3 glazing(vec3 local, vec3 n, vec3 eye, vec2 dims, float floorId, float lod) {
    bool front = abs(n.z) > abs(n.x);
    float side = front ? local.x : -local.z;
    float halfLength = max(1., (front ? dims.x : dims.y) - 3.1);
    float bays = max(1., floor(halfLength * .11 + .5));
    float grid = (.5 + side / (2.*halfLength)) * bays;
    float pane = floor(grid);
    float a = max(.004, min(.32, fwidth(grid)*.56 + lod * .055));
    vec2 id = vec2(pane + (front ? 0. : 80.), floorId + 39.);
    float variant = rnd(id);
    float suite = rnd(vec2(floorId, front ? 3.7 : 8.7));
    float room = floor(4.*suite);
    float h = sat((local.y + 19.9) / 32.2);
    float unit = fract(grid) - .5;
    float border = .5 - abs(unit);
    float inset = smoothstep(0., .13, h) * (1.-smoothstep(.83, 1., h));
    float facing = max(.05, dot(eye, n));
    float fresnel = .22 + .74 * pow(1.-sat(facing), 5.);
    vec2 parallax = vec2(dot(eye, vec3(n.z,0.,-n.x)), eye.y) / max(.26,facing);
    vec2 roomUV = vec2(.5 + side / 382. + (suite-.5)*.7, h);
    roomUV -= parallax * vec2(.053, .20);
    float reveal = smoothstep(-.05,.19,roomUV.y);
    roomUV.x = 1. - abs(fract(roomUV.x*.5)*2.-1.);
    roomUV.y = (3.-room + clamp(.17 + roomUV.y*.75,.08,.90)) * .25;
    vec3 indoor = linearRGB(textureLod(uRooms, roomUV, max(lod, .45 + log2(a*64.))).rgb);
    float blinds = step(.83, variant) * smoothstep(.32, .38, h + variant*.22);
    indoor = mix(indoor, vec3(.39,.32,.21) * (.76 + .20*sin(h * 81.)), blinds * .78);
    float light = mix(.017, 1.37, smoothstep(.22, .91, rnd(vec2(floor(pane / 4.), id.y + suite))));
    indoor *= (light + .26 * uWeather.y + .12) * reveal * (.38 + .62 * inset) * uMaps.w;
    // Heat-treated glass bows very slightly at its edges.
    vec3 normal = normalize(n + vec3(n.z, 0., -n.x) * ((variant-.5)*.036 + .033*unit*unit)
                                  + vec3(0., (h-.5)*.027, 0.));
    vec3 reflection = reflect(-eye, normal);
    reflection.y = reflection.y * .54 + .04;
    vec3 env = surroundings(reflection, .64 + lod + 1.2*variant);
    vec3 tint = mix(vec3(.26,.50,.63),vec3(.65,.81,.84),variant);
    vec3 color = env * tint * (fresnel + .31) + indoor * (1.-fresnel) * vec3(1.,.96,.87);
    color += vec3(.0025,.011,.016) * (.31 + variant*.7);
    color *= .56 + .44 * smoothstep(0., .095, border);
    color *= .7 + .30 * inset;
    // Per-panel bronze mullions, sill tracks, and the shadow of the floor above.
    float jamb = stroke(border, .036, a);
    float rail = stroke(h-.069, .011, a) + stroke(h-.89, .009, a);
    vec3 edge = mix(vec3(.003,.007,.011),vec3(.13,.082,.038), front ? .30 : .08);
    float glint = stroke(fract(grid) - .038, .014, a);
    color = mix(color, edge, sat(jamb + rail*.9));
    color += glint * daylight() * (front?.14:.068);
    color += vec3(1.,.52,.19) * stroke(h-.92,.008,.021+lod*.035) * light * .48;
    color *= .65 + .35 * smoothstep(0.,4., halfLength - abs(side));
    return color;
  }

  // Distance to a rectangular cross section on a horizontal plane.
  float sdBox(vec2 p, vec2 halfSize) {
    vec2 q = abs(p) - halfSize;
    return length(max(q, 0.)) + min(max(q.x, q.y), 0.);
  }
  // Integrate the finite area blocked above this point, then project the sun
  // through the same box. The warm trim also lights the deck at close range.
  vec3 deckLight(vec3 world) {
    float dy = uBottom - world.y;
    if (dy < 0. || dy > 135.) return vec3(1.,1.,0.);
    vec2 pos = world.xz - uMoving.xy;
    float penumbra = dy * .68 + 1.;
    float d = sdBox(pos, uMoving.zw);
    float shade = smoothstep(-penumbra, penumbra*2., d);
    float direct = sdBox(pos + sun.xz*(dy/sun.y), uMoving.zw);
    // Side-on rays can enter through either fascia.
    vec2 t0 = (-uMoving.zw-pos)/sun.xz, t1 = (uMoving.zw-pos)/sun.xz;
    float front = max(min(t0.x,t1.x), min(t0.y,t1.y));
    float back = min(max(t0.x,t1.x), max(t0.y,t1.y));
    float span = min(back, (dy + 46.)/sun.y) - max(front, dy/sun.y);
    float visibility = min(smoothstep(-3., 3., direct),1.-smoothstep(-4., 4., span));
    return vec3(.20 + .8*shade, visibility, exp(-abs(d)/14.) * exp(-dy/44.));
  }

  // Trace the first intersection of a ray reflected from the wet surface
  // with the underside or one of the four walls of the moving storey.
  vec3 reflectionOnDeck(vec3 origin, vec3 ray, vec3 sky) {
    float dy = uBottom - origin.y;
    if (dy < 0. || dy > 140.) return sky;
    vec2 delta = uMoving.xy - origin.xz;
    vec2 inv = 1. / (sign(ray.xz + .00001) * max(abs(ray.xz), vec2(.0001)));
    vec2 low = (delta - uMoving.zw) * inv, high = (delta + uMoving.zw) * inv;
    vec2 tNear = min(low, high), tFar = max(low, high);
    float t = max(max(tNear.x, tNear.y), dy/ray.y);
    float exitT = min(min(tFar.x,tFar.y), (dy+46.)/ray.y);
    if (t > exitT + 4.) return sky;
    vec3 hit = origin + t * ray - vec3(uMoving.x, uBottom + 23., uMoving.y);
    vec3 c = vec3(.009,.018,.021);
    if (hit.y > -22.5) {
      vec3 n = tNear.x > tNear.y ? vec3(-sign(ray.x),0.,0.) : vec3(0.,0.,-sign(ray.z));
      c = glazing(hit, n, -ray, uMoving.zw, uHeight + 1., 2.4);
      c += vec3(.09,1.,.80) * stroke(hit.y - 12.5,1.,2.) * .50;
    }
    return mix(sky, c, smoothstep(-4., 4., exitT-t));
  }

  // Brass inlay, inset rain channel, and small alignment lights on the rim.
  // The nested floors at the centre rotate with the building.
  float crest(vec2 p, float aa) {
    float r = length(p);
    float outline = stroke(r-40., .72, aa) + stroke(r-44.,.45,aa);
    if (abs(uEye.x) > 500.) p = vec2(p.x-p.y,p.x+p.y) * .70710678;
    float ticks = step(min(abs(p.x),abs(p.y)),1.28) * stroke(r-40.,4.2,aa);
    float bars = 0.;
    p = vec2(abs(p.x), p.y);
    float along = p.y - p.x * .56;
    for (int i = 0; i < 3; i++) {
      float y = -21. + float(i)*10.;
      bars += stroke(along - y, 2.7, aa) * (1.-smoothstep(19. - aa, 19.+aa,p.x));
    }
    return sat(outline + ticks + bars + stroke(p.y + p.x*.56 - 20., 2.7, aa)
                  * (1. - smoothstep(19.-aa,19.+aa,p.x)));
  }
  vec3 deck(vec3 eye) {
    vec2 p = vLocal.xz;
    vec2 inset = vFloor.xy - abs(p);
    float edge = min(inset.x, inset.y);
    float aa = max(.28, .55 * length(fwidth(p)));
    float speed = vFloor.w == 1. ? 1. : 0.;
    bool landing = vFloor.z == uHeight && vFloor.w == 0.;
    vec2 uv = p / 325. + .5 + vec2(.39, -.17) * vFloor.z;
    float grain = stoneValue(uv);
    float rough = stoneValue(uv * 3.9 + .131);
    float moisture = smoothstep(.28, .42, grain*.78 + rough*.22);
    vec2 tile = floor((p+15.)/30.);
    vec2 offset = abs(fract((p+15.)/30.)-.5);
    float joint = ( .5-max(offset.x, offset.y) )*30.;
    float variance = rnd(tile) - .5;
    float value = max(.06, grain * .84 + rough * .16 + variance * .047);
    vec3 base = value * value * mix(vec3(.32,.47,.55), vec3(.034, .43, .37), speed);
    vec3 light = deckLight(vWorld);
    // An off-centre cut exposes a new ledge. The next storey still shades
    // its inside edge after the moving floor has left.
    if (vAbove.z > 0.) {
      vec2 rel = vWorld.xz - vAbove.xy;
      float edgeDist = sdBox(rel, vAbove.zw);
      light.x *= .24 + .76 * smoothstep(0.,28.,edgeDist);
      vec2 a = (-vAbove.zw-rel)/sun.xz, b = (vAbove.zw-rel)/sun.xz;
      float front = max(0.,max(min(a.x,b.x),min(a.y,b.y)));
      float back = min(46./sun.y,min(max(a.x,b.x),max(a.y,b.y)));
      light.y *= 1.-smoothstep(-1.,3.,back-front);
    }
    vec3 reflected = reflect(-eye,vec3(0.,1.,0.));
    reflected.xz += (rough-.37) * vec2(.056,.18);
    vec3 skyRay = reflected;
    skyRay.xz *= 5.6;
    skyRay.y = .25 + 3.4 * (reflected.y-.42);
    vec3 sky = surroundings(skyRay, 4.1 - 3.0 * moisture);
    if (landing || vFloor.w == 3.) sky = reflectionOnDeck(vWorld, reflected, sky);
    float sheen = mix(.035, .235, moisture) + .10 * pow(1.-sat(eye.y), 3.);
    float streak = pow(max(0.,dot(normalize(reflected),sun)), 25.);
    vec3 glint = daylight() * (streak * (.46 + .88*rough) + .009);
    vec3 c = base * (ambient(vec3(0.,1.,0.)) * light.x + daylight() * .38 * light.y);
    c += sky * sheen * (.66 + .34*light.x) + glint * light.y * (.42 + .84 * moisture);
    c *= 1. - .72*stroke(joint,.41,aa);
    c += .015*stroke(joint-1.,.25,aa) * light.x;
    c *= 1. - .83*stroke(edge-6.,1.,aa);
    c += frost * .08 * light.z;
    if (vFloor.w == 3.) {
      // Visibility of the sky, direct sun and diffuse bounce respectively,
      // baked against every leaf and piece of furniture in the terrace.
      vec3 irradiance = texture2D(uGarden, vec2(p.x,-p.y) / ${TERRACE_WIDTH}. + .5).rgb;
      float access = .12 + .64 * irradiance.r + .51 * irradiance.g * light.y;
      vec3 bounce = vec3(1., .48, .16) * irradiance.b * (.42 + value) * light.x;
      c = mix(c * .54, c * access + bounce, uBaked);
    } else {
      float size = min(vFloor.x,vFloor.y);
      float inlay = stroke(edge-3.,.65,aa) + .57*stroke(edge-10.,.42,aa)*smoothstep(22.,38.,size);
      if (size > 35. && vFloor.w != 2.) {
        float k = max(1., 110./size);
        inlay += crest(p*k, aa*k) * smoothstep(35.,58.,size);
      }
      vec3 metal = brass * (.27*light.x + light.y*(.35 + 2.*streak)) + sky*.25;
      c = mix(c, metal, sat(inlay));
      if (landing || speed > 0.) {
        float end = max(inset.x,inset.y);
        float corner = 1.-smoothstep(23.,24., end);
        float dots = 1.-smoothstep(1.-aa,1.+aa,abs(inset.x-inset.y));
        float marker = corner * stroke(edge-3.,1.3,aa) + dots * stroke(edge-10.,1.6,aa);
        c += lamp() * (marker * 1.7 + .24 * corner * exp(-edge * .12));
      }
    }
    return c;
  }

  void main() {
    vec3 n = normalize(vNormal), eye = normalize(uEye - vWorld);
    vec3 color = vec3(0.);
    float part = floor(vFinish+.5);
    float height = vLocal.y + 23.;
    bool moving = vFloor.w == 1.;
    float signal = moving ? 1. : vFloor.z == uHeight ? .81 : .058;
    if (part == 0.) {
      color = deck(eye);
    } else if (part == 2.) {
      color = glazing(vLocal, n, eye, vFloor.xy, vFloor.z, 0.);
      color += lamp() * exp(-abs(height-35.5)*.32) * .14 * signal;
    } else if (part == 1.) {
      vec3 ray = reflect(-eye,n);
      vec3 env = surroundings(ray, 3.1);
      float direction = max(0.,dot(n,sun));
      float hot = pow(max(0.,dot(ray,sun)), 19.);
      float flank = sat(.5 + .5 * (n.z - n.x));
      float brush = stoneValue(vec2((vLocal.x-vLocal.z)*.004, height*.19));
      float trim = (.20 + .68*brush) * (.49 + .51 * flank);
      vec3 finish = mix(vec3(.28,.22,.16), vec3(.055,.18,.17), moving ? .70 : .0);
      color = finish * (env*1.54 + ambient(n) + daylight() * (1.8*direction + hot*5.)) * trim;
      color += brass * max(0.,n.y) * (.093 + .64*direction + hot) * (.42+.58*flank) * (.64+signal);
      color += lamp() * signal * exp(-abs(height-35.8)*.60) * .34;
    } else if (part == 4.) {
      color = lamp() * (.035 + 2.3*signal);
    } else if (part == 3.) {
      color = vec3(.009,.015,.018) + ambient(n)*.07;
    } else {
      color = vec3(.008,.012,.013);
    }
    if (vFloor.z == uHeight && vFloor.w == 0. && uPulse > 0.) {
      vec2 edge = vFloor.xy - abs(vLocal.xz);
      float rim = min(edge.x,edge.y);
      float shine = part == 0. ? exp(-rim*.15) * .37 : .65*exp(-abs(height-35.)*.34);
      float seam = part == 0. ? 0. : exp(-height*.28);
      color += uPulse * brass * (shine + seam*.83 + .012);
    }
    float distanceDown = max(0.,uHeight-vFloor.z);
    vec3 air = mix(vec3(.08,.145,.19),vec3(.015,.038,.078),uWeather.y);
    color = mix(color, air, min(.72, .008*distanceDown));
    gl_FragColor = vec4(film(color), 1.);
  }
`;

function surface(repeat = false): T.Texture {
  const texture = new T.Texture();
  texture.wrapS = texture.wrapT = repeat ? T.RepeatWrapping : T.MirroredRepeatWrapping;
  texture.minFilter = T.LinearMipmapLinearFilter;
  texture.anisotropy = 4;
  return texture;
}

export class FloorMaterial extends T.ShaderMaterial {
  private readonly art = artwork();
  private readonly images = [
    this.art.sky,
    this.art.cloud,
    this.art.slate,
    this.art.rooms,
    this.art.night,
    this.art.light,
  ];

  constructor() {
    super({
      vertexShader,
      fragmentShader,
      uniforms: {
        uCity: { value: surface() },
        uClouds: { value: surface() },
        uStone: { value: surface(true) },
        uRooms: { value: surface() },
        uStars: { value: surface() },
        uGarden: { value: surface() },
        uBaked: { value: 0 },
        uMaps: { value: new T.Vector4(0, 0, 0, 0) },
        uMoving: { value: new T.Vector4() },
        uBottom: { value: -1e6 },
        uEye: { value: new T.Vector3() },
        uWeather: { value: new T.Vector2() },
        uHeight: { value: 0 },
        uPulse: { value: 0 },
      },
    });
  }

  private readonly maps: T.Texture[] = [
    this.uniforms.uCity.value,
    this.uniforms.uClouds.value,
    this.uniforms.uStone.value,
    this.uniforms.uRooms.value,
    this.uniforms.uStars.value,
    this.uniforms.uGarden.value,
  ];

  sync(renderer: T.WebGLRenderer): void {
    this.maps.forEach((map, i) => {
      const image = this.images[i];
      if (map.image || !ready(image)) return;
      map.image = image;
      map.needsUpdate = true;
      renderer.initTexture(map);
      if (i < 4) this.uniforms.uMaps.value.setComponent(i, 1);
      if (image === this.art.light) this.uniforms.uBaked.value = 1;
    });
  }

  override dispose(): void {
    for (const map of this.maps) map.dispose();
    super.dispose();
  }
}
