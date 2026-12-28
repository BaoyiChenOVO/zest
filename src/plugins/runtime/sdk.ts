export const CCA_SDK_SOURCE = `
(function () {
  var nextId = 1;
  var pending = Object.create(null);
  var listeners = Object.create(null);

  function call(method, params) {
    return new Promise(function (resolve, reject) {
      var id = 'm' + (nextId++);
      pending[id] = { resolve: resolve, reject: reject };
      try {
        parent.postMessage({ __cca: 1, id: id, method: method, params: params || {} }, '*');
      } catch (e) {
        delete pending[id];
        reject(e);
      }
    });
  }

  function emitLocal(name, payload) {
    var exact = listeners[name];
    if (exact && exact.length) {
      exact.slice().forEach(function (fn) {
        try { fn(payload, name); } catch (e) {}
      });
    }
    var wild = listeners['*'];
    if (wild && wild.length) {
      wild.slice().forEach(function (fn) {
        try { fn(payload, name); } catch (e) {}
      });
    }
  }

  function onEvent(name, fn) {
    if (typeof fn !== 'function') return function () {};
    var key = String(name || '*');
    if (!listeners[key]) listeners[key] = [];
    listeners[key].push(fn);
    return function () { offEvent(key, fn); };
  }

  function offEvent(name, fn) {
    var key = String(name || '*');
    var list = listeners[key];
    if (!list) return;
    var idx = list.indexOf(fn);
    if (idx >= 0) list.splice(idx, 1);
  }

  window.addEventListener('message', function (ev) {
    var d = ev.data;
    if (!d || d.__cca !== 1) return;
    if (d.type === 'event' && typeof d.event === 'string') {
      emitLocal(d.event, d.payload);
      return;
    }
    if (!d.id) return;
    var entry = pending[d.id];
    if (!entry) return;
    delete pending[d.id];
    if (d.error) entry.reject(new Error(String(d.error)));
    else entry.resolve(d.result);
  });

  window.addEventListener('error', function (ev) {
    try {
      parent.postMessage({
        __cca: 1,
        type: 'runtime_error',
        message: String((ev && ev.message) || '脚本运行错误'),
        line: ev && ev.lineno ? ev.lineno : 0,
        col: ev && ev.colno ? ev.colno : 0
      }, '*');
    } catch (e) {}
  });

  window.addEventListener('unhandledrejection', function (ev) {
    try {
      var reason = ev && ev.reason;
      var msg = reason && reason.message ? reason.message : String(reason || '未处理的异步错误');
      parent.postMessage({
        __cca: 1,
        type: 'runtime_error',
        message: msg,
        line: 0,
        col: 0
      }, '*');
    } catch (e) {}
  });

  var meta = window.__CCA_META__ || { theme: 'dark', plugin: {} };

  function mergeOpts(base, opts) {
    var out = Object.assign({}, base);
    if (opts && typeof opts === 'object') {
      Object.assign(out, opts);
    }
    return out;
  }

  window.cca = {
    theme: meta.theme,
    plugin: meta.plugin,
    storage: {
      get: function (key) { return call('storage.get', { key: String(key) }); },
      set: function (key, value) { return call('storage.set', { key: String(key), value: value }); },
      remove: function (key) { return call('storage.remove', { key: String(key) }); },
      getAll: function () { return call('storage.getAll', {}); }
    },
    clipboard: {
      write: function (text) { return call('clipboard.write', { text: String(text || '') }); },
      read: function () { return call('clipboard.read', {}); }
    },
    events: {
      list: function (opts) { return call('inbox.list', opts || {}); },
      refresh: function (opts) { return call('inbox.list', mergeOpts({ refresh: true }, opts)); },
      on: onEvent,
      off: offEvent
    },
    inbox: {
      list: function (opts) { return call('inbox.list', opts || {}); },
      refresh: function (opts) { return call('inbox.list', mergeOpts({ refresh: true }, opts)); }
    },
    sms: {
      list: function (opts) { return call('inbox.list', mergeOpts({ source: 'sms', limit: 100 }, opts)); },
      refresh: function (opts) { return call('inbox.list', mergeOpts({ source: 'sms', limit: 100, refresh: true }, opts)); }
    },
    chat: {
      send: function (prompt, opts) { return call('chat.send', mergeOpts({ prompt: String(prompt || '') }, opts)); }
    },
    reminders: {
      list: function () { return call('reminders.list', {}); },
      add: function (opts) { return call('reminders.add', opts || {}); },
      update: function (id, patch) { return call('reminders.update', mergeOpts({ id: String(id || '') }, patch)); },
      complete: function (id) { return call('reminders.complete', { id: String(id || '') }); },
      delete: function (id) { return call('reminders.delete', { id: String(id || '') }); }
    },
    plans: {
      list: function () { return call('plans.list', {}); },
      add: function (opts) { return call('plans.add', opts || {}); },
      update: function (id, patch) { return call('plans.update', mergeOpts({ id: String(id || '') }, patch)); },
      complete: function (id) { return call('plans.complete', { id: String(id || '') }); },
      delete: function (id) { return call('plans.delete', { id: String(id || '') }); }
    },
    agenda: {
      list: function () { return call('agenda.list', {}); },
      publish: function (items, opts) { return call('agenda.publish', mergeOpts({ items: Array.isArray(items) ? items : [] }, opts)); },
      clear: function () { return call('agenda.clear', {}); }
    },
    pickups: {
      list: function () { return call('pickups.list', {}); },
      add: function (opts) { return call('pickups.add', opts || {}); },
      collect: function (opts) { return call('pickups.collect', opts || {}); }
    },
    ledger: {
      query: function (opts) { return call('ledger.query', opts || {}); },
      add: function (opts) { return call('ledger.add', opts || {}); }
    },
    bus: {
      emit: function (topic, payload, opts) { return call('plugins.emit', mergeOpts({ topic: String(topic || ''), payload: payload }, opts)); },
      on: onEvent,
      off: offEvent
    },
    capabilities: {
      list: function () { return call('capabilities.list', {}); }
    },
    tasks: {
      list: function () { return call('tasks.list', {}); },
      create: function (opts) { return call('tasks.create', opts || {}); }
    },
    navigate: function (target) { return call('navigate', { target: String(target || '') }); },
    plugins: {
      list: function () { return call('plugins.list', {}); },
      readData: function (pluginId, key) { return call('plugins.readData', { pluginId: String(pluginId || ''), key: key }); },
      writeData: function (pluginId, payload) { return call('plugins.writeData', mergeOpts({ pluginId: String(pluginId || '') }, payload)); },
      emit: function (topic, payload, opts) { return call('plugins.emit', mergeOpts({ topic: String(topic || ''), payload: payload }, opts)); }
    },
    toast: function (text) { return call('toast', { text: String(text || '') }); },
    ui: {
      toast: function (text) { return call('toast', { text: String(text || '') }); }
    },
    ask: function (prompt) { return call('ask', { prompt: String(prompt || '') }); },
    notify: function (opts) { return call('notify', opts || {}); },
    openLink: function (url, fallbackUrl) { return call('openLink', { url: String(url || ''), fallbackUrl: fallbackUrl }); },
    calendar: {
      list: function (days) { return call('calendar.list', { days: Number(days || 7) }); },
      create: function (opts) { return call('calendar.create', opts || {}); }
    },
    alarm: {
      set: function (opts) { return call('alarm.set', opts || {}); }
    },
    timer: {
      set: function (opts) { return call('timer.set', opts || {}); }
    }
  };

  function reportHeight() {
    try {
      var h = Math.max(
        document.documentElement ? document.documentElement.scrollHeight : 0,
        document.body ? document.body.scrollHeight : 0
      );
      if (h > 0) {
        parent.postMessage({ __cca: 1, id: 'resize', method: 'resize', params: { height: h } }, '*');
      }
    } catch (e) {}
  }

  window.addEventListener('DOMContentLoaded', function () {
    reportHeight();
    setTimeout(reportHeight, 120);
    setTimeout(reportHeight, 400);
    if (typeof ResizeObserver !== 'undefined') {
      var ro = new ResizeObserver(reportHeight);
      ro.observe(document.documentElement);
      if (document.body) ro.observe(document.body);
    }
  });
  window.addEventListener('load', reportHeight);
})();
`;
