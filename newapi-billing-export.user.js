// ==UserScript==
// @name         New API 账单导出 CSV
// @namespace    local.newapi.billing-export
// @license      MIT
// @homepageURL  https://github.com/ani13-teach/newapi-billing-export
// @version      1.0.2
// @description  手动启动，按当前查询条件读取全部账单并导出 CSV。
// @match        https://*/*
// @match        http://*/*
// @noframes
// @run-at       document-start
// @grant        GM_registerMenuCommand
// @grant        unsafeWindow
// ==/UserScript==

(() => {
  'use strict';
  const page = typeof unsafeWindow === 'undefined' ? window : unsafeWindow;
  const PAGE_SIZE = 100;
  const TYPES = { 0: '未知', 1: '充值', 2: '消费', 3: '管理', 4: '系统', 5: '错误', 6: '退款', 7: '登录' };
  let active = null;

  function logURL(value) {
    try {
      const url = new URL(value, location.href);
      return url.origin === location.origin && /\/api\/log(?:\/self)?\/?$/.test(url.pathname) ? url : null;
    } catch { return null; }
  }

  function parseObject(value) {
    try { return typeof value === 'string' ? JSON.parse(value) : value; }
    catch { return null; }
  }

  function cell(value) {
    let text = value === null || value === undefined ? '' : String(value);
    if (typeof value !== 'number' && /^[\s\u0000-\u001f]*[=+\-@]/.test(text)) text = "'" + text;
    return '"' + text.replace(/"/g, '""') + '"';
  }

  function localTime(seconds) {
    if (seconds === null || seconds === undefined || seconds === '') return '';
    const date = new Date(Number(seconds) * 1000);
    if (!Number.isFinite(date.getTime())) return '';
    const pad = n => String(n).padStart(2, '0');
    return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())}`;
  }

  function panel() {
    const host = document.createElement('div');
    host.id = 'newapi-csv-export';
    host.style.cssText = 'all:initial;position:fixed;top:82px;left:20px;z-index:2147483647;';
    const root = host.attachShadow({ mode: 'open' });
    root.innerHTML = `<style>
      :host{color-scheme:light;font-family:system-ui,-apple-system,"Segoe UI","Microsoft YaHei",sans-serif}
      *{box-sizing:border-box}.box{width:min(360px,calc(100vw - 32px));padding:20px;background:#fff;color:#1f2937;border:1px solid #dce4e0;border-radius:12px;box-shadow:0 8px 32px #102c221f;font-size:14px;line-height:1.6}
      h2{font-size:16px;line-height:1.4;margin:0 0 10px;font-weight:650}.status{margin:0;overflow-wrap:anywhere;white-space:pre-line}.detail{color:#52615b;font-size:12px;margin:6px 0 0;overflow-wrap:anywhere;white-space:pre-line}.detail:empty{display:none}
      progress{display:block;width:100%;height:7px;margin:16px 0 0;accent-color:#18725c}progress[hidden]{display:none}.actions{display:flex;justify-content:flex-end;gap:8px;margin-top:16px}
      button{font:inherit;font-size:13px;border:1px solid #cbd6d0;background:#fff;color:#254d40;border-radius:6px;padding:5px 14px;cursor:pointer}button:hover{background:#eff6f2}button:focus-visible{outline:2px solid #18725c;outline-offset:3px}button.primary{background:#18725c;border-color:#18725c;color:white}button.primary:hover{background:#125c49}button[hidden]{display:none}.error{color:#b42318}
      @media(max-width:480px){:host{left:16px!important;top:76px!important}.box{padding:16px}}
    </style><section class="box" role="region" aria-label="账单导出"><h2>导出账单 CSV</h2><p class="status" role="status" aria-live="polite"></p><p class="detail"></p><progress hidden aria-label="读取进度"></progress><div class="actions"><button class="primary" hidden>下载 CSV</button><button class="close">取消</button></div></section>`;
    (document.body || document.documentElement).appendChild(host);
    const status = root.querySelector('.status');
    const detail = root.querySelector('.detail');
    const progress = root.querySelector('progress');
    return {
      host,
      close: root.querySelector('.close'),
      download: root.querySelector('.primary'),
      update(message, info = '', error = false) {
        status.textContent = message;
        detail.textContent = info;
        status.classList.toggle('error', error);
      },
      progress(value, total) {
        progress.hidden = false;
        progress.max = Math.max(1, total);
        progress.value = value;
      }
    };
  }

  // Request observation exists only between the menu click and the next log query.
  function observe(session, onQuery) {
    const originalFetch = page.fetch;
    const proto = page.XMLHttpRequest.prototype;
    const originalOpen = proto.open;
    const originalSend = proto.send;
    const originalHeader = proto.setRequestHeader;
    const requests = new WeakMap();
    let claimed = false;
    function claim(url, method, headers, load) {
      const parsed = logURL(url);
      if (session.controller.signal.aborted || claimed || !parsed || String(method).toUpperCase() !== 'GET') return;
      claimed = true;
      load().then(body => {
        if (session.controller.signal.aborted) return;
        session.restore();
        onQuery({ url: parsed, headers, body });
      }).catch(() => {
        if (!session.controller.signal.aborted) {
          session.restore();
          fail(session, '账单查询失败，请关闭后重新启动导出。');
        }
      });
    }
    function wrappedFetch(input, init) {
      const url = typeof input === 'string' || typeof input?.href === 'string' ? String(input) : input?.url;
      const method = init?.method || input?.method || 'GET';
      const headers = new Headers(init?.headers ?? input?.headers ?? {});
      const result = originalFetch.apply(this, arguments);
      claim(url, method, headers, async () => {
        const response = await result;
        if (!response.ok) throw new Error('query failed');
        return response.clone().json();
      });
      return result;
    }
    function wrappedOpen(method, url) {
      requests.set(this, { method, url: String(url), headers: new Headers() });
      return originalOpen.apply(this, arguments);
    }
    function wrappedHeader(name, value) {
      requests.get(this)?.headers.append(name, value);
      return originalHeader.apply(this, arguments);
    }
    function wrappedSend() {
      const request = requests.get(this);
      if (request && logURL(request.url) && request.method.toUpperCase() === 'GET' && !claimed) {
        claim(request.url, request.method, request.headers, () => new Promise((resolve, reject) => {
          this.addEventListener('load', () => {
            if (this.status < 200 || this.status >= 300) return reject(new Error('query failed'));
            const body = this.responseType === 'json' ? this.response : parseObject(this.responseText);
            body ? resolve(body) : reject(new Error('invalid json'));
          }, { once: true });
          for (const event of ['error', 'abort', 'timeout']) this.addEventListener(event, () => reject(new Error(event)), { once: true });
        }));
      }
      return originalSend.apply(this, arguments);
    }
    session.restore = () => {
      if (page.fetch === wrappedFetch) page.fetch = originalFetch;
      if (proto.open === wrappedOpen) proto.open = originalOpen;
      if (proto.send === wrappedSend) proto.send = originalSend;
      if (proto.setRequestHeader === wrappedHeader) proto.setRequestHeader = originalHeader;
    };
    try {
      page.fetch = wrappedFetch;
      proto.open = wrappedOpen;
      proto.send = wrappedSend;
      proto.setRequestHeader = wrappedHeader;
    } catch (error) { session.restore(); throw error; }
    const Request = page.XMLHttpRequest;
    session.request = (url, headers) => new Promise((resolve, reject) => {
      const signal = session.controller.signal;
      let request;
      let settled = false;
      const finish = (error, value) => {
        if (settled) return;
        settled = true;
        signal.removeEventListener('abort', abort);
        error ? reject(error) : resolve(value);
      };
      const abort = () => {
        finish(signal.reason || new Error('已取消导出。'));
        request?.abort();
      };
      try {
        signal.throwIfAborted();
        request = new Request();
        originalOpen.call(request, 'GET', url.href, true);
        request.timeout = 30000;
        request.withCredentials = true;
        for (const [name, value] of headers) originalHeader.call(request, name, value);
        request.addEventListener('load', () => {
          if (request.responseURL && new URL(request.responseURL).origin !== location.origin) {
            finish(new Error('账单请求被跳转到其他站点，请重新登录后再试。'));
            return;
          }
          finish(null, { status: request.status, text: request.responseText, retryAfter: request.getResponseHeader('Retry-After') });
        }, { once: true });
        request.addEventListener('error', () => finish(new Error('浏览器未能完成账单请求，请检查网络或站点访问限制。')), { once: true });
        request.addEventListener('timeout', () => finish(new Error('账单读取超过 30 秒，请稍后重试。')), { once: true });
        request.addEventListener('abort', () => finish(new Error('账单请求已取消。')), { once: true });
        signal.addEventListener('abort', abort, { once: true });
        originalSend.call(request);
      } catch (error) {
        finish(new Error(`浏览器无法发起账单请求：${error.name || 'Error'}：${error.message || '未知错误'}`));
      }
    });
  }

  function fail(session, message) {
    session.ui.update(message, '', true);
    session.ui.close.textContent = '关闭';
    session.running = false;
  }

  function readPage(body) {
    if (!body || body.success !== true) throw new Error('网站拒绝读取账单，请确认登录状态后重新查询。');
    const data = body.data;
    if (!data || !Array.isArray(data.items)) throw new Error('此站的账单返回格式暂未适配，未生成文件。');
    const total = Number(data.total);
    const size = Number(data.page_size);
    const current = Number(data.page);
    if (!Number.isSafeInteger(total) || total < 0 || !Number.isSafeInteger(size) || size < 1 || !Number.isSafeInteger(current) || current < 1) {
      throw new Error('此站缺少有效的分页信息，未生成文件。');
    }
    if (data.items.some(item => !item || typeof item !== 'object' || Array.isArray(item))) throw new Error('账单记录格式异常，未生成文件。');
    return { items: data.items, total, size, current };
  }

  function fingerprint(items) { return JSON.stringify(items); }

  async function pause(session, ms) {
    const signal = session.controller.signal;
    signal.throwIfAborted();
    await new Promise((resolve, reject) => {
      const aborted = () => { clearTimeout(timer); reject(signal.reason); };
      const timer = setTimeout(() => { signal.removeEventListener('abort', aborted); resolve(); }, ms);
      signal.addEventListener('abort', aborted, { once: true });
    });
  }

  async function getJSON(session, url, headers) {
    for (let attempt = 0; attempt < 3; attempt++) {
      session.controller.signal.throwIfAborted();
      let response;
      try {
        response = await session.request(url, headers);
      } catch (error) {
        session.controller.signal.throwIfAborted();
        if (attempt === 2 || error.message.startsWith('浏览器无法发起')) throw error;
        await pause(session, 1200 * (attempt + 1));
        continue;
      }
      if ((response.status === 429 || response.status >= 500) && attempt < 2) {
        const retry = Number(response.retryAfter);
        await pause(session, Number.isFinite(retry) && retry > 0 ? Math.min(retry * 1000, 30000) : 1500 * (attempt + 1));
        continue;
      }
      if ([401, 403].includes(response.status)) throw new Error('登录已失效或没有读取权限，请重新登录后再导出。');
      if (response.status < 200 || response.status >= 300) throw new Error(`读取失败（HTTP ${response.status}），未生成文件。`);
      try { return JSON.parse(response.text); }
      catch { throw new Error('网站返回了非 JSON 内容，请确认登录状态和站点接口。'); }
    }
  }

  function displayConfig() {
    let status = {};
    try { status = parseObject(localStorage.getItem('status')) || {}; } catch {}
    const read = key => { try { return localStorage.getItem(key); } catch { return null; } };
    const unit = Number(read('quota_per_unit') || status.quota_per_unit);
    const type = read('quota_display_type') || status.quota_display_type || 'USD';
    const result = { unit: Number.isFinite(unit) && unit > 0 ? unit : null, type, rate: 1, currency: 'USD' };
    if (type === 'CNY' || type === 'CUSTOM') {
      result.rate = Number(type === 'CNY' ? status.usd_exchange_rate : status.custom_currency_exchange_rate);
      result.currency = type === 'CNY' ? 'CNY' : String(status.custom_currency_symbol || 'CUSTOM');
      if (!Number.isFinite(result.rate) || result.rate <= 0) result.rate = null;
    } else if (type === 'TOKENS') { result.currency = '额度单位'; result.rate = null; }
    return result;
  }

  function makeCSV(records, config) {
    const columns = ['站点', '记录ID', '时间（本地）', '时间戳', '类型', '类型代码', '令牌名称', '模型', '分组', '输入Token', '输出Token', '缓存读取Token', '缓存创建Token', '耗时（秒）', '首字延迟（毫秒）', '流式', '原始额度', '每美元额度单位', '费用（USD）', '显示币种', '显示费用', 'IP', '请求ID', '详情', '附加数据JSON', '完整记录JSON'];
    const lines = [columns.map(cell).join(',')];
    for (const log of records) {
      const other = parseObject(log.other) || {};
      const quota = log.quota !== null && log.quota !== undefined && log.quota !== '' ? Number(log.quota) : NaN;
      const usd = Number.isFinite(quota) && config.unit ? quota / config.unit : null;
      const displayed = config.type === 'TOKENS' ? quota : usd !== null && config.rate !== null ? usd * config.rate : null;
      const values = [location.host, log.id, localTime(log.created_at), log.created_at, TYPES[log.type] || `类型${log.type ?? ''}`, log.type,
        log.token_name, log.model_name, log.group, log.prompt_tokens, log.completion_tokens, other.cache_tokens, other.cache_creation_tokens,
        log.use_time, other.frt, typeof log.is_stream === 'boolean' ? (log.is_stream ? '是' : '否') : log.is_stream,
        Number.isFinite(quota) ? quota : '', config.unit, usd === null ? '' : usd.toFixed(10), config.currency,
        displayed === null || !Number.isFinite(displayed) ? '' : displayed.toFixed(10), log.ip, log.request_id, log.content,
        typeof log.other === 'string' ? log.other : JSON.stringify(log.other ?? {}), JSON.stringify(log)];
      lines.push(values.map(cell).join(','));
    }
    return '\uFEFF' + lines.join('\r\n') + '\r\n';
  }

  function download(session) {
    const link = document.createElement('a');
    link.href = session.blobURL;
    link.download = session.filename;
    link.style.display = 'none';
    document.documentElement.appendChild(link);
    link.click();
    link.remove();
  }

  async function exportLogs(session, captured) {
    session.running = true;
    const signal = session.controller.signal;
    try {
      readPage(captured.body);
      const url = new URL(captured.url);
      const end = Number(url.searchParams.get('end_timestamp'));
      const now = Math.floor(Date.now() / 1000);
      url.searchParams.set('end_timestamp', String(Number.isFinite(end) && end > 0 ? Math.min(end, now) : now));
      url.searchParams.set('p', '1');
      url.searchParams.set('page_size', String(PAGE_SIZE));
      const headers = new Headers(captured.headers);
      headers.set('Accept', 'application/json');
      for (const key of [...headers.keys()]) {
        if (/^(cookie|host|origin|referer|content-length|connection|sec-)/i.test(key)) headers.delete(key);
      }
      session.ui.update('正在读取账单…', '导出本次查询条件下的全部页。');
      const fetchPage = async number => {
        signal.throwIfAborted();
        const target = new URL(url);
        target.searchParams.set('p', String(number));
        const data = readPage(await getJSON(session, target, headers));
        if (data.current !== number) throw new Error('网站返回的页码与请求不一致，未生成文件。');
        return data;
      };
      const first = await fetchPage(1);
      if (first.size > PAGE_SIZE || first.items.length > first.size) throw new Error('网站返回的分页大小异常，未生成文件。');
      if (first.total === 0) {
        if (first.items.length) throw new Error('网站返回的记录总数异常，未生成文件。');
        session.ui.update('当前查询没有记录。');
        session.ui.close.textContent = '关闭';
        return;
      }
      const pages = Math.ceil(first.total / first.size);
      const records = [];
      let last = first;
      function accept(data, number) {
        const expected = Math.min(first.size, first.total - (number - 1) * first.size);
        if (data.total !== first.total || data.size !== first.size || data.items.length !== expected) {
          throw new Error('导出期间记录数量发生变化或分页不完整，请重新导出。');
        }
        records.push(...data.items);
        session.ui.update(`正在读取 ${number} / ${pages} 页`, `已读取 ${records.length} / ${first.total} 条`);
        session.ui.progress(records.length, first.total);
      }
      accept(first, 1);
      for (let number = 2; number <= pages; number++) {
        await pause(session, 350);
        last = await fetchPage(number);
        accept(last, number);
      }
      session.ui.update('正在核对记录…', `共 ${records.length} 条`);
      await pause(session, 350);
      const checkedFirst = await fetchPage(1);
      if (checkedFirst.total !== first.total || fingerprint(checkedFirst.items) !== fingerprint(first.items)) {
        throw new Error('导出期间账单内容发生变化，请重新导出。');
      }
      if (pages > 1) {
        await pause(session, 350);
        const checkedLast = await fetchPage(pages);
        if (checkedLast.total !== first.total || fingerprint(checkedLast.items) !== fingerprint(last.items)) {
          throw new Error('导出期间账单内容发生变化，请重新导出。');
        }
      }
      if (records.length !== first.total) throw new Error('记录数量核对失败，未生成文件。');
      signal.throwIfAborted();
      const config = displayConfig();
      session.blobURL = URL.createObjectURL(new Blob([makeCSV(records, config)], { type: 'text/csv;charset=utf-8' }));
      session.filename = `账单_${location.hostname}_${localTime(now).replace(/[: ]/g, '-')}.csv`;
      session.ui.download.hidden = false;
      session.ui.download.onclick = () => download(session);
      download(session);
      const money = !config.unit ? '未读取到额度换算配置，费用列留空，已保留原始额度。' : config.rate === null && config.type !== 'TOKENS' ? '未读取到显示币种汇率，显示费用列留空，已保留 USD 费用。' : '';
      session.ui.update(`已生成 ${records.length} 条账单`, money || '文件已交给浏览器下载。');
      session.ui.close.textContent = '关闭';
    } catch (error) {
      if (!signal.aborted) fail(session, error.message || '导出失败，请重新查询后再试。');
    } finally {
      session.running = false;
      session.restore();
    }
  }

  function start() {
    if (active) { active.ui.host.scrollIntoView({ block: 'nearest' }); return; }
    const session = { ui: panel(), controller: new AbortController(), restore() {}, running: false };
    active = session;
    session.ui.close.onclick = () => {
      session.controller.abort();
      session.restore();
      if (session.blobURL) URL.revokeObjectURL(session.blobURL);
      session.ui.host.remove();
      if (active === session) active = null;
    };
    session.ui.update('请点击账单页的“查询”。', '随后自动导出当前条件下的全部记录。');
    try {
      observe(session, captured => { void exportLogs(session, captured); });
      // Only invoke the existing query control on a recognizable log route.
      if (/\/(?:console\/)?logs?\/?$/.test(location.pathname)) {
        const candidates = [...document.querySelectorAll('button')].filter(button =>
          !button.disabled && button.getClientRects().length && /^(查询|搜索|Search|Query)$/i.test(button.textContent.trim()));
        if (candidates.length === 1) candidates[0].click();
      }
    } catch {
      session.restore();
      fail(session, '无法读取此页面的账单请求，请确认已打开 New API 计费详情页。');
    }
  }

  GM_registerMenuCommand('导出账单 CSV', start);
})();
