'use strict';
// Turns prompt-tab's colored terminal output into an HTML "terminal window",
// so a headless browser can screenshot it. Usage:
//   FORCE_COLOR=1 COLUMNS=104 prompt-tab ... | node demo/ansi2html.js "prompt-tab --days 7" > out.html
const title = process.argv[2] || 'prompt-tab';
let input = '';
process.stdin.setEncoding('utf8');
process.stdin.on('data', (d) => (input += d));
process.stdin.on('end', () => {
  const colors = { 31: '#ff6b6b', 32: '#5be37d', 33: '#ffc552', 35: '#c49bff', 36: '#4fd8e6', 90: '#7d8794' };
  const escHtml = (s) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  let html = '';
  const stack = [];
  for (const part of input.split(/(\x1b\[\d+m)/)) {
    const m = part.match(/^\x1b\[(\d+)m$/);
    if (!m) { html += escHtml(part); continue; }
    const code = Number(m[1]);
    if (code === 0) { while (stack.length) { html += '</span>'; stack.pop(); } continue; }
    let style = '';
    if (code === 1) style = 'font-weight:700;color:#ffffff';
    else if (code === 2) style = 'opacity:.6';
    else if (colors[code]) style = 'color:' + colors[code];
    html += `<span style="${style}">`;
    stack.push(code);
  }
  while (stack.length) { html += '</span>'; stack.pop(); }
  process.stdout.write(`<!DOCTYPE html><html><head><meta charset="utf-8"><style>
  html,body{margin:0;background:#11151c;}
  .wrap{width:1600px;height:900px;box-sizing:border-box;padding:56px 64px;display:flex;align-items:center;justify-content:center;
    background:radial-gradient(1200px 600px at 20% 0%,#1d2a3a 0%,#11151c 60%);}
  .win{width:100%;border-radius:14px;background:#0b0e13;box-shadow:0 30px 80px rgba(0,0,0,.55),0 0 0 1px #262d38;overflow:hidden;}
  .bar{height:44px;display:flex;align-items:center;gap:9px;padding:0 18px;background:#161b23;border-bottom:1px solid #222935;}
  .dot{width:13px;height:13px;border-radius:50%;}
  .t{flex:1;text-align:center;color:#8a94a3;font:500 15px "Segoe UI",sans-serif;margin-right:60px;}
  pre{margin:0;padding:10px 26px 22px;color:#dfe5ee;font:17.5px/1.45 "Cascadia Mono","Cascadia Code",Consolas,monospace;}
  </style></head><body><div class="wrap"><div class="win">
  <div class="bar"><span class="dot" style="background:#ff5f57"></span><span class="dot" style="background:#febc2e"></span><span class="dot" style="background:#28c840"></span><span class="t">${escHtml(title)}</span></div>
  <pre>${html}</pre></div></div></body></html>`);
});
