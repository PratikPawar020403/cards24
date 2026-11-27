const fs = require('fs');
const path = require('path');

const css = fs.readFileSync(path.join(__dirname, 'style.css'), 'utf8');
const cardCss = fs.readFileSync(path.join(__dirname, 'cards.css'), 'utf8');
const cardJs = fs.readFileSync(path.join(__dirname, 'cards.js'), 'utf8');
const logic = fs.readFileSync(path.join(__dirname, 'logic.js'), 'utf8');
const nudgeMsgs = fs.readFileSync(path.join(__dirname, 'nudge-messages.js'), 'utf8');
const app = fs.readFileSync(path.join(__dirname, 'app.js'), 'utf8');

const html = `<!doctype html><html><head><meta charset=utf8><meta name=viewport content="width=device-width,initial-scale=1,viewport-fit=cover"><link rel="manifest" href="manifest.json"><link rel="apple-touch-icon" sizes="180x180" href="icons/apple-touch-icon-180.png"><meta name="mobile-web-app-capable" content="yes"><meta name="apple-mobile-web-app-capable" content="yes"><meta name="apple-mobile-web-app-title" content="Cards24"><meta name="apple-mobile-web-app-status-bar-style" content="black-translucent"><meta name="theme-color" content="#0d0704"><style>:root{color-scheme:dark;box-sizing:border-box}html,body{margin:0;padding:0;font:14px -apple-system,BlinkMacSystemFont,sans-serif;background:#0d0704;color:#f8f4e6}img{max-width:100%}[hidden]:not([hidden=until-found i]){display:none!important}</style></head><body>
<title>Rummy Room</title>
<meta name="claude:viewport-fit-sides" content="cover">
<link rel="preconnect" href="https://fonts.googleapis.com">
<link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Barlow+Condensed:wght@600;700&family=Cinzel:wght@600;700;800;900&family=DM+Sans:wght@400;500;700&family=Marcellus&family=Playfair+Display:wght@700&family=Yatra+One&display=swap">
<style>
${css}
${cardCss}
</style>
<div id="app"></div>
<div class="rotate" role="alert">
  <div class="rotate-glow"></div>
  <div class="phone-frame">
    <div class="phone-notch"></div>
    <div class="phone-screen">
      <div class="phone-mini-cards"><span>🂡</span><span>🂮</span><span>🂫</span></div>
    </div>
  </div>
  <h2 class="rotate-title">Rotate your device</h2>
  <p class="rotate-sub">For the best Rummy experience, please turn your phone sideways.</p>
</div>
<script>
${cardJs}
</script>
<script>
${logic}
</script>
<script>
${nudgeMsgs}
</script>
<script>
${app}
</script>
</body></html>
`;

fs.writeFileSync(path.join(__dirname, 'Rummy.html'), html, 'utf8');
console.log('Rummy.html successfully synchronized with style.css, cards.css, cards.js, logic.js, and app.js!');
