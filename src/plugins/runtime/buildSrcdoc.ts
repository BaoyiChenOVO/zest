import { CCA_SDK_SOURCE } from './sdk';
import type { InstalledPlugin, ThemeMode } from '../../types/cca';

const CSS_VARS = [
  '--bg',
  '--surface',
  '--surface-elevated',
  '--border',
  '--border-strong',
  '--text',
  '--text-muted',
  '--text-faint',
  '--accent',
  '--accent-ink',
  '--accent-soft',
  '--ok',
  '--ok-soft',
  '--amber',
  '--amber-soft',
  '--danger',
  '--danger-soft',
  '--shadow-card',
  '--shadow-float',
  '--safe-bottom',
  '--ink-primary',
] as const;

const CSP =
  "default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data:; font-src data:; connect-src 'none'; form-action 'none'; base-uri 'none'";

export const ZEST_UI_KIT_CSS = `
  /* Built-in Zest UI Kit — matches host aesthetic & light/dark tokens */
  .z-page { max-width: 560px; margin: 0 auto; padding: 16px 16px calc(28px + var(--safe-bottom, 0px)); }
  .z-stack { display: flex; flex-direction: column; gap: 12px; }
  .z-row { display: flex; align-items: center; gap: 10px; min-width: 0; }
  .z-between { display: flex; align-items: center; justify-content: space-between; gap: 10px; min-width: 0; }
  .z-grid-2 { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 10px; }
  .z-header { margin-bottom: 12px; }
  .z-title { font-size: 20px; font-weight: 700; letter-spacing: -0.015em; margin: 0; color: var(--text); }
  .z-sub { font-size: 13px; color: var(--text-muted); margin: 2px 0 0; }
  .z-section-title { font-size: 13px; font-weight: 600; color: var(--text-muted); margin: 6px 0 4px; letter-spacing: 0.01em; }
  .z-muted { color: var(--text-muted); }
  .z-faint { color: var(--text-faint); }
  .z-num { font-variant-numeric: tabular-nums; }
  .z-card { background: var(--surface); border: 1px solid var(--border); border-radius: 18px; padding: 16px; box-shadow: var(--shadow-card); }
  .z-card-muted { background: var(--surface-elevated); border: 1px solid var(--border); border-radius: 16px; padding: 14px; }
  .z-hero { background: var(--accent-soft); border: 1px solid var(--border); border-radius: 18px; padding: 16px; }
  .z-divider { height: 1px; background: var(--border); margin: 10px 0; border: 0; }
  .z-empty { text-align: center; padding: 36px 20px; color: var(--text-muted); font-size: 14px; border-radius: 18px; background: var(--surface); border: 1px dashed var(--border-strong); }
  .z-btn { display: inline-flex; align-items: center; justify-content: center; gap: 6px; min-height: 42px; padding: 0 16px; border-radius: 14px; border: 1px solid var(--border-strong); background: var(--surface); color: var(--text); font-size: 15px; font-weight: 600; cursor: pointer; transition: transform 0.14s ease, opacity 0.14s ease; }
  .z-btn:active { transform: scale(0.97); }
  .z-btn:disabled { opacity: 0.45; cursor: default; }
  .z-btn-primary { background: var(--accent); color: var(--accent-ink); border-color: transparent; }
  .z-btn-soft { background: var(--accent-soft); color: var(--accent); border-color: transparent; }
  .z-btn-ghost { background: transparent; color: var(--text-muted); border-color: var(--border-strong); }
  .z-btn-danger { background: var(--danger-soft); color: var(--danger); border-color: transparent; }
  .z-btn-sm { min-height: 34px; padding: 0 12px; font-size: 13px; border-radius: 10px; }
  .z-btn-icon { width: 38px; height: 38px; min-height: 38px; padding: 0; border-radius: 12px; }
  .z-chip { display: inline-flex; align-items: center; gap: 4px; padding: 4px 10px; border-radius: 999px; background: var(--surface-elevated); color: var(--text-muted); font-size: 12px; font-weight: 600; white-space: nowrap; }
  .z-chip-accent { background: var(--accent-soft); color: var(--accent); }
  .z-chip-ok { background: var(--ok-soft); color: var(--ok); }
  .z-chip-amber { background: var(--amber-soft); color: var(--amber); }
  .z-chip-danger { background: var(--danger-soft); color: var(--danger); }
  .z-tabs { display: flex; gap: 4px; padding: 4px; border-radius: 14px; background: var(--surface-elevated); border: 1px solid var(--border); }
  .z-tab { flex: 1; min-height: 36px; border: 0; border-radius: 10px; background: transparent; color: var(--text-muted); font-size: 13px; font-weight: 600; cursor: pointer; transition: background 0.16s ease, color 0.16s ease; }
  .z-tab.active { background: var(--surface); color: var(--text); box-shadow: var(--shadow-card); }
  .z-input, .z-textarea, .z-select { width: 100%; min-height: 44px; padding: 10px 14px; border-radius: 14px; border: 1px solid var(--border-strong); background: var(--surface-elevated); color: var(--text); font-size: 16px; outline: none; transition: border-color 0.15s ease, box-shadow 0.15s ease; }
  .z-textarea { min-height: 88px; resize: vertical; }
  .z-input:focus, .z-textarea:focus, .z-select:focus { border-color: var(--accent); box-shadow: 0 0 0 3px var(--accent-soft); }
  .z-check { width: 34px; height: 34px; min-width: 34px; min-height: 34px; padding: 0; border-radius: 999px; border: 1.5px solid var(--border-strong); background: transparent; color: transparent; display: inline-flex; align-items: center; justify-content: center; cursor: pointer; transition: background 0.15s ease, border-color 0.15s ease; }
  .z-check.done { background: var(--ok); border-color: var(--ok); color: #fff; }
  .z-dot-live { display: inline-block; width: 8px; height: 8px; border-radius: 999px; background: var(--accent); box-shadow: 0 0 0 4px var(--accent-soft); flex-shrink: 0; }
  .z-bar { position: sticky; bottom: 0; padding: 10px 16px calc(12px + var(--safe-bottom, 0px)); background: var(--bg); border-top: 1px solid var(--border); display: flex; align-items: center; gap: 10px; }
  .z-fab { position: fixed; right: 16px; bottom: calc(18px + var(--safe-bottom, 0px)); width: 52px; height: 52px; border-radius: 18px; border: 0; background: var(--accent); color: var(--accent-ink); box-shadow: var(--shadow-float); font-size: 24px; display: inline-flex; align-items: center; justify-content: center; cursor: pointer; }
  .z-fab:active { transform: scale(0.94); }
`;

