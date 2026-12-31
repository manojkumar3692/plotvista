// Publish only static artwork. Render supplies user-specific pages and the API.
const fs = require('node:fs');
const backend = new URL(process.env.PLOT_RENDER_ORIGIN);
if (backend.protocol !== 'https:' || !backend.hostname.endsWith('.onrender.com') ||
    backend.origin !== process.env.PLOT_RENDER_ORIGIN) throw Error('Expected an HTTPS Render origin');
const output = '.vercel/output';
fs.mkdirSync(output+'/static', {recursive:true});
for (const file of ['neighborhood.png','map-preview.png','street-preview.png','home-preview.png']) {
  fs.copyFileSync(file, output+'/static/'+file);
}
fs.writeFileSync(output+'/config.json',JSON.stringify({
  version:3, routes:[{handle:'filesystem'}, {src:'/(.*)',dest:backend.origin+'/$1'}]
}));
