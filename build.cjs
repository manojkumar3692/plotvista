const { customerPlan } = require('./records.cjs');
const fs = require('node:fs');
const logo =
  '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 40 42"><path d="M20 2 39 12.5 20 23 1 12.5z" fill="#115f51"/><path d="m1 18 19 10.5L39 18v5L20 33.5 1 23z" fill="#689684"/><path d="m1 27.5 19 10.4 19-10.4" fill="none" stroke="#bc955d" stroke-width="3.3"/></svg>';
const icon =
  '<link rel="icon" href="data:image/svg+xml;base64,' + Buffer.from(logo).toString('base64') + '">';
function compile(entry) {
  const out = require('esbuild').buildSync({
    entryPoints: [entry],
    bundle: true,
    format: 'iife',
    write: false,
    minify: true,
    legalComments: 'inline',
    define: { 'process.env.NODE_ENV': '"production"' },
  });
  return out.outputFiles[0].text.replace(/<\/script/gi, '<\\/script');
}
const js = compile('app.jsx');
const projectActions = fs.readFileSync('project-actions.css', 'utf8');
const leaflet = fs.readFileSync('node_modules/leaflet/dist/leaflet.css', 'utf8')
  .replace(/url\(images\/[^)]+\)/g, 'none');
const mapStyles = leaflet + fs.readFileSync('location.css', 'utf8');
const styles = fs.readFileSync('style.css', 'utf8') + projectActions + mapStyles;
const licenses = ['three', 'react', 'react-dom', 'scheduler', 'leaflet']
  .map((n) => n + '\n' + fs.readFileSync('node_modules/' + n + '/LICENSE', 'utf8'))
  .join('\n');
const plan = JSON.parse(fs.readFileSync('scene.json', 'utf8'));
function bundle(editable) {
  const snapshot = editable ? plan : customerPlan(plan);
  const state =
    editable === null
      ? '__PROJECT_STATE__'
      : JSON.stringify({ editable, plan: snapshot }).replace(/</g, '\\u003c');
  return (
    '<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">' +
    icon +
    '<title>Interactive plot layout</title><style>' +
    styles +
    '</style></head><body><div id="root"></div><script type="application/json" id="layout">' +
    state +
    '</script><script id="runtime">' +
    js +
    '</script><!--\n' +
    licenses +
    '\n--></body></html>'
  );
}
fs.writeFileSync('index.html', bundle(true));
fs.writeFileSync('customer.html', bundle(false));
fs.writeFileSync('shell.html', bundle(null));

// Keep the marketing and account pages independent of the 3D bundle.
const fontRoot = 'node_modules/@fontsource-variable';
function fontFace(name, folder, style, weights) {
  const file = `${fontRoot}/${folder}/files/${folder}-latin-wght-${style}.woff2`;
  const bytes = fs.readFileSync(file).toString('base64');
  return `@font-face{font-family:"${name}";font-style:${style};font-weight:${weights};
    font-display:swap;src:url(data:font/woff2;base64,${bytes}) format("woff2")}`;
}
const landingFonts = [
  fontFace('Fraunces', 'fraunces', 'normal', '100 900'),
  fontFace('Fraunces', 'fraunces', 'italic', '100 900'),
  fontFace('DM Sans', 'dm-sans', 'normal', '100 1000'),
].join('');
const fontLicenses = ['fraunces', 'dm-sans']
  .map(folder => fs.readFileSync(`${fontRoot}/${folder}/LICENSE`, 'utf8'))
  .join('\n');
fs.writeFileSync(
  'home.html',
  '<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">' +
    icon +
    '<title>PlotVista · Interactive 3D site plans</title><style>' +
    landingFonts + fs.readFileSync('home.css', 'utf8') + projectActions + mapStyles +
    '</style></head><body><div id="root"></div><script type="application/json" id="account">__HOME_STATE__</script><script>' +
    compile('home.jsx') +
    '</script><!--' +
    licenses + '\n' + fontLicenses +
    '--></body></html>'
);
