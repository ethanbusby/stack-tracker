// Packs the app into one HTML file you can copy to the tuning laptop: node build.js [output]
const fs = require('fs'), path = require('path');
const read = f => fs.readFileSync(path.join(__dirname, f), 'utf8');
const html = read('index.html').replace(/<script src="([^"]+)"><\/script>/g, (_, f) => `<script>\n${read(f).replace(/<\/script/gi, '<\\/script')}</script>`);
fs.writeFileSync(process.argv[2] || path.join(__dirname, 'ls-tuner.html'), html);
