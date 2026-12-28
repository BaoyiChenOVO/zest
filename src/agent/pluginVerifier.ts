import { buildPluginSrcdoc } from '../plugins/runtime/buildSrcdoc';
import type { CCAPermission, InstalledPlugin, ThemeMode } from '../types/cca';

export interface PluginRenderSummary {
  visibleTextPreview: string;
  textLen: number;
  interactiveCount: number;
  storageKeysRead: Array<{ key: string; found: boolean }>;
  blockedSideEffects: string[];
  overflowPx: number;
  clippedLabels: string[];
  tinyButtons: string[];
  overlappingCount: number;
  lowContrastSamples: string[];
}

export interface VerifyProbeReport {
  hasContent?: boolean;
  textLen?: number;
  visibleTextPreview?: string;
  interactiveCount?: number;
  clickedCount?: number;
  overflowPx?: number;
  clippedLabels?: string[];
  tinyButtons?: string[];
  overlappingCount?: number;
  lowContrastSamples?: string[];
}

export interface PluginVerifyResult {
  ok: boolean;
  errors: string[];
  warnings: string[];
  stage: 'static' | 'sandbox';
  renderSummary?: PluginRenderSummary;
}

function stripCommentsForScan(src: string): string {
  // Remove HTML comments so commented-out examples don't trigger false positives
  return src.replace(/<!--[\s\S]*?-->/g, '');
}

