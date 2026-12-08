// Janela animada a 60 fps num processo separado (como o Blender), para o teste da tela ao vivo (RADEON_TELA_TESTE).
// Uso: electron test/tela_janela_animada.js   (fecha sozinha em 60 s)
'use strict';

const { app, BrowserWindow } = require('electron');

const PAGINA = `<!doctype html><meta charset="utf-8"><title>RADEON teste animado</title>
<style>html,body{margin:0;background:#111;overflow:hidden}canvas{display:block}</style><canvas id="c"></canvas><script>
const c=document.getElementById('c'),x=c.getContext('2d');let n=0;
function f(){c.width=innerWidth;c.height=innerHeight;n++;const w=c.width,h=c.height;
x.fillStyle='hsl('+(n%360)+',60%,18%)';x.fillRect(0,0,w,h);
for(let i=0;i<40;i++){const a=n/30+i;x.fillStyle='hsl('+((i*9+n)%360)+',90%,55%)';
x.fillRect(w/2+Math.cos(a*1.3)*w*.4-30,h/2+Math.sin(a*.9)*h*.4-30,60,60);}
x.fillStyle='#fff';x.font='bold 64px Segoe UI';x.fillText('quadro '+n,40,90);requestAnimationFrame(f);}f();
</script>`;

app.setPath('userData', require('path').join(require('os').tmpdir(), 'radeon-tela-animada'));
app.whenReady().then(() => {
  const w = new BrowserWindow({ width: 1280, height: 720, x: 20, y: 20, title: 'RADEON teste animado', focusable: false,
    webPreferences: { sandbox: true, contextIsolation: true, backgroundThrottling: false } });
  w.removeMenu();
  w.on('page-title-updated', (e) => e.preventDefault());
  w.loadURL(`data:text/html;charset=utf-8,${encodeURIComponent(PAGINA)}`);
  w.showInactive();
  setTimeout(() => app.quit(), 60000);
});
