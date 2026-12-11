/* Service worker: deixa o app abrir sem internet e envia a fila quando a conexão volta. */
importScripts('config.js', 'comum.js');

var VERSAO = 'cm-v11';
var APP = ['./', 'index.html', 'config.js', 'comum.js', 'manifest.json', 'fortaleza-192.png', 'fortaleza-512.png', 'fortaleza-192-maskable.png', 'fortaleza-512-maskable.png', 'logo-completa.png', 'logo-simbolo.png',
  'lib/html5-qrcode.min.js', 'lib/tesseract.min.js', 'lib/worker.min.js', 'lib/xlsx.full.min.js', 'lib/jspdf.umd.min.js'];
var PESADOS = ['ocr/tesseract-core-simd-lstm.wasm.js', 'ocr/tesseract-core-lstm.wasm.js', 'ocr/eng.traineddata.gz'];

self.addEventListener('install', function (e) {
  e.waitUntil(caches.open(VERSAO).then(function (c) {
    return c.addAll(APP).then(function () {
      return Promise.all(PESADOS.map(function (u) { return c.add(u).catch(function () {}); }));
    });
  }).then(function () { return self.skipWaiting(); }));
});

self.addEventListener('activate', function (e) {
  e.waitUntil(caches.keys().then(function (ks) {
    return Promise.all(ks.filter(function (k) { return k !== VERSAO; }).map(function (k) { return caches.delete(k); }));
  }).then(function () { return self.clients.claim(); }));
});

self.addEventListener('fetch', function (e) {
  var req = e.request;
  if (req.method !== 'GET') return;
  var url = new URL(req.url);
  if (url.origin !== self.location.origin) return; // servidor do Google: sempre pela rede

  var arquivoFixo = /\/(lib|ocr)\//.test(url.pathname) || /\.png$/.test(url.pathname);
  if (arquivoFixo) {
    // bibliotecas e ícones: do celular primeiro
    e.respondWith(caches.match(req, { ignoreSearch: true }).then(function (r) {
      return r || fetch(req).then(function (resp) {
        if (resp.ok) { var cp = resp.clone(); caches.open(VERSAO).then(function (c) { c.put(req, cp); }); }
        return resp;
      });
    }));
    return;
  }
  // telas do app: abre na hora pelo que está no celular e atualiza em segundo plano quando houver internet
  var chave = req.mode === 'navigate' ? './' : req;
  e.respondWith(caches.open(VERSAO).then(function (c) {
    return c.match(chave, { ignoreSearch: true }).then(function (salvo) {
      var rede = fetch(req).then(function (resp) {
        if (resp.ok) c.put(chave, resp.clone());
        return resp;
      }).catch(function () { return salvo; });
      return salvo || rede;
    });
  }));
});

/* Android/Chrome: envia a fila quando a conexão volta, mesmo com o app fechado. */
self.addEventListener('sync', function (e) {
  if (e.tag !== 'enviar-mortes') return;
  e.waitUntil(CM.enviarFila().then(function (r) {
    return self.clients.matchAll().then(function (cs) {
      cs.forEach(function (c) { c.postMessage({ tipo: 'fila', r: r }); });
      if (r.semRede) throw new Error('sem rede, tentar depois');
    });
  }));
});
