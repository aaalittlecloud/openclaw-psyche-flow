// A family of translucent, closed curves on a deformed sphere.
// Draw directly at the display scale. Pause offscreen and on reduced motion.
const palettes = [
  ['#24e1ea','#1161fb','#6847fc','#cf64ff','#ff9aab'],
  ['#ffcf54','#ff7c39','#f43575','#b541eb','#ffb471'],
  ['#84ffe1','#009dd5','#2853f7','#9846ff','#e78cf8'],
];

export function initOrb() {
  const canvas = document.querySelector('#orb');
  const ctx = canvas.getContext('2d');
  const buttons = document.querySelectorAll('.art button');
  const reduced = matchMedia('(prefers-reduced-motion: reduce)');
  const { sin, cos, PI } = Math;
  let active = 0, time = 0, frame = 0, last = 0, visible = false;
  const steps = 144;
  const angles = Array.from({length:steps},(_,i) => {
    const a = i/steps*PI*2;
    return [cos(a),sin(a),sin(2*a),cos(2*a),cos(3*a),sin(3*a)];
  });

  function draw() {
    const dark = document.documentElement.dataset.theme === 'dark';
    const colors = palettes[active];
    const unit = canvas.width / 1000;
    ctx.setTransform(unit,0,0,unit,canvas.width/2,canvas.height/2);
    ctx.clearRect(-500,-500,1000,1000);
    function halo(x,y,r,inner,outer) {
      const gradient = ctx.createRadialGradient(x,y,0,x,y,r);
      gradient.addColorStop(0,inner);
      gradient.addColorStop(1,outer);
      ctx.fillStyle=gradient;
      ctx.fillRect(x-r,y-r,r*2,r*2);
    }
    halo(10,25,468,colors[2]+'38',colors[1]+'00');
    halo(-136,-102,290,colors[0]+'6f',colors[0]+'00');
    halo(168,112,258,colors[4]+'8a',colors[4]+'00');

    const rotation = -.52+.22*sin(time*.54);
    ctx.rotate(rotation);
    const tint = ctx.createLinearGradient(-300,-280,260,310);
    colors.forEach((color,i) => tint.addColorStop([0,.31,.57,.78,1][i],color));
    const light = ctx.createLinearGradient(-350,40,320,0);
    light.addColorStop(0,'#fff');
    light.addColorStop(.24,colors[0]);
    light.addColorStop(.53,'#ffffff');
    light.addColorStop(.89,colors[4]);
    light.addColorStop(1,'#ffffff');
    const phase = time*.39 + active*1.9;
    const p=sin(phase), q=cos(phase);
    const lift=.6+.11*sin(time*.77);
    // Tilt changes across the shell to create folded, intersecting bands.
    for (let j=0;j<=156;j++) {
      const u = j/156, f=u*2-1;
      const tilt = f*1.15 + .22*sin(phase*1.2) + .27;
      const r=316 - 58*f*f;
      const h=154*f;
      const bend=cos(tilt), rise=sin(tilt);
      const twist=f*1.05, s=sin(twist), c=cos(twist);
      ctx.beginPath();
      for(const [x,y,s2,c2,c3,s3] of angles) {
        const wave = (s2*q+c2*p)*lift + (c3*q-s3*p)*.34;
        const rad=r + 36*wave;
        const X=rad*x;
        const Y=rad*y*bend + (h+105*wave)*rise;
        ctx.lineTo(X*c-Y*s,Y*c+X*s);
      }
      ctx.closePath();
      const shine=Math.pow(.5+.5*cos(PI*6*u+phase),6);
      ctx.globalAlpha=.11 + .085*(1-f*f);
      ctx.lineWidth=7.8;
      ctx.strokeStyle=tint;
      ctx.stroke();
      ctx.globalAlpha=(dark ? .43 : .5) + .18*shine;
      ctx.lineWidth=(j%6===0 ? 1.85 : .83);
      ctx.strokeStyle= j%6===0 || shine>.82 ? light : tint;
      ctx.stroke();
    }
    ctx.globalAlpha=1;
    halo(0,0,215,dark?'#bcd0ff52':'#ffffffa8','#ffffff00');
  }

  function loop(now) {
    if(now-last>48) {
      time+=Math.min(.06,(now-last)/1000);
      last=now;
      draw();
    }
    frame=requestAnimationFrame(loop);
  }
  function sync() {
    cancelAnimationFrame(frame);
    draw();
    if(visible && !document.hidden && !reduced.matches) frame=requestAnimationFrame(loop);
  }
  buttons.forEach((btn,i) => btn.onclick=()=>{
    active=i;
    buttons.forEach((b,k)=>b.setAttribute('aria-pressed',String(k===i)));
    draw();
  });
  new ResizeObserver(()=>{
    const size=Math.min(1400,Math.round(canvas.clientWidth*Math.min(devicePixelRatio,2)));
    if(size && canvas.width!==size) {
      canvas.width=canvas.height=size;
      draw();
    }
  }).observe(canvas);
  new IntersectionObserver(([entry])=>{visible=entry.isIntersecting;sync()}).observe(canvas);
  reduced.addEventListener('change',sync);
  document.addEventListener('visibilitychange',sync);
  addEventListener('themechange',draw);
  sync();
}
