/* Controle de Mortes — código comum ao app e ao service worker:
 * armazenamento no celular (IndexedDB), chamada ao servidor e envio da fila. */
var CM = (function () {
  var NOME_DB = 'controle-mortes', VERSAO_DB = 1, _db = null, enviando = null;

  function abrir() {
    if (_db) return Promise.resolve(_db);
    return new Promise(function (ok, falha) {
      var r = indexedDB.open(NOME_DB, VERSAO_DB);
      r.onupgradeneeded = function () {
        var d = r.result;
        if (!d.objectStoreNames.contains('fila')) d.createObjectStore('fila', { keyPath: 'idLocal' });
        if (!d.objectStoreNames.contains('kv')) d.createObjectStore('kv');
      };
      r.onsuccess = function () { _db = r.result; _db.onversionchange = function () { _db.close(); _db = null; }; ok(_db); };
      r.onerror = function () { falha(r.error); };
    });
  }
  function op(loja, modo, fn) {
    return abrir().then(function (d) {
      return new Promise(function (ok, falha) {
        var t = d.transaction(loja, modo), req = fn(t.objectStore(loja));
        t.oncomplete = function () { ok(req ? req.result : undefined); };
        t.onerror = function () { falha(t.error); };
        t.onabort = function () { falha(t.error || new Error('Falha ao gravar no celular')); };
      });
    });
  }

  var kv = {
    get: function (k) { return op('kv', 'readonly', function (s) { return s.get(k); }); },
    set: function (k, v) { return op('kv', 'readwrite', function (s) { return s.put(v, k); }); }
  };
  var fila = {
    todos: function () {
      return op('fila', 'readonly', function (s) { return s.getAll(); })
        .then(function (l) { return (l || []).sort(function (a, b) { return a.criadoEm < b.criadoEm ? -1 : 1; }); });
    },
    add: function (item) { return op('fila', 'readwrite', function (s) { return s.put(item); }); },
    del: function (id) { return op('fila', 'readwrite', function (s) { return s.delete(id); }); },
    contar: function () { return op('fila', 'readonly', function (s) { return s.count(); }); }
  };

  function erroRede(det) { var e = new Error('Sem conexão com o servidor'); e.rede = true; e.detalhe = det; return e; }

  /** Chama o servidor (Google Apps Script). Erros de rede vêm com e.rede = true. */
  function api(acao, dados, tempoMs) {
    var url = self.API_URL;
    if (!url || /COLE/i.test(url)) return Promise.reject(new Error('Endereço do servidor não configurado no arquivo config.js.'));
    var ctl = typeof AbortController !== 'undefined' ? new AbortController() : null;
    var timer = ctl ? setTimeout(function () { ctl.abort(); }, tempoMs || 45000) : null;
    return fetch(url, {
      method: 'POST', redirect: 'follow', signal: ctl ? ctl.signal : undefined,
      headers: { 'Content-Type': 'text/plain;charset=utf-8' },
      body: JSON.stringify(Object.assign({ acao: acao }, dados || {}))
    }).then(function (r) {
      if (!r.ok) throw erroRede('HTTP ' + r.status);
      return r.text();
    }, function (e) { throw erroRede(e && e.message); })
      .then(function (t) {
        var j;
        try { j = JSON.parse(t); } catch (e) { throw erroRede('Resposta inválida'); }
        if (!j.ok) throw new Error(j.erro || 'Erro no servidor');
        return j.dados;
      })
      .finally(function () { if (timer) clearTimeout(timer); });
  }

  /** Envia tudo que está na fila. Para no primeiro erro de rede (tenta de novo depois). */
  function enviarFila(progresso) {
    if (enviando) return enviando;
    enviando = (async function () {
      var r = { enviados: 0, erros: 0, restantes: 0, semRede: false };
      var pin = (await kv.get('pin')) || '';
      var itens = await fila.todos();
      for (var i = 0; i < itens.length; i++) {
        var it = itens[i];
        if (progresso) progresso(i + 1, itens.length);
        try {
          await api('registrarMorte', { pin: pin, dados: it }, 60000);
          await fila.del(it.idLocal);
          r.enviados++;
        } catch (e) {
          if (e.rede) { r.semRede = true; break; }
          it.erro = e.message; it.tentativas = (it.tentativas || 0) + 1;
          await fila.add(it);
          r.erros++;
        }
      }
      r.restantes = await fila.contar();
      if (r.enviados) { var d = new Date(); d.setMinutes(d.getMinutes() - d.getTimezoneOffset()); await kv.set('ultimoEnvio', d.toISOString().slice(0, 16)); }
      return r;
    })();
    return enviando.finally(function () { enviando = null; });
  }

  function normBrinco(s) {
    var t = String(s || '').toUpperCase().replace(/[^0-9A-Z]/g, '');
    var z = t.replace(/^0+/, '');
    return z || t;
  }

  return { kv: kv, fila: fila, api: api, enviarFila: enviarFila, normBrinco: normBrinco };
})();
