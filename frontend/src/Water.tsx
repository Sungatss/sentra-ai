import { useEffect, useRef, type ReactNode } from "react";

/** The water carries the state of a run: calm teal, warm when it needs you, green when an attack was stopped. */
export type Tone = "calm" | "wait" | "safe" | "fail";
const palettes: Record<Tone, [string, string, string]> = {
  calm: ["#063743", "#137a83", "#8fe8dc"],
  wait: ["#4a2413", "#a8562a", "#ffd1b3"],
  safe: ["#04352c", "#0d7350", "#a8f0c6"],
  fail: ["#070f26", "#16306a", "#7b93ff"],
};
const rgb = (hex: string) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255);

const vertex = "attribute vec2 p;void main(){gl_Position=vec4(p,0.,1.);}";
// The same water as the reference design.
const fragment = `
precision highp float;
uniform vec2 r; uniform float t; uniform vec3 ca, cb, cc;
float h(vec2 p){return fract(sin(dot(p,vec2(127.1,311.7)))*43758.5453);}
float n(vec2 p){vec2 i=floor(p),f=fract(p);f=f*f*(3.-2.*f);
  return mix(mix(h(i),h(i+vec2(1.,0.)),f.x),mix(h(i+vec2(0.,1.)),h(i+1.),f.x),f.y);}
float fbm(vec2 p){float v=0.,a=.5;for(int i=0;i<4;i++){v+=a*n(p);p=p*2.03+vec2(1.7,9.2);a*=.5;}return v;}
void main(){
  vec2 uv=gl_FragCoord.xy/r;
  vec2 p=uv*vec2(r.x/r.y,1.)*1.15;
  float tt=t*.045;
  vec2 q=vec2(fbm(p+vec2(tt,0.)),fbm(p+vec2(5.2,1.3)-tt));
  vec2 w=vec2(fbm(p+2.*q+vec2(1.7,9.2)+tt*.6),fbm(p+2.*q+vec2(8.3,2.8)-tt*.5));
  float f=fbm(p+1.6*w);
  float sheen=smoothstep(.4,1.,f)*smoothstep(0.,1.,uv.y+w.x*.5);
  vec3 col=mix(ca,cb,smoothstep(.1,.9,f));
  col=mix(col,cc,sheen*.5);
  col+=pow(max(0.,w.y-.35),2.)*.5*cc;
  vec2 g=p*9.; vec2 id=floor(g); float s=h(id); vec2 gv=fract(g)-.5;
  gv+=vec2(h(id+3.1),h(id+7.7))*.5-.25;
  float tw=pow(.5+.5*sin(t*1.4+s*80.),6.);
  float on=step(.93,s)*smoothstep(.45,.85,f+uv.y*.25);
  float d=length(gv);
  float core=smoothstep(.07,0.,d)+.35*smoothstep(.25,0.,d);
  float ray=(smoothstep(.018,0.,abs(gv.x))*smoothstep(.42,0.,abs(gv.y))+smoothstep(.018,0.,abs(gv.y))*smoothstep(.42,0.,abs(gv.x)));
  col+=on*tw*(core+ray*.8)*vec3(1.,.98,.94);
  col*=mix(.7,1.06,smoothstep(1.3,.1,length(uv-vec2(.45,.8))));
  col+=(h(gl_FragCoord.xy+fract(t))-.5)*.08;
  gl_FragColor=vec4(col,1.);
}`;

interface Props { tone: Tone; busy?: boolean; className?: string; children: ReactNode }

export function Water({ tone, busy = false, className = "", children }: Props) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const live = useRef({ tone, busy });
  live.current = { tone, busy };
  const redraw = useRef(() => {});

  useEffect(() => {
    const el = canvas.current!;
    const gl = el.getContext("webgl", { antialias: false, premultipliedAlpha: false, powerPreference: "low-power" });
    if (!gl) return; // The CSS background stays visible.
    const shader = (type: number, source: string) => {
      const s = gl.createShader(type)!;
      gl.shaderSource(s, source);
      gl.compileShader(s);
      return s;
    };
    const program = gl.createProgram();
    gl.attachShader(program, shader(gl.VERTEX_SHADER, vertex));
    gl.attachShader(program, shader(gl.FRAGMENT_SHADER, fragment));
    gl.linkProgram(program);
    if (!gl.getProgramParameter(program, gl.LINK_STATUS)) return;
    gl.useProgram(program);
    gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW);
    const at = gl.getAttribLocation(program, "p");
    gl.enableVertexAttribArray(at);
    gl.vertexAttribPointer(at, 2, gl.FLOAT, false, 0, 0);
    const place = (name: string) => gl.getUniformLocation(program, name);
    const u = { r: place("r"), t: place("t"), c: [place("ca"), place("cb"), place("cc")] };

    const still = window.matchMedia("(prefers-reduced-motion: reduce)");
    const now = palettes[live.current.tone].map(rgb);
    let clock = 12;
    let speed = 1;
    let last = 0;
    let frame = 0;
    const draw = (ms: number) => {
      const quiet = still.matches;
      if (!quiet) frame = requestAnimationFrame(draw);
      const dt = Math.min(ms - last, 100) / 1000;
      if (!quiet && ms - last < 30) return;
      last = ms;
      const ease = quiet ? 1 : 1 - Math.exp(-dt * 4);
      const goal = palettes[live.current.tone].map(rgb);
      now.forEach((c, i) => c.forEach((v, j) => { c[j] = v + (goal[i][j] - v) * ease; }));
      speed += ((live.current.busy ? 5 : 1) - speed) * ease;
      clock += quiet ? 0 : dt * speed;
      const w = el.clientWidth, h = el.clientHeight;
      if (el.width !== w || el.height !== h) { el.width = w; el.height = h; gl.viewport(0, 0, w, h); }
      gl.uniform2f(u.r, w, h);
      gl.uniform1f(u.t, clock);
      now.forEach((c, i) => gl.uniform3f(u.c[i], c[0], c[1], c[2]));
      gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
    };
    const restart = () => { cancelAnimationFrame(frame); frame = requestAnimationFrame(draw); };
    redraw.current = () => { if (still.matches) restart(); };
    restart();
    still.addEventListener("change", restart);
    const resize = new ResizeObserver(() => redraw.current());
    resize.observe(el);
    return () => { cancelAnimationFrame(frame); still.removeEventListener("change", restart); resize.disconnect(); };
  }, []);
  useEffect(() => redraw.current(), [tone]);

  return (
    <section className={`hero ${tone} ${className}`}>
      <canvas ref={canvas} aria-hidden="true" />
      {children}
    </section>
  );
}