function readThemeVars(): string {
  if (typeof getComputedStyle === 'undefined' || typeof document === 'undefined') {
    return '';
  }
  const cs = getComputedStyle(document.documentElement);
  return CSS_VARS.map((v) => `${v}:${cs.getPropertyValue(v).trim() || ''};`).join('');
}

function extractFragment(rawHtml: string): { headExtra: string; bodyHtml: string } {
  const lower = rawHtml.toLowerCase();
  if (!lower.includes('<html') && !lower.includes('<body')) {
    return { headExtra: '', bodyHtml: rawHtml };
  }
  try {
    const parser = new DOMParser();
    const doc = parser.parseFromString(rawHtml, 'text/html');
    const headNodes = Array.from(doc.head.querySelectorAll('style, script'));
    const headExtra = headNodes.map((n) => n.outerHTML).join('\n');
    return { headExtra, bodyHtml: doc.body.innerHTML };
  } catch {
    return { headExtra: '', bodyHtml: rawHtml };
  }
}

export function buildVerifyProbeScript(clickButtons = true): string {
  return `
<script>
(function () {
  var SHOULD_CLICK = ${clickButtons ? 'true' : 'false'};
  function parseRgb(str) {
    if (!str) return null;
    var m = String(str).match(/rgba?\\(\\s*(\\d+)\\s*,\\s*(\\d+)\\s*,\\s*(\\d+)(?:\\s*,\\s*([\\d.]+))?\\s*\\)/i);
    if (!m) return null;
    return [Number(m[1]), Number(m[2]), Number(m[3]), m[4] === undefined ? 1 : Number(m[4])];
  }
  function relLum(rgb) {
    var vals = [rgb[0] / 255, rgb[1] / 255, rgb[2] / 255];
    for (var i = 0; i < 3; i++) {
      vals[i] = vals[i] <= 0.03928 ? vals[i] / 12.92 : Math.pow((vals[i] + 0.055) / 1.055, 2.4);
    }
    return 0.2126 * vals[0] + 0.7152 * vals[1] + 0.0722 * vals[2];
  }
  function contrastRatio(c1, c2) {
    var l1 = relLum(c1);
    var l2 = relLum(c2);
    return (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05);
  }
  function effectiveBg(el) {
    var cur = el;
    while (cur && cur !== document.documentElement) {
      var bg = parseRgb(getComputedStyle(cur).backgroundColor);
      if (bg && bg[3] >= 0.85) return bg;
      cur = cur.parentElement;
    }
    var rootBg = parseRgb(getComputedStyle(document.body).backgroundColor);
    if (rootBg && rootBg[3] >= 0.5) return rootBg;
    return document.documentElement.getAttribute('data-theme') === 'dark' ? [11, 13, 18, 1] : [243, 245, 246, 1];
  }
  function shortLabel(el) {
    return String((el && (el.innerText || el.getAttribute('aria-label') || el.getAttribute('title'))) || '').replace(/\\s+/g, ' ').trim().slice(0, 18);
  }
  function runProbe() {
    try {
      var body = document.body;
      var rawText = body ? String(body.innerText || '').replace(/\\s+/g, ' ').trim() : '';
      var textLen = rawText.length;
      var visibleTextPreview = rawText.slice(0, 380);
      var interactive = document.querySelectorAll('button, input, select, textarea, svg, canvas, [role="button"]');
      var hasContent = textLen > 0 || interactive.length > 0;
      var vw = window.innerWidth || 390;
      var scrollW = document.documentElement ? document.documentElement.scrollWidth || 0 : 0;
      var overflowPx = Math.max(0, Math.round(scrollW - vw));

      var clippedLabels = [];
      var tinyButtons = [];
      var checkNodes = document.querySelectorAll('button, [role="button"], input, textarea, select, .z-card, article, section');
      for (var ci = 0; ci < checkNodes.length && clippedLabels.length < 4; ci++) {
        var cn = checkNodes[ci];
        var cr = cn.getBoundingClientRect ? cn.getBoundingClientRect() : null;
        if (!cr || cr.width <= 0 || cr.height <= 0) continue;
        if (cr.right > vw + 6) {
          var cl = shortLabel(cn) || cn.tagName.toLowerCase();
          if (clippedLabels.indexOf(cl) === -1) clippedLabels.push(cl);
        }
      }

      var btns = document.querySelectorAll('button, [role="button"]');
      for (var bi = 0; bi < btns.length && tinyButtons.length < 4; bi++) {
        var tb = btns[bi];
        var tr = tb.getBoundingClientRect ? tb.getBoundingClientRect() : null;
        if (!tr || tr.width <= 0 || tr.height <= 0) continue;
        if (tr.width < 32 || tr.height < 32) {
          var tl = shortLabel(tb) || '未命名按钮';
          if (tinyButtons.indexOf(tl) === -1) tinyButtons.push(tl);
        }
      }

      var hitEls = [];
      var hitNodes = document.querySelectorAll('button, input, textarea, select');
      for (var hi = 0; hi < hitNodes.length && hitEls.length < 36; hi++) {
        var hn = hitNodes[hi];
        var hr = hn.getBoundingClientRect ? hn.getBoundingClientRect() : null;
        if (!hr || hr.width < 4 || hr.height < 4) continue;
        var hcs = getComputedStyle(hn);
        if (hcs.visibility === 'hidden' || hcs.display === 'none' || Number(hcs.opacity) < 0.05) continue;
        hitEls.push({ el: hn, r: hr });
      }
      var overlappingCount = 0;
      for (var i = 0; i < hitEls.length; i++) {
        for (var j = i + 1; j < hitEls.length; j++) {
          var a = hitEls[i];
          var b = hitEls[j];
          if (a.el.contains(b.el) || b.el.contains(a.el)) continue;
          var ix = Math.max(0, Math.min(a.r.right, b.r.right) - Math.max(a.r.left, b.r.left));
          var iy = Math.max(0, Math.min(a.r.bottom, b.r.bottom) - Math.max(a.r.top, b.r.top));
          if (ix <= 0 || iy <= 0) continue;
          var inter = ix * iy;
          var minArea = Math.min(a.r.width * a.r.height, b.r.width * b.r.height);
          if (minArea > 0 && inter / minArea > 0.35) overlappingCount++;
        }
      }

      var lowContrastSamples = [];
      var textNodes = document.querySelectorAll('h1, h2, h3, h4, p, span, div, button, label, li, a');
      var checkedText = 0;
      for (var ti = 0; ti < textNodes.length && checkedText < 60 && lowContrastSamples.length < 3; ti++) {
        var tn = textNodes[ti];
        if (!tn.childNodes || tn.childNodes.length === 0) continue;
        var hasDirectText = false;
        for (var k = 0; k < tn.childNodes.length; k++) {
          if (tn.childNodes[k].nodeType === 3 && String(tn.childNodes[k].nodeValue || '').trim().length >= 2) {
            hasDirectText = true;
            break;
          }
        }
        if (!hasDirectText) continue;
        var tr2 = tn.getBoundingClientRect ? tn.getBoundingClientRect() : null;
        if (!tr2 || tr2.width <= 0 || tr2.height <= 0) continue;
        var cs = getComputedStyle(tn);
        if (cs.visibility === 'hidden' || cs.display === 'none' || Number(cs.opacity) < 0.2) continue;
        checkedText++;
        var fg = parseRgb(cs.color);
        var bg = effectiveBg(tn);
        if (!fg || !bg || fg[3] < 0.5) continue;
        var ratio = contrastRatio(fg, bg);
        if (ratio < 2.3) {
          var sample = shortLabel(tn);
          if (sample && lowContrastSamples.indexOf(sample) === -1) lowContrastSamples.push(sample);
        }
      }

      var clicked = 0;
      if (SHOULD_CLICK) {
        var skipRe = /删除|清空|重置|移除|取消|退出|销毁|delete|clear|reset|remove|cancel/i;
        for (var si = 0; si < btns.length && clicked < 3; si++) {
          var sb = btns[si];
          if (!sb || sb.disabled) continue;
          var label = shortLabel(sb);
          if (label && skipRe.test(label)) continue;
          var rect = sb.getBoundingClientRect ? sb.getBoundingClientRect() : null;
          if (rect && (rect.width === 0 || rect.height === 0)) continue;
          try { sb.click(); clicked++; } catch (e) {
            parent.postMessage({ __cca: 1, type: 'runtime_error', message: '点击「' + (label || '按钮') + '」报错: ' + (e && e.message ? e.message : String(e)), line: 0, col: 0 }, '*');
          }
        }
      }

      setTimeout(function () {
        parent.postMessage({
          __cca: 1,
          type: 'verify_report',
          hasContent: hasContent,
          textLen: textLen,
          visibleTextPreview: visibleTextPreview,
          interactiveCount: interactive.length,
          clickedCount: clicked,
          overflowPx: overflowPx,
          clippedLabels: clippedLabels,
          tinyButtons: tinyButtons,
          overlappingCount: overlappingCount,
          lowContrastSamples: lowContrastSamples
        }, '*');
      }, 120);
    } catch (e) {
      parent.postMessage({ __cca: 1, type: 'runtime_error', message: String(e && e.message ? e.message : e), line: 0, col: 0 }, '*');
    }
  }
  window.addEventListener('load', function () { setTimeout(runProbe, 240); });
})();
</script>`;
}

