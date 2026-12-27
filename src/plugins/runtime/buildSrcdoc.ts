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

function readThemeVars(): string {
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

export function buildPluginSrcdoc(
  plugin: InstalledPlugin,
  theme: ThemeMode,
  mode: 'card' | 'page' = 'page'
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
</style>
<script>window.__CCA_META__=${metaJson};</script>
<script>${CCA_SDK_SOURCE}</script>
${headExtra}
</head>
<body>
${bodyHtml}
</body>
</html>`;
}