function extractInlineScripts(html: string): Array<{ index: number; code: string }> {
  const scripts: Array<{ index: number; code: string }> = [];
  const re = /<script\b([^>]*)>([\s\S]*?)<\/script>/gi;
  let match: RegExpExecArray | null;
  let idx = 0;
  while ((match = re.exec(html)) !== null) {
    idx += 1;
    const attrs = match[1] || '';
    if (/\bsrc\s*=/i.test(attrs)) continue;
    if (/\btype\s*=\s*["'](?:application\/json|application\/ld\+json|importmap)["']/i.test(attrs)) {
      continue;
    }
    const code = (match[2] || '').trim();
    if (code) scripts.push({ index: idx, code });
  }
  return scripts;
}

export function verifyPluginStatic(html: string): PluginVerifyResult {
  const raw = String(html || '').trim();
  const errors: string[] = [];
  const warnings: string[] = [];

  if (!raw) {
    return {
      ok: false,
      errors: ['html 内容为空，请传入完整的单文件 HTML/CSS/JS。'],
      warnings,
      stage: 'static',
    };
  }

  if (!/<[a-z][\s\S]*>/i.test(raw)) {
    return {
      ok: false,
      errors: ['html 中未检测到有效 HTML 标签，请提供包含结构、样式与脚本的完整页面。'],
      warnings,
      stage: 'static',
    };
  }

  const scannable = stripCommentsForScan(raw);

  if (/\bwindow\.cca\.ui\b|\bcca\.ui\b/.test(scannable)) {
    errors.push('SDK 中不存在 window.cca.ui，请改用 window.cca.toast("提示文案")。');
  }
  if (/\b(?:window\.)?(?:localStorage|sessionStorage)\b/.test(scannable)) {
    errors.push('srcDoc 沙箱禁止访问 localStorage/sessionStorage（会直接抛 SecurityError 崩溃），请改用异步 await window.cca.storage.get(key) / await window.cca.storage.set(key, val)。');
  }
  if (/(?<![.\w])(?:alert|confirm|prompt)\s*\(/.test(scannable)) {
    errors.push('iframe 沙箱禁用浏览器原生 alert/confirm/prompt（点击无反应），请改用 window.cca.toast(...) 或页面内自定义确认条。');
  }
  if (/<script\b[^>]*\bsrc\s*=\s*["']https?:/i.test(scannable) || /<link\b[^>]*\bhref\s*=\s*["']https?:/i.test(scannable)) {
    errors.push('严格 CSP 禁止加载任何外网 JS/CSS CDN 资源，请将样式与脚本全部内联。');
  }
  if (/(?<![.\w])fetch\s*\(\s*["']https?:/i.test(scannable) || /\bnew\s+XMLHttpRequest\b/.test(scannable)) {
    errors.push('严格 CSP 禁止外网 fetch/XMLHttpRequest 请求，请使用纯本地逻辑或 window.cca SDK。');
  }

  // Validate inline JavaScript syntax
  const scripts = extractInlineScripts(raw);
  for (const s of scripts) {
    try {
      // eslint-disable-next-line no-new-func
      new Function(s.code);
    } catch (syncErr) {
      const msg = syncErr instanceof Error ? syncErr.message : String(syncErr);
      // Retry wrapped in async function in case plugin uses top-level await
      if (/await/i.test(msg)) {
        try {
          // eslint-disable-next-line no-new-func
          new Function(`return (async () => {\n${s.code}\n})`);
          warnings.push(`第 ${s.index} 段 <script> 使用了顶层 await，建议包在 async function init() {} 中调用。`);
          continue;
        } catch (asyncErr) {
          const am = asyncErr instanceof Error ? asyncErr.message : String(asyncErr);
          errors.push(`第 ${s.index} 段 <script> 存在 JS 语法错误：${am}`);
          continue;
        }
      }
      errors.push(`第 ${s.index} 段 <script> 存在 JS 语法错误：${msg}`);
    }
  }

  return {
    ok: errors.length === 0,
    errors,
    warnings,
    stage: 'static',
  };
}

const DRY_RUN_BLOCKED_METHODS = new Set([
  'storage.set',
  'storage.remove',
  'notify',
  'alarm.set',
  'timer.set',
  'ask',
  'ledger.add',
  'reminders.add',
  'reminders.update',
  'reminders.complete',
  'reminders.delete',
  'plans.add',
  'plans.update',
  'plans.complete',
  'plans.delete',
  'agenda.publish',
  'agenda.clear',
  'pickups.add',
  'pickups.collect',
  'tasks.create',
  'chat.send',
  'openLink',
  'plugins.writeData',
  'plugins.emit',
  'clipboard.write',
]);

export function createDryRunHostResponder(initialStorage: Record<string, unknown> = {}) {
  const snapshot = initialStorage && typeof initialStorage === 'object' ? { ...initialStorage } : {};
  const readsMap = new Map<string, boolean>();
  const blocked = new Set<string>();

  return {
    handle(method: string, params: Record<string, unknown> = {}): unknown {
      if (method === 'storage.get') {
        const key = String(params.key || '');
        if (!key) return null;
        const found = key in snapshot;
        readsMap.set(key, found);
        return found ? snapshot[key] : null;
      }
      if (method === 'storage.getAll') {
        const hasKeys = Object.keys(snapshot).length > 0;
        readsMap.set('*', hasKeys);
        return { ...snapshot };
      }
      if (DRY_RUN_BLOCKED_METHODS.has(method)) {
        blocked.add(method);
        return method === 'ask' ? '' : { ok: true, dryRun: true };
      }
      switch (method) {
        case 'toast':
        case 'resize':
        case 'navigate':
          return { ok: true };
        case 'reminders.list':
        case 'plans.list':
        case 'agenda.list':
        case 'pickups.list':
        case 'calendar.list':
        case 'inbox.list':
        case 'tasks.list':
        case 'plugins.list':
        case 'capabilities.list':
          return [];
        case 'ledger.query':
          return { ok: true, summary: '' };
        case 'clipboard.read':
          return '';
        default:
          return { ok: true };
      }
    },
    getStorageReads(): Array<{ key: string; found: boolean }> {
      return Array.from(readsMap.entries()).map(([key, found]) => ({ key, found }));
    },
    getBlockedCalls(): string[] {
      return Array.from(blocked);
    },
  };
}

export function computeLayoutAuditFindings(report: VerifyProbeReport): {
  errors: string[];
  warnings: string[];
} {
  const errors: string[] = [];
  const warnings: string[] = [];
  const overflowPx = Math.max(0, Math.round(Number(report.overflowPx || 0)));
  const clippedLabels = Array.isArray(report.clippedLabels) ? report.clippedLabels : [];
  const tinyButtons = Array.isArray(report.tinyButtons) ? report.tinyButtons : [];
  const overlappingCount = Math.max(0, Math.round(Number(report.overlappingCount || 0)));
  const lowContrastSamples = Array.isArray(report.lowContrastSamples) ? report.lowContrastSamples : [];

  if (report.hasContent === false) {
    errors.push('沙箱渲染检查失败：页面加载后为空白（未检测到可见文字或交互控件）。');
  }
  if (overflowPx > 24) {
    errors.push(`移动端 390px 布局检查未通过：页面横向溢出 ${overflowPx}px，请检查固定宽度或超长元素并改用弹性/换行布局。`);
  } else if (overflowPx >= 4) {
    warnings.push(`存在轻微横向溢出（${overflowPx}px），建议检查容器宽度与 padding。`);
  }
  if (clippedLabels.length > 0) {
    warnings.push(`以下元素右侧超出 390px 屏幕被裁切：${clippedLabels.join('、')}。`);
  }
  if (tinyButtons.length > 0) {
    warnings.push(`以下按钮触控热区偏小（<32px）：${tinyButtons.join('、')}，建议使用 .z-btn 或 .z-btn-sm。`);
  }
  if (overlappingCount > 0) {
    warnings.push(`检测到 ${overlappingCount} 处可交互元素重叠，请检查定位与间距。`);
  }
  if (lowContrastSamples.length > 0) {
    warnings.push(`检测到文字对比度过低（疑似硬编码颜色导致深浅色不可读）：${lowContrastSamples.join(' / ')}，请改用 var(--text) / var(--text-muted)。`);
  }
  return { errors, warnings };
}

export function formatRenderSummaryForLlm(res: PluginVerifyResult): string {
  const s = res.renderSummary;
  const parts: string[] = [];
  if (s) {
    if (s.storageKeysRead.length > 0) {
      const readDesc = s.storageKeysRead
        .map((r) => `${r.key}(${r.found ? '命中' : '未命中'})`)
        .join('、');
      parts.push(`沙箱实际读取 storage：${readDesc}`);
    }
    if (s.visibleTextPreview) {
      parts.push(`真实渲染文本预览：「${s.visibleTextPreview.slice(0, 260)}」`);
    } else {
      parts.push('真实渲染文本预览：（空文本）');
    }
  }
  if (res.warnings.length > 0) {
    parts.push(`布局/体验提示：${res.warnings.join('；')}`);
  }
  return parts.length > 0 ? `\n【真数据沙箱预览】\n- ${parts.join('\n- ')}` : '';
}

export async function verifyPluginInHeadlessSandbox(plugin: {
  id: string;
  name: string;
  html: string;
  permissions?: CCAPermission[];
  placement?: 'card' | 'page';
  initialStorage?: Record<string, unknown>;
  theme?: ThemeMode;
  clickButtons?: boolean;
}): Promise<PluginVerifyResult> {
  const staticRes = verifyPluginStatic(plugin.html);
  if (!staticRes.ok) return staticRes;

  if (typeof document === 'undefined' || typeof window === 'undefined') {
    return staticRes;
  }

  const fakeInstalled: InstalledPlugin = {
    id: plugin.id || 'verify-tmp',
    name: plugin.name || 'verify',
    description: '',
    version: '0.0.1',
    placement: plugin.placement || 'page',
    permissions: plugin.permissions || ['notify'],
    approvedPermissions: plugin.permissions || ['notify'],
    icon: '🍊',
    author: 'Zest',
    status: 'active',
    installedAt: Date.now(),
    updatedAt: Date.now(),
    html: plugin.html,
  };

  let srcDoc = '';
  try {
    srcDoc = buildPluginSrcdoc(fakeInstalled, plugin.theme || 'light', fakeInstalled.placement, {
      verifyProbe: true,
      clickButtons: plugin.clickButtons !== false,
    });
  } catch (err) {
    return {
      ok: false,
      errors: [`生成沙箱 HTML 失败：${err instanceof Error ? err.message : String(err)}`],
      warnings: staticRes.warnings,
      stage: 'sandbox',
    };
  }

  const dryRunHost = createDryRunHostResponder(plugin.initialStorage || {});

  return new Promise<PluginVerifyResult>((resolve) => {
    const runtimeErrors: string[] = [];
    const warnings = [...staticRes.warnings];
    let probeSeen = false;
    let lastReport: VerifyProbeReport | null = null;
    const iframe = document.createElement('iframe');
    iframe.setAttribute('sandbox', 'allow-scripts');
    iframe.setAttribute('aria-hidden', 'true');
    iframe.style.cssText =
      'position:fixed;left:-9999px;top:0;width:390px;height:844px;opacity:0;pointer-events:none;border:0;';

    let settled = false;
    const hardTimeout = window.setTimeout(() => finish(), 1900);

    const onMessage = (ev: MessageEvent) => {
      const win = iframe.contentWindow;
      if (!win || ev.source !== win) return;
      const d = ev.data;
      if (!d || d.__cca !== 1) return;
      if (d.type === 'runtime_error') {
        const msg = String(d.message || '未知运行时错误');
        const loc = d.line ? ` (line ${d.line}${d.col ? `:${d.col}` : ''})` : '';
        runtimeErrors.push(`沙箱运行时错误：${msg}${loc}`);
        return;
      }
      if (d.type === 'verify_report') {
        probeSeen = true;
        lastReport = d as VerifyProbeReport;
        const audit = computeLayoutAuditFindings(lastReport);
        runtimeErrors.push(...audit.errors);
        warnings.push(...audit.warnings);
        window.setTimeout(finish, 60);
        return;
      }
      if (typeof d.method === 'string' && d.id && d.method !== 'resize') {
        try {
          const result = dryRunHost.handle(
            d.method,
            d.params && typeof d.params === 'object' ? (d.params as Record<string, unknown>) : {}
          );
          win.postMessage({ __cca: 1, id: d.id, result }, '*');
        } catch {
          // ignore disposed iframe
        }
      }
    };

    const finish = () => {
      if (settled) return;
      settled = true;
      window.clearTimeout(hardTimeout);
      window.removeEventListener('message', onMessage);
      try {
        iframe.remove();
      } catch {
        // ignore
      }
      if (!probeSeen && runtimeErrors.length === 0) {
        warnings.push('交互探针未及时回报，已完成基础加载检测。');
      }
      const renderSummary: PluginRenderSummary | undefined = lastReport
        ? {
            visibleTextPreview: String(lastReport.visibleTextPreview || ''),
            textLen: Number(lastReport.textLen || 0),
            interactiveCount: Number(lastReport.interactiveCount || 0),
            storageKeysRead: dryRunHost.getStorageReads(),
            blockedSideEffects: dryRunHost.getBlockedCalls(),
            overflowPx: Math.max(0, Math.round(Number(lastReport.overflowPx || 0))),
            clippedLabels: Array.isArray(lastReport.clippedLabels) ? lastReport.clippedLabels : [],
            tinyButtons: Array.isArray(lastReport.tinyButtons) ? lastReport.tinyButtons : [],
            overlappingCount: Math.max(0, Math.round(Number(lastReport.overlappingCount || 0))),
            lowContrastSamples: Array.isArray(lastReport.lowContrastSamples) ? lastReport.lowContrastSamples : [],
          }
        : undefined;
      resolve({
        ok: runtimeErrors.length === 0,
        errors: Array.from(new Set(runtimeErrors)).slice(0, 6),
        warnings: Array.from(new Set(warnings)),
        stage: 'sandbox',
        ...(renderSummary ? { renderSummary } : {}),
      });
    };

    window.addEventListener('message', onMessage);
    iframe.srcdoc = srcDoc;
    document.body.appendChild(iframe);
  });
}