export function buildPluginSrcdoc(
  plugin: InstalledPlugin,
  theme: ThemeMode,
  mode: 'card' | 'page' = 'page',
  opts?: { verifyProbe?: boolean; clickButtons?: boolean }
): string {
  const vars = readThemeVars();
  const inkFallback = theme === 'dark' ? '#f3f5f8' : '#172536';
  const metaJson = JSON.stringify({
    theme,
    mode,
    plugin: {
      id: plugin.id,
      name: plugin.name,
      version: plugin.version,
      subscriptions: plugin.subscriptions || [],
      capabilities: plugin.capabilities || [],
    },
  }).replace(/</g, '\\u003c');

  const { headExtra, bodyHtml } = extractFragment(plugin.html);
  const bgVar = mode === 'page' ? 'var(--bg)' : 'var(--surface)';

  return `<!doctype html>
<html lang="zh-CN" data-theme="${theme}">
<head>
<meta charset="UTF-8" />
<meta http-equiv="Content-Security-Policy" content="${CSP}" />
<meta name="viewport" content="width=device-width, initial-scale=1.0, viewport-fit=cover" />
<style>
  :root { color-scheme: ${theme}; --ink-primary: ${inkFallback}; ${vars} }
  *, *::before, *::after { box-sizing: border-box; -webkit-tap-highlight-color: transparent; }
  html, body {
    margin: 0;
    padding: 0;
    width: 100%;
    ${mode === 'page' ? 'min-height: 100%;' : ''}
    background: ${bgVar};
    color: var(--text);
    color-scheme: ${theme};
    font-family: "Inter", -apple-system, BlinkMacSystemFont, "PingFang SC", "Microsoft YaHei", "Noto Sans SC", sans-serif;
    font-size: 15px;
    line-height: 1.5;
    overflow-x: hidden;
    -webkit-text-size-adjust: 100%;
  }
  button, input, textarea, select { font-family: inherit; color: inherit; }
  ${ZEST_UI_KIT_CSS}
</style>
<script>window.__CCA_META__=${metaJson};</script>
<script>${CCA_SDK_SOURCE}</script>
${headExtra}
</head>
<body>
${bodyHtml}
${opts?.verifyProbe ? buildVerifyProbeScript(opts.clickButtons !== false) : ''}
</body>
</html>`;
}
