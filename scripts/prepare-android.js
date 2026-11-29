const fs = require('node:fs');
const path = require('node:path');
const root = path.resolve(__dirname, '..');
const dest = path.join(root, 'android/build/assets');
fs.mkdirSync(dest, { recursive: true });
for (const stale of ['player.js', 'account.js', 'mobile.css', 'channels.json']) {
    const file = path.join(dest, stale);
    if (fs.existsSync(file)) fs.unlinkSync(file);
}
const portal = path.join(root, 'server', 'public');
for (const file of ['index.html', 'app.js', 'style.css', 'hls.min.js', 'mp2-ts-loader.js', 'mp2-audio.js', 'avc-fields.js', 'direct-mpegts.js', 'fsr1.js', 'qr-login.js']) {
    fs.copyFileSync(path.join(portal, file), path.join(dest, file));
}
fs.cpSync(path.join(portal, 'vendor'), path.join(dest, 'vendor'), { recursive: true });
for (const file of ['jsQR-1.4.0.js', 'jsQR-LICENSE.txt']) fs.copyFileSync(path.join(root, 'android', file), path.join(dest, file));
console.log('Android: interfaz compartida con navegador, móvil y Android TV.');
