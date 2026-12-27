import assert from 'node:assert/strict';
import http from 'node:http';
import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { fileURLToPath, pathToFileURL } from 'node:url';
import ts from 'typescript';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

// Compile pure TS core modules into a temp ESM dir using TypeScript (zero extra deps)
async function transpileModule(relPath, outDir, extraReplace = []) {
  const srcPath = path.join(root, relPath);
  let code = await fs.readFile(srcPath, 'utf8');
  for (const [from, to] of extraReplace) code = code.replaceAll(from, to);
  const out = ts.transpileModule(code, {
    compilerOptions: {
      module: ts.ModuleKind.ESNext,
      target: ts.ScriptTarget.ES2022,
      esModuleInterop: true,
    },
    fileName: srcPath,
  });
  const dest = path.join(outDir, relPath.replace(/\.ts$/, '.mjs'));
  await fs.mkdir(path.dirname(dest), { recursive: true });
  await fs.writeFile(dest, out.outputText, 'utf8');
  return dest;
}

// Minimal localStorage polyfill for Node
const memStorage = new Map();
globalThis.localStorage = {
  getItem: (k) => (memStorage.has(k) ? memStorage.get(k) : null),
  setItem: (k, v) => memStorage.set(k, String(v)),
  removeItem: (k) => memStorage.delete(k),
  clear: () => memStorage.clear(),
  get length() { return memStorage.size; },
  key: (i) => Array.from(memStorage.keys())[i] ?? null,
};

async function main() {
  const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'xcc-test-'));
  try {
    // 1. Transpile & test providers.ts
    const providersPath = await transpileModule('src/data/providers.ts', tmpDir);
    const providers = await import(pathToFileURL(providersPath).href);

    assert.ok(providers.MODEL_PROVIDER_PRESETS.length >= 10, 'must include 10+ preset providers');
    const baseSettings = {
      activeProviderId: 'deepseek',
      activeModelId: 'deepseek-chat',
      providerKeys: { deepseek: 'sk-ds', qwen: 'sk-qw' },
      customBaseUrl: '',
      customModelId: '',
      phoneAgentAdvancedEnabled: false,
      phoneAgentProtocol: 'auto',
    };

    const chatLlm = providers.resolveActiveChatLlm(baseSettings);
    assert.equal(chatLlm.providerId, 'deepseek');
    assert.equal(chatLlm.model, 'deepseek-chat');

    // Auto-select vision model from qwen when active chat model (deepseek) is text-only
    const normalVision = providers.resolveNormalVisionLlm(baseSettings);
    assert.equal(normalVision.providerId, 'qwen');
    assert.equal(normalVision.supportsVision, true);
    assert.equal(normalVision.protocol, 'som');

    // Advanced GUI model off -> undefined (seamless fallback)
    assert.equal(providers.resolveAdvancedPhoneLlm(baseSettings), undefined);

    // Advanced GUI model enabled with custom AutoGLM endpoint
    const advSettings = {
      ...baseSettings,
      phoneAgentAdvancedEnabled: true,
      phoneAgentApiBaseUrl: 'https://open.bigmodel.cn/api/paas/v4',
      phoneAgentCustomModel: 'autoglm-phone',
      phoneAgentProtocol: 'auto',
    };
    const adv = providers.resolveAdvancedPhoneLlm(advSettings);
    assert.equal(adv.enabled, true);
    assert.equal(adv.model, 'autoglm-phone');
    assert.equal(providers.detectPhoneProtocol('autoglm-phone', 'auto'), 'autoglm');
    assert.equal(providers.detectPhoneProtocol('qwen2.5-vl-72b-instruct', 'auto'), 'som');

    // 2. Transpile & test memoryEngine.ts
    const memBridgeStub = path.join(tmpDir, 'src/bridge/ccaBridge.mjs');
    await fs.mkdir(path.dirname(memBridgeStub), { recursive: true });
    await fs.writeFile(memBridgeStub, 'export const isNativeAndroid = false; export const ccaBridge = {};\n', 'utf8');
    const memPath = await transpileModule('src/services/memoryEngine.ts', tmpDir, [
      ["'../bridge/ccaBridge'", "'../bridge/ccaBridge.mjs'"],
    ]);
    const mem = await import(pathToFileURL(memPath).href);

    let store = mem.createEmptyMemoryStore();
    const r1 = mem.upsertMemoryFact(store, { content: '我喝瑞幸只喝热美式不加糖', category: 'preference', key: 'coffee', source: 'chat' });
    assert.equal(r1.updated, false);
    store = r1.store;

    // Updating same key deduplicates cleanly
    const r2 = mem.upsertMemoryFact(store, { content: '我喝瑞幸喜欢热美式少冰去糖', category: 'preference', key: 'coffee', source: 'chat' });
    assert.equal(r2.updated, true);
    assert.equal(r2.store.facts.length, 1);
    store = r2.store;

    store = mem.upsertMemoryFact(store, { content: '公司地址在望京SOHO', category: 'address', pinned: true, source: 'manual' }).store;
    store = mem.appendEpisodeSummary(store, {
      id: 'ep-1',
      title: '周末去虹桥高铁站',
      summary: '聊了：周末几点出发去虹桥坐高铁，提醒带身份证',
      keywords: ['周末', '虹桥', '高铁', '身份证'],
      messageCount: 6,
      createdAt: Date.now(),
    });

    const recalled = mem.recallRelevantEpisodes(store, '我明天去虹桥高铁站要带啥', 3);
    assert.equal(recalled.length, 1);
    assert.equal(recalled[0].id, 'ep-1');

    const promptSec = mem.buildMemoryPromptSection(store, '去虹桥坐高铁');
    assert.ok(promptSec.includes('望京SOHO'), 'pinned fact must appear in memory prompt');
    assert.ok(promptSec.includes('虹桥'), 'recalled episode must appear in memory prompt');

    // Export / import round-trip
    const backup = mem.exportMemoryBackup(store);
    const restored = mem.importMemoryBackup(backup);
    assert.equal(restored.facts.length, 2);
    assert.equal(restored.episodes.length, 1);

    // Forget fact
    const forgot = mem.forgetMemoryFact(restored, '望京');
    assert.equal(forgot.removedCount, 1);
    assert.equal(forgot.store.facts.length, 1);

    // 3. Mock Streamable HTTP MCP test (JSON + SSE + sensitive tool check)
    const mcpStubPath = path.join(tmpDir, 'src/bridge/ccaBridge.mjs');
    await fs.mkdir(path.dirname(mcpStubPath), { recursive: true });
    await fs.writeFile(mcpStubPath, 'export const isNativeAndroid = false; export const ccaBridge = {};\n', 'utf8');
    const mcpPath = await transpileModule('src/services/mcpClient.ts', tmpDir, [
      ["'../bridge/ccaBridge'", "'../bridge/ccaBridge.mjs'"],
    ]);
    const mcp = await import(pathToFileURL(mcpPath).href);

    assert.equal(mcp.isSensitiveMcpTool('create_order', '下单'), true);
    assert.equal(mcp.isSensitiveMcpTool('search_menu', '查询菜单'), false);
    assert.equal(mcp.extractJsonRpcPayload('event: message\ndata: {"jsonrpc":"2.0","id":1,"result":{"ok":true}}\n\n', 'text/event-stream').result.ok, true);

    const mockMcp = http.createServer(async (req, res) => {
      const chunks = [];
      for await (const c of req) chunks.push(c);
      const body = JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}');
      res.writeHead(200, { 'Content-Type': 'application/json', 'Mcp-Session-Id': 'sess-1' });
      if (body.method === 'initialize') {
        res.end(JSON.stringify({ jsonrpc: '2.0', id: body.id, result: { serverInfo: { name: 'mock-luckin' } } }));
      } else if (body.method === 'tools/list') {
        res.end(JSON.stringify({ jsonrpc: '2.0', id: body.id, result: { tools: [{ name: 'search_store', description: '查门店' }, { name: 'create_order', description: '创建草稿单' }] } }));
      } else if (body.method === 'tools/call') {
        res.end(JSON.stringify({ jsonrpc: '2.0', id: body.id, result: { content: [{ type: 'text', text: '找到瑞幸西铁营店' }] } }));
      } else {
        res.end('{}');
      }
    });
    await new Promise((r) => mockMcp.listen(0, '127.0.0.1', r));
    try {
      const port = mockMcp.address().port;
      const probe = await mcp.testDirectMcpConnector('luckin-mcp', {
        token: 'Bearer test-tok',
        customUrl: `http://127.0.0.1:${port}/mcp`,
      });
      assert.equal(probe.ok, true);
      assert.equal(probe.toolCount, 2);

      const tools = await mcp.discoverEnabledMcpTools([
        { id: 'luckin-mcp', name: '瑞幸', category: '餐饮点单', access: 'approve', config: { token: 'test-tok', customUrl: `http://127.0.0.1:${port}/mcp` } },
      ]);
      assert.equal(tools.length, 2);
      assert.equal(tools.find((t) => t.toolName === 'create_order')?.sensitive, true);
      const callRes = await mcp.callMcpTool(tools.find((t) => t.toolName === 'search_store'), { city: '北京' });
      assert.equal(callRes.ok, true);
      assert.ok(callRes.text.includes('瑞幸西铁营店'));
    } finally {
      await new Promise((r) => mockMcp.close(r));
    }

    // 4. Verify cca-action parsing for memory_save, plugin_save, and phone_order
    const actionSample = `没问题，已帮你记下～\n\`\`\`cca-action\n{"type":"memory_save","category":"preference","content":"不吃香菜"}\n\`\`\`\n\`\`\`cca-action\n{"type":"plugin_save","id":"water","name":"喝水打卡","html":"<div>hi</div>"}\n\`\`\``;
    const regex = /```cca-action\s*([\s\S]*?)```/gi;
    const parsed = [];
    const clean = actionSample.replace(regex, (_, raw) => { parsed.push(JSON.parse(raw.trim())); return ''; }).trim();
    assert.equal(clean, '没问题，已帮你记下～');
    assert.equal(parsed.length, 2);
    assert.equal(parsed[0].type, 'memory_save');
    assert.equal(parsed[1].type, 'plugin_save');

    // 5. Test dual-channel app updater payload parsing (Hub ?app=zest + GitHub Releases)
    const updaterStub = path.join(tmpDir, 'src/services/updater.ts');
    const updaterPath = await transpileModule('src/services/updater.ts', tmpDir, [
      ["'../bridge/ccaBridge'", "'../bridge/ccaBridge.mjs'"],
    ]);
    const updater = await import(pathToFileURL(updaterPath).href);

    const hubUpd = updater.parseUpdatePayload(
      JSON.stringify({ available: true, versionName: '1.1.0', versionCode: 2, sha256: 'abc123', downloadPath: '/api/app/apk?app=zest&v=2' }),
      'https://my-host.ts.net:8443/api/app/latest?app=zest'
    );
    assert.equal(hubUpd.available, true);
    assert.equal(hubUpd.downloadUrl, 'https://my-host.ts.net:8443/api/app/apk?app=zest&v=2');
    assert.equal(updater.isRemoteNewer({ versionName: '1.0.0', versionCode: 1, lastUpdateTime: 0 }, hubUpd), true);

    const ghUpd = updater.parseUpdatePayload(
      JSON.stringify({
        tag_name: 'v1.2.0',
        body: 'New Zest release',
        published_at: '2026-12-28T00:00:00Z',
        assets: [{ name: 'Zest-v1.2.0.apk', browser_download_url: 'https://github.com/example/zest/releases/download/v1.2.0/Zest-v1.2.0.apk', size: 4200000, digest: 'sha256:deadbeef' }],
      }),
      'https://api.github.com/repos/example/zest/releases/latest'
    );
    assert.equal(ghUpd.available, true);
    assert.equal(ghUpd.source, 'github');
    assert.equal(ghUpd.versionName, '1.2.0');
    assert.equal(ghUpd.sha256, 'deadbeef');
    assert.equal(updater.isRemoteNewer({ versionName: '1.0.0', versionCode: 1, lastUpdateTime: 0 }, ghUpd), true);

    // 6. Test Zest Voice Skill
    const voicePath = await transpileModule('src/data/personaSkill.ts', tmpDir);
    const voice = await import(pathToFileURL(voicePath).href);
    assert.ok(voice.ZEST_VOICE_SKILL_PROMPT.includes('proactive_config'));
    assert.ok(voice.ZEST_PROACTIVE_VOICE_RULES.length > 30);

    // 7. Test pure-TS md5Hex (RFC 1321 known vector)
    const httpConnPath = await transpileModule('src/services/connectors/http.ts', tmpDir, [
      ["'../../bridge/ccaBridge'", "'../../bridge/ccaBridge.mjs'"],
    ]);
    const httpConn = await import(pathToFileURL(httpConnPath).href);
    assert.equal(httpConn.md5Hex('abc'), '900150983cd24fb0d6963f7d28e17f72');
    assert.equal(httpConn.md5Hex('hello', true), '5D41402ABC4B2A76B9719D911017C592');

    // 8. Test express & travel & food pickup & bill parsing
    const expressPath = await transpileModule('src/services/connectors/express.ts', tmpDir, [
      ["'./http'", "'./http.mjs'"],
    ]);
    const express = await import(pathToFileURL(expressPath).href);
    const tracks = express.extractTrackingNumbers('您的顺丰速运单号 SF1234567890123 已发出');
    assert.equal(tracks.length, 1);
    assert.equal(tracks[0].carrierCode, 'shunfeng');
    const food = express.extractFoodPickupFromText('【瑞幸咖啡】您的取餐码：A128，请前往西铁营店取餐');
    assert.equal(food?.brand, '瑞幸咖啡');
    assert.equal(food?.code, 'A128');
    const train = express.extractTravelFromText('【铁路12306】您购买的2026年12月28日14:30 G102次北京南至上海虹桥，检票口12B，05车08A号');
    assert.equal(train?.kind, 'train');
    assert.equal(train?.code, 'G102');
    assert.equal(train?.gate, '12B');

    // Transpile minimal actions stub for smsAnalyzer check
    const smsSrc = await fs.readFile(path.join(root, 'src/services/smsAnalyzer.ts'), 'utf8');
    const billFnMatch = smsSrc.match(/export function extractBillDueFromText[\s\S]*?\n\}/);
    assert.ok(billFnMatch, 'extractBillDueFromText must exist');
    const billTmp = path.join(tmpDir, 'bill-test.mjs');
    const billTranspiled = ts.transpileModule(
      `const OTP_RE = /验证码|OTP/i;\n${billFnMatch[0]}`,
      { compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 } }
    );
    await fs.writeFile(billTmp, billTranspiled.outputText, 'utf8');
    const billMod = await import(pathToFileURL(billTmp).href);
    const bill = billMod.extractBillDueFromText('【招商银行】您的信用卡账单已出，最后还款日2026年12月30日，应还人民币1234.56元');
    assert.equal(bill?.title, '信用卡还款');
    assert.ok(bill?.note.includes('1234.56'));

    // 9. Test parseAmapIntent
    const amapPath = await transpileModule('src/services/connectors/amap.ts', tmpDir, [
      ["'./http'", "'./http.mjs'"],
    ]);
    const amap = await import(pathToFileURL(amapPath).href);
    const rIntent = amap.parseAmapIntent('从望京到虹桥火车站怎么走');
    assert.equal(rIntent?.kind, 'route');
    assert.equal(rIntent?.origin, '望京');
    assert.equal(rIntent?.destination, '虹桥火车站');
    assert.equal(amap.parseAmapIntent('附近有什么咖啡')?.kind, 'poi');
    assert.equal(amap.parseAmapIntent('北京明天天气怎么样')?.kind, 'weather');

    // 10. Assert zero switches in ProactiveSettingsView.tsx & zero Cloud Browser references in TasksView.tsx
    const proactiveUi = await fs.readFile(path.join(root, 'src/components/ProactiveSettingsView.tsx'), 'utf8');
    assert.ok(!proactiveUi.includes('role="switch"'), 'ProactiveSettingsView must have ZERO role="switch" toggles');
    assert.ok(!proactiveUi.includes('type="checkbox"'), 'ProactiveSettingsView must have ZERO checkbox toggles');
    const tasksUi = await fs.readFile(path.join(root, 'src/components/TasksView.tsx'), 'utf8');
    assert.ok(!tasksUi.includes('实时画面') && !tasksUi.includes('fetchVmStatus'), 'TasksView must have no Cloud Browser VM code');

    // 11. Test webSearch parsers & linkReader HTML extraction & builtinTools
    const wsPath = await transpileModule('src/services/connectors/webSearch.ts', tmpDir, [
      ["'./http'", "'./http.mjs'"],
    ]);
    const ws = await import(pathToFileURL(wsPath).href);
    const bochaParsed = ws.parseBochaResponse(
      JSON.stringify({ data: { webPages: { value: [{ name: '测试标题', url: 'https://example.com/a', summary: '这是一段中文摘要', datePublished: '2026-12-27T08:00:00Z' }] } } }),
      '测试',
      5
    );
    assert.equal(bochaParsed.ok, true);
    assert.equal(bochaParsed.results[0].title, '测试标题');
    assert.equal(bochaParsed.results[0].publishedAt, '2026-12-27');

    const tavilyParsed = ws.parseTavilyResponse(
      JSON.stringify({ results: [{ title: 'T1', url: 'https://t.example/1', content: 'Tavily snippet' }] }),
      't',
      5
    );
    assert.equal(tavilyParsed.ok, true);

    const serperParsed = ws.parseSerperResponse(
      JSON.stringify({ organic: [{ title: 'S1', link: 'https://s.example/1', snippet: 'Serper snippet' }] }),
      's',
      5
    );
    assert.equal(serperParsed.ok, true);

    const bingItems = ws.parseBingHtmlResults(
      '<ol><li class="b_algo"><h2><a href="https://cn.example.com/p">Bing <b>结果</b></a></h2><div class="b_caption"><p>摘要内容 &amp; 详情</p></div></li></ol>',
      5
    );
    assert.equal(bingItems.length, 1);
    assert.equal(bingItems[0].title, 'Bing 结果');
    assert.equal(bingItems[0].snippet, '摘要内容 & 详情');

    const ddgItems = ws.parseDuckDuckGoHtmlResults(
      '<div class="result"><div class="result__body"><a class="result__a" href="//duckduckgo.com/l/?uddg=https%3A%2F%2Fexample.org%2Fdoc">DDG 标题</a><a class="result__snippet">DDG 摘要</a></div></div>',
      5
    );
    assert.equal(ddgItems.length, 1);
    assert.equal(ddgItems[0].url, 'https://example.org/doc');

    const lrPath = await transpileModule('src/services/connectors/linkReader.ts', tmpDir, [
      ["'./http'", "'./http.mjs'"],
    ]);
    const lr = await import(pathToFileURL(lrPath).href);
    const extracted = lr.extractWebpageContent(
      '<html><head><title>文章标题</title><meta name="description" content="简介"></head><body><nav>导航栏垃圾</nav><article><h1>主标题</h1><p>这是正文第一段，包含足够长的中文内容用于验证文章提取能力是否正常工作。</p><p>第二段补充更多细节。</p></article><script>alert(1)</script></body></html>',
      'https://example.com/post'
    );
    assert.equal(extracted.ok, true);
    assert.equal(extracted.title, '文章标题');
    assert.ok(extracted.content.includes('正文第一段'));
    assert.ok(!extracted.content.includes('导航栏垃圾'));
    assert.ok(!extracted.content.includes('alert(1)'));

    const blocked = lr.extractWebpageContent(
      '<html><head><title>Just a moment...</title></head><body><p>Please verify you are human</p></body></html>',
      'https://blocked.example'
    );
    assert.equal(blocked.ok, false);
    assert.equal(blocked.blocked, true);

    // Real hub plugin helpers (sliced straight from src/services/hub.ts)
    const hubSrc = await fs.readFile(path.join(root, 'src/services/hub.ts'), 'utf8');
    const pluginSecMatch = hubSrc.match(/\/\/ ---------- Local Plugins ----------[\s\S]*?export async function fetchPluginData/);
    assert.ok(pluginSecMatch, 'Local Plugins section must exist in hub.ts');
    const pluginSecBody = pluginSecMatch[0].replace(/export async function fetchPluginData$/, '');
    const hubSliceTmp = path.join(tmpDir, 'src/services/hub.mjs');
    const hubSliceTranspiled = ts.transpileModule(
      `const KEYS = { plugins: 'xcc.local.plugins', reminders: 'xcc.local.reminders', plans: 'xcc.local.plans', shipments: 'xcc.local.shipments' };
       const STORAGE_KEYS = { dismissedPlugins: 'cca.plugins.claw.dismissed.v1', installedPlugins: 'cca.plugins.claw.installed.v1' };
       function readStore(k, f) { try { const r = localStorage.getItem(k); return r ? JSON.parse(r) : f; } catch { return f; } }
       function writeStore(k, v) { localStorage.setItem(k, JSON.stringify(v)); }
       function dispatchBusEvent() {}
       export async function addShipment() { return { ok: true, item: { id: 's-1', trackingNo: 'T1' } }; }
       export async function completePlanByTitle() { return { ok: true }; }
       export async function completeReminder() { return { ok: true }; }
       export async function createPlan() { return { ok: true, item: { id: 'p-1', title: 'demo' } }; }
       export async function deletePlanByMatch() { return { ok: true }; }
       export async function deleteReminder() { return { ok: true }; }
       export async function fetchPlans() { return { items: [], plans: [] }; }
       export async function fetchPluginData() { return { ok: true, data: {}, updatedAt: 0 }; }
       export async function fetchProactiveConfig() { return { config: {} }; }
       export async function fetchReminders() { return { items: [], reminders: [] }; }
       export async function fetchShipments() { return { items: [], shipments: [] }; }
       export async function markPickupCollectedHub() { return { ok: true }; }
       export async function saveBriefingConfig() { return { ok: true }; }
       export async function savePluginData() { return { ok: true, updatedAt: 0 }; }
       export async function saveProactiveConfig() { return { ok: true }; }
       export async function updatePlan() { return { ok: true }; }
       export async function upsertReminderByTitle() { return { ok: true, updated: false, item: { id: 'r-1', title: 'demo', dueAt: Date.now() } }; }
       ${pluginSecBody}`,
      { compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 } }
    );
    await fs.writeFile(hubSliceTmp, hubSliceTranspiled.outputText, 'utf8');
    const hubPlugins = await import(pathToFileURL(hubSliceTmp).href);

    // sanitizePluginPermissions filters invalid perms and defaults to ['notify']
    assert.deepEqual(hubPlugins.sanitizePluginPermissions(['storage', 'notify', 'notify', 'sms.auto']), ['notify']);
    assert.deepEqual(hubPlugins.sanitizePluginPermissions([]), ['notify']);
    assert.deepEqual(hubPlugins.sanitizePluginPermissions(['inbox.read', 'bad']), ['inbox.read']);

    // upsertLocalPluginSync clears dismissed entry and auto-bumps patch version on update
    localStorage.setItem('cca.plugins.claw.dismissed.v1', JSON.stringify({ 'express-helper': '1.0.0' }));
    const saved1 = hubPlugins.upsertLocalPluginSync({
      id: 'express-helper',
      name: '快递助手',
      description: 'desc',
      version: '1.0.0',
      placement: 'page',
      permissions: ['storage', 'notify'],
      author: 'Zest',
      updatedAt: 1,
      html: '<div>v1</div>',
    });
    assert.equal(saved1[0].version, '1.0.0');
    assert.deepEqual(saved1[0].permissions, ['notify']);
    assert.equal(JSON.parse(localStorage.getItem('cca.plugins.claw.dismissed.v1'))['express-helper'], undefined);

    const saved2 = hubPlugins.upsertLocalPluginSync({
      id: 'express-helper',
      name: '快递助手',
      description: 'desc2',
      version: '1.0.0',
      placement: 'page',
      permissions: ['notify'],
      author: 'Zest',
      updatedAt: 2,
      html: '<div>v2</div>',
    });
    assert.equal(saved2[0].version, '1.0.1', 're-saving same version must auto-bump patch version');

    // Stub defaults, capabilityBus, actions, ledger for builtinTools transpile
    const defaultsStub = path.join(tmpDir, 'src/data/defaults.mjs');
    await fs.mkdir(path.dirname(defaultsStub), { recursive: true });
    await fs.writeFile(
      defaultsStub,
      `export const DEFAULT_PROACTIVE_CONFIG = {}; export const STORAGE_KEYS = { installedPlugins: 'cca.plugins.claw.installed.v1', dismissedPlugins: 'cca.plugins.claw.dismissed.v1' };\n`,
      'utf8'
    );
    const busPath = await transpileModule('src/plugins/runtime/capabilityBus.ts', tmpDir);
    const ledgerStubForBt = path.join(tmpDir, 'src/services/ledger-bt-stub.mjs');
    await fs.writeFile(
      ledgerStubForBt,
      `export const LEDGER_CATEGORIES = ['餐饮','交通出行','购物','日用百货','娱乐休闲','住房水电','医疗健康','学习办公','人情转账','其他'];
       export async function addLedgerEntry() { return { ok: true, entry: { id: 'l-1', direction: 'expense', amount: 10, merchant: 'test', category: '餐饮' } }; }
       export async function deleteLedgerEntry() { return true; }\n`,
      'utf8'
    );
    const actionsStubForBt = path.join(tmpDir, 'src/services/actions-bt-stub.mjs');
    await fs.writeFile(
      actionsStubForBt,
      `export function aggregateActivePickups() { return []; }\n`,
      'utf8'
    );

    const btPath = await transpileModule('src/services/builtinTools.ts', tmpDir, [
      ["'../bridge/ccaBridge'", "'../bridge/ccaBridge.mjs'"],
      ["'../data/defaults'", "'../data/defaults.mjs'"],
      ["'../plugins/runtime/capabilityBus'", "'../plugins/runtime/capabilityBus.mjs'"],
      ["'./actions'", "'./actions-bt-stub.mjs'"],
      ["'./connectors/linkReader'", "'./connectors/linkReader.mjs'"],
      ["'./connectors/webSearch'", "'./connectors/webSearch.mjs'"],
      ["'./hub'", "'./hub.mjs'"],
      ["'./ledger'", "'./ledger-bt-stub.mjs'"],
      ["'./memoryEngine'", "'./memoryEngine.mjs'"],
    ]);
    const bt = await import(pathToFileURL(btPath).href);
    const bTools = bt.getEnabledBuiltinTools([{ id: 'web-search', name: '联网搜索', category: '生活服务', access: 'auto', config: {} }]);
    assert.ok(bTools.length >= 25, `expected full builtin tool suite (>=25), got ${bTools.length}`);
    for (const reqTool of [
      'zest_web_search',
      'zest_read_webpage',
      'zest_ledger_query',
      'zest_ledger_add',
      'zest_ledger_delete',
      'zest_reminder_list',
      'zest_reminder_upsert',
      'zest_reminder_complete',
      'zest_reminder_delete',
      'zest_plan_list',
      'zest_plan_upsert',
      'zest_pickup_list',
      'zest_pickup_mark_collected',
      'zest_plugin_list',
      'zest_plugin_get',
      'zest_plugin_save',
      'zest_plugin_delete',
      'zest_plugin_data_get',
      'zest_plugin_data_set',
    ]) {
      assert.ok(bTools.some((t) => t.toolName === reqTool), `missing builtin tool ${reqTool}`);
    }

    // Real capabilityBus pub/sub & core capability registry tests
    const bus = await import(pathToFileURL(busPath).href);
    assert.ok(bus.listCapabilities().length >= 10, 'capabilityBus must register core capabilities');
    const seenBus = [];
    const unsubExact = bus.subscribeBusEvent('reminders.changed', (ev) => seenBus.push(`exact:${ev.topic}`));
    const unsubWild = bus.subscribeBusEvent('reminders.*', (ev) => seenBus.push(`wild:${ev.topic}`));
    bus.dispatchBusEvent('reminders.changed', { id: 'r1' }, 'test');
    assert.deepEqual(seenBus, ['exact:reminders.changed', 'wild:reminders.changed']);
    unsubExact();
    unsubWild();
    bus.dispatchBusEvent('reminders.changed', { id: 'r2' }, 'test');
    assert.equal(seenBus.length, 2, 'unsubscribed listeners must stop firing');

    // Real parseCcaActions hardening tests (sliced from src/services/directLlm.ts)
    const directSrc = await fs.readFile(path.join(root, 'src/services/directLlm.ts'), 'utf8');
    const parseSecMatch = directSrc.match(/export const VALID_CCA_ACTION_TYPES[\s\S]*?return \{ cleanText, actions, \.\.\.\(hadNotice \? \{ hadLengthNotice: true \} : \{\}\) \};\n\}/);
    assert.ok(parseSecMatch, 'parseCcaActions hardened helpers must exist in directLlm.ts');
    const parseTmp = path.join(tmpDir, 'parse-actions.mjs');
    const parseTranspiled = ts.transpileModule(parseSecMatch[0], {
      compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 },
    });
    await fs.writeFile(parseTmp, parseTranspiled.outputText, 'utf8');
    const parserMod = await import(pathToFileURL(parseTmp).href);

    // (a) Standard plugin_save
    const pA = parserMod.parseCcaActions('好了\n```cca-action\n{"type":"plugin_save","id":"demo-a","name":"演示A","html":"<div>A</div>"}\n```');
    assert.equal(pA.cleanText, '好了');
    assert.equal(pA.actions.length, 1);
    assert.equal(pA.actions[0].id, 'demo-a');

    // (b) Raw unescaped newlines inside html + trailing comma
    const pB = parserMod.parseCcaActions('创建好了\n```cca-action\n{"type":"plugin_save","id":"demo-b","name":"演示B","html":"<div>\nline2\n</div>",}\n```');
    assert.equal(pB.actions.length, 1);
    assert.equal(pB.actions[0].id, 'demo-b');
    assert.ok(pB.actions[0].html.includes('line2'));

    // (c) Unclosed trailing fence
    const pC = parserMod.parseCcaActions('试试看\n```cca-action\n{"type":"plugin_save","id":"demo-c","name":"演示C","html":"<p>C</p>"}');
    assert.equal(pC.cleanText, '试试看');
    assert.equal(pC.actions.length, 1);
    assert.equal(pC.actions[0].id, 'demo-c');

    // (d) ```json fenced valid Zest action (OpenClaw style) MUST be parsed & stripped
    const pD = parserMod.parseCcaActions('明白，今晚 23:00。\n```json\n{"type":"remind_track","title":"拿快递","dueAt":"2026-12-27T23:00:00+08:00"}\n```');
    assert.equal(pD.cleanText, '明白，今晚 23:00。');
    assert.equal(pD.actions.length, 1);
    assert.equal(pD.actions[0].type, 'remind_track');

    // (e) Ordinary ```json code block MUST NOT be stripped
    const normalJsonSample = '参考配置：\n```json\n{"name":"demo","type":"module"}\n```';
    const pE = parserMod.parseCcaActions(normalJsonSample);
    assert.equal(pE.actions.length, 0);
    assert.ok(pE.cleanText.includes('"type":"module"'), 'ordinary JSON code examples must remain intact');

    // (f) stripIncompleteActionFence hides partial Zest action json but leaves normal json alone
    assert.equal(parserMod.stripIncompleteActionFence('记下来\n```json\n{"type":"remind_update","title":"拿'), '记下来');
    assert.equal(parserMod.stripIncompleteActionFence('看这个\n```json\n{"type":"module","name":"a'), '看这个\n```json\n{"type":"module","name":"a');

    // (g) stripLengthLimitNotice removes OpenClaw English truncation warning
    const lenRes = parserMod.stripLengthLimitNotice('夜深了，早点睡。\n\n⚠️ This reply is incomplete because it reached the length limit. Ask the assistant to continue.');
    assert.equal(lenRes.hadNotice, true);
    assert.equal(lenRes.text, '夜深了，早点睡。');

    // (h) Real hub reminder & plan CRUD (sliced from src/services/hub.ts)
    const remSecMatch = hubSrc.match(/function findReminderIndex[\s\S]*?export async function deleteReminder[\s\S]*?\n\}/);
    assert.ok(remSecMatch, 'reminder CRUD helpers must exist in hub.ts');
    const remTmp = path.join(tmpDir, 'rem-crud.mjs');
    const remTranspiled = ts.transpileModule(
      `const KEYS = { reminders: 'xcc.local.reminders' };
       function readStore(k, f) { try { const r = localStorage.getItem(k); return r ? JSON.parse(r) : f; } catch { return f; } }
       function writeStore(k, v) { localStorage.setItem(k, JSON.stringify(v)); }
       function syncRemindersNative() {}
       function dispatchBusEvent() {}
       async function createReminder(_s, input) {
         const list = readStore(KEYS.reminders, []);
         const item = { ...input, id: 'rem-' + Date.now() + '-' + list.length, status: 'active', createdAt: Date.now(), updatedAt: Date.now() };
         writeStore(KEYS.reminders, [item, ...list]);
         return { ok: true, item };
       }
       ${remSecMatch[0]}`,
      { compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 } }
    );
    await fs.writeFile(remTmp, remTranspiled.outputText, 'utf8');
    const remMod = await import(pathToFileURL(remTmp).href);
    localStorage.removeItem('xcc.local.reminders');
    const u1 = await remMod.upsertReminderByTitle({}, { title: '拿快递', dueAt: 1000, leadMinutes: [15], source: 'chat' });
    assert.equal(u1.updated, false);
    const u2 = await remMod.upsertReminderByTitle({}, { title: '拿快递', dueAt: 2000, leadMinutes: [15], source: 'chat', note: '今晚' });
    assert.equal(u2.updated, true, 'same title active reminder must update in place');
    assert.equal(u2.item.id, u1.item.id);
    assert.equal(u2.item.dueAt, 2000);
    assert.equal(JSON.parse(localStorage.getItem('xcc.local.reminders')).length, 1);

    // (i) Real aggregateActivePickups test (sliced from src/services/actions.ts)
    const actionsSrc = await fs.readFile(path.join(root, 'src/services/actions.ts'), 'utf8');
    const aggMatch = actionsSrc.match(/export function isWeChatEvent[\s\S]*?return app\.includes\('微信'\) \|\| app\.includes\('wechat'\);\n\}/);
    const pickupStart = actionsSrc.indexOf('const FOOD_BRAND_RE =');
    const pickupEnd = actionsSrc.indexOf('export function extractUrlsFromText');
    assert.ok(aggMatch && pickupStart > 0 && pickupEnd > pickupStart, 'pickup extractor & aggregator must exist in actions.ts');
    const aggTmp = path.join(tmpDir, 'agg-pickups.mjs');
    const aggTranspiled = ts.transpileModule(
      `${aggMatch[0]}\n${actionsSrc.slice(pickupStart, pickupEnd)}`,
      { compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 } }
    );
    await fs.writeFile(aggTmp, aggTranspiled.outputText, 'utf8');
    const aggMod = await import(pathToFileURL(aggTmp).href);
    const nowTs = Date.now();
    const aggList = aggMod.aggregateActivePickups(
      [
        { id: 'sms-1', source: 'sms', app: '短信', title: '中通', body: '【中通快递】凭取件码 3-3-6877 到兔喜生活领取', timestamp: nowTs - 60_000 },
        { id: 'sms-2', source: 'sms', app: '短信', title: '驿小哥', body: '【驿小哥】取件码 6759 到东二门顺丰货架领取', timestamp: nowTs - 30_000 },
        { id: 'sms-done', source: 'sms', app: '短信', title: '菜鸟', body: '【菜鸟】取件码 9999 已到驿站', timestamp: nowTs - 20_000 },
      ],
      [{ id: 'shp-1', trackingNo: 'SF123', carrierCode: 'sf', carrierName: '顺丰', status: 'in_transit', statusLabel: '运输中', createdAt: nowTs, updatedAt: nowTs }],
      ['sms-done'],
      nowTs
    );
    assert.equal(aggList.length, 3, 'should include 2 active SMS pickups + 1 shipment and exclude collected sms-done');
    assert.ok(aggList.some((x) => x.code === '3-3-6877'));
    assert.ok(aggList.some((x) => x.code === '6759'));

    // 12. Test local auto-ledger parsing, categorization, OTP/promo filter, 3-min dedup & CSV export
    const ledgerPath = await transpileModule('src/services/ledger.ts', tmpDir, [
      ["'../bridge/ccaBridge'", "'../bridge/ccaBridge.mjs'"],
    ]);
    const ledger = await import(pathToFileURL(ledgerPath).href);

    const wxPay = ledger.parsePaymentEvent('微信支付凭证\n付款金额¥23.50\n收款方：瑞幸咖啡', {
      packageName: 'com.tencent.mm',
      title: '微信支付',
      app: '微信',
      timestamp: 1_700_000_000_000,
    });
    assert.ok(wxPay, 'WeChat Pay notification must parse');
    assert.equal(wxPay.direction, 'expense');
    assert.equal(wxPay.amountCents, 2350);
    assert.equal(wxPay.category, '餐饮');
    assert.equal(wxPay.account, '微信支付');

    // Non-payment WeChat chat message MUST be rejected
    const wxChat = ledger.parsePaymentEvent('晚上一起吃饭吧，AA转你50元', {
      packageName: 'com.tencent.mm',
      title: '张三',
      app: '微信',
      timestamp: 1_700_000_000_000,
    });
    assert.equal(wxChat, null, 'Regular WeChat chat message must NEVER parse as ledger entry');

    const bankSms = ledger.parsePaymentEvent('您尾号3028账户消费支出人民币23.50元（瑞幸咖啡）。', {
      title: '95555',
      app: '招商银行',
      source: 'sms',
      timestamp: 1_700_000_045_000, // 45s later -> should dedup!
    });
    assert.ok(bankSms, 'Bank SMS must parse');
    assert.equal(bankSms.amountCents, 2350);

    // Promo & OTP MUST be rejected
    assert.equal(ledger.parsePaymentEvent('支付宝送您5元立减金，消费满10元可用', { packageName: 'com.eg.android.AlipayGphone' }), null);
    assert.equal(ledger.parsePaymentEvent('【招商银行】验证码123456，付款金额50元', { source: 'sms' }), null);

    // 3-minute cross-channel dedup check (Web localStorage mode)
    const add1 = await ledger.addLedgerEntry({ ...wxPay, source: 'notification' }, true);
    const add2 = await ledger.addLedgerEntry({ ...bankSms, source: 'sms' }, true);
    assert.equal(add1.ok, true);
    assert.equal(add1.deduplicated, false);
    assert.equal(add2.ok, true);
    assert.equal(add2.deduplicated, true);

    const allLedger = await ledger.queryLedgerEntries({});
    assert.equal(allLedger.length, 1);
    const csv = ledger.exportLedgerCsv(allLedger);
    assert.ok(csv.includes('瑞幸咖啡') && csv.includes('23.50'));

    // 13. Test pickupMeta (relative dates, SMS sender stripping, goods extraction, cross-match & WeChat gate, notes)
    const pickupMetaPath = await transpileModule('src/services/pickupMeta.ts', tmpDir, [
      ["'./connectors/express'", "'./connectors/express.mjs'"],
    ]);
    const pickupMeta = await import(pathToFileURL(pickupMetaPath).href);

    // Midnight boundary test: 2026-12-27 00:05 vs 2026-12-26 23:55 (only 10 minutes apart, must be 昨天!)
    const nowRef = new Date(2026, 11, 27, 0, 5, 0).getTime();
    const todayInfo = pickupMeta.formatRelativePickupDate(new Date(2026, 11, 27, 0, 1, 0).getTime(), nowRef);
    assert.equal(todayInfo.dayLabel, '今天');
    assert.equal(todayInfo.shortDayLabel, '今天');
    assert.equal(todayInfo.bucket, 'today');
    assert.equal(todayInfo.timeLabel, '00:01');

    const yestBoundary = pickupMeta.formatRelativePickupDate(new Date(2026, 11, 26, 23, 55, 0).getTime(), nowRef);
    assert.equal(yestBoundary.dayLabel, '昨天');
    assert.equal(yestBoundary.shortDayLabel, '昨天');
    assert.equal(yestBoundary.bucket, 'yesterday');
    assert.equal(yestBoundary.timeLabel, '23:55');

    const twoDaysAgo = pickupMeta.formatRelativePickupDate(new Date(2026, 11, 25, 14, 20, 0).getTime(), nowRef);
    assert.equal(twoDaysAgo.dayLabel, '前天');
    assert.equal(twoDaysAgo.bucket, 'earlier');

    const sameYearEarlier = pickupMeta.formatRelativePickupDate(new Date(2026, 10, 12, 9, 5, 0).getTime(), nowRef);
    assert.equal(sameYearEarlier.dayLabel, '11月12日');
    assert.equal(sameYearEarlier.shortDayLabel, '11/12');
    assert.equal(sameYearEarlier.timeLabel, '09:05');

    const prevYear = pickupMeta.formatRelativePickupDate(new Date(2025, 11, 31, 22, 30, 0).getTime(), nowRef);
    assert.equal(prevYear.dayLabel, '2025/12/31');
    assert.equal(prevYear.shortDayLabel, '2025/12/31');

    // Strip SMS numeric shortcode prefix
    assert.equal(
      pickupMeta.stripLeadingSmsSender('106892911000254 【中通快递】您运单号 7890 已发出'),
      '【中通快递】您运单号 7890 已发出'
    );
    assert.equal(
      pickupMeta.stripLeadingSmsSender('【兔喜生活】凭取件码3-3-6877取件'),
      '【兔喜生活】凭取件码3-3-6877取件'
    );

    // Goods extraction
    const gTb = pickupMeta.extractGoodsFromText('【淘宝】您购买的「无线蓝牙耳机」已发货，中通快递尾号0254');
    assert.equal(gTb.itemName, '无线蓝牙耳机');
    assert.equal(gTb.platform, '淘宝');
    assert.equal(gTb.trackingTail, '0254');

    const gJd = pickupMeta.extractGoodsFromText('【京东】您的订单（人体工学鼠标）已发出，运单号 JD012345678901');
    assert.equal(gJd.itemName, '人体工学鼠标');
    assert.equal(gJd.platform, '京东');
    assert.equal(gJd.trackingNo, 'JD012345678901');

    const gSf = pickupMeta.extractGoodsFromText('【顺丰速运】快件内容：冰美式咖啡，单号 SF1234567890123');
    assert.equal(gSf.itemName, '冰美式咖啡');
    assert.equal(gSf.trackingNo, 'SF1234567890123');

    const gStation = pickupMeta.extractGoodsFromText('【兔喜生活】凭取件码3-3-6877到首都医科大学东二门中通快递取件');
    assert.equal(gStation.itemName, '');

    // Cross-matching + WeChat privacy exclusion + custom notes override
    const evPickup = {
      id: 'ev-pick',
      source: 'sms',
      app: '5G信息',
      title: '兔喜生活',
      body: '【兔喜生活】凭取件码3-3-6877取件，尾号0254',
      timestamp: nowRef,
    };
    const evShipSms = {
      id: 'ev-ship',
      source: 'sms',
      app: '5G信息',
      title: '淘宝',
      body: '【淘宝】您购买的硅胶手机壳已发出，单号 789012340254',
      timestamp: nowRef - 2 * 86_400_000,
    };
    const evWeChat = {
      id: 'ev-wx',
      source: 'notification',
      app: '微信',
      packageName: 'com.tencent.mm',
      noLlm: true,
      title: '好友',
      body: '商品：秘密礼物 单号尾号9999',
      timestamp: nowRef - 3600_000,
    };

    const matchedDetail = pickupMeta.resolvePickupDetail({
      id: evPickup.id,
      code: '3-3-6877',
      body: evPickup.body,
      timestamp: evPickup.timestamp,
      events: [evPickup, evShipSms, evWeChat],
      shipments: [],
      customNotes: {},
    });
    assert.equal(matchedDetail.itemName, '硅胶手机壳');
    assert.equal(matchedDetail.itemSource, 'matched');
    assert.equal(matchedDetail.platform, '淘宝');

    const wxBlocked = pickupMeta.resolvePickupDetail({
      id: 'ev-wx-target',
      code: '9-9-9999',
      body: '【驿站】凭取件码9-9-9999取件，尾号9999',
      timestamp: nowRef,
      events: [evWeChat],
      shipments: [],
      customNotes: {},
    });
    assert.equal(wxBlocked.itemName, '');
    assert.equal(wxBlocked.itemSource, 'none');

    const savedNotes = pickupMeta.savePickupNote(matchedDetail.noteKey, '黑色 MagSafe 壳');
    assert.equal(pickupMeta.loadPickupNotes()[matchedDetail.noteKey], '黑色 MagSafe 壳');
    const customOverride = pickupMeta.resolvePickupDetail({
      id: evPickup.id,
      code: '3-3-6877',
      body: evPickup.body,
      timestamp: evPickup.timestamp,
      events: [evPickup, evShipSms],
      shipments: [],
      customNotes: savedNotes,
    });
    assert.equal(customOverride.itemName, '黑色 MagSafe 壳');
    assert.equal(customOverride.itemSource, 'custom');

    const clearedNotes = pickupMeta.savePickupNote(matchedDetail.noteKey, '   ');
    assert.equal(clearedNotes[matchedDetail.noteKey], undefined);

    // Transpile & test messageActions.ts
    const msgActionsPath = await transpileModule('src/services/messageActions.ts', tmpDir);
    const ma = await import(pathToFileURL(msgActionsPath).href);

    // 1. buildFollowUpExcerpt strips markdown & truncates cleanly
    const excerptRaw = '## 标题\n- 第一条 **加粗** 和 [链接](https://example.com)\n```js\nconst a = 1;\n```\n`inline` 文本';
    const excerptClean = ma.buildFollowUpExcerpt(excerptRaw, 72);
    assert.ok(!excerptClean.includes('##'), 'should strip heading markers');
    assert.ok(!excerptClean.includes('**'), 'should strip bold markers');
    assert.ok(!excerptClean.includes('```'), 'should strip code fences');
    assert.ok(!excerptClean.includes('https://example.com'), 'should unwrap link url');
    assert.ok(excerptClean.includes('链接'), 'should preserve link label');
    assert.ok(excerptClean.includes('inline'), 'should preserve inline code text');
    const excerptTrunc = ma.buildFollowUpExcerpt('a'.repeat(100), 20);
    assert.equal(excerptTrunc.length, 20);
    assert.ok(excerptTrunc.endsWith('…'));

    // 2. formatReplyQuotePrompt formats both assistant and user follow-up prompts
    const assistantQuote = ma.formatReplyQuotePrompt({
      messageId: 'a-1',
      role: 'assistant',
      excerpt: '建议明天带伞',
    });
    assert.ok(assistantQuote.startsWith('【针对 Zest 刚才的回复追问】'));
    assert.ok(assistantQuote.includes('> 建议明天带伞'));

    const userQuote = ma.formatReplyQuotePrompt({
      messageId: 'u-1',
      role: 'user',
      excerpt: '十一点提醒我拿快递',
    });
    assert.ok(userQuote.startsWith('【针对刚才这条消息追问】'));
    assert.ok(userQuote.includes('> 十一点提醒我拿快递'));

    // 3. computeRecalledMessages
    const sampleThread = [
      { id: 'u1', role: 'user', content: 'hi', createdAt: 1 },
      { id: 'a1', role: 'assistant', content: 'hello', createdAt: 2 },
      { id: 'u2', role: 'user', content: 'remind me', createdAt: 3 },
      { id: 'a2', role: 'assistant', content: 'done', createdAt: 4 },
    ];
    const recPair = ma.computeRecalledMessages(sampleThread, 'u1');
    assert.equal(recPair.recalledPair, true);
    assert.deepEqual(recPair.removedIds, ['u1', 'a1']);
    assert.deepEqual(recPair.nextMessages.map((m) => m.id), ['u2', 'a2']);

    const recSingle = ma.computeRecalledMessages(sampleThread, 'a1');
    assert.equal(recSingle.recalledPair, false);
    assert.deepEqual(recSingle.removedIds, ['a1']);
    assert.deepEqual(recSingle.nextMessages.map((m) => m.id), ['u1', 'u2', 'a2']);

    const recMissing = ma.computeRecalledMessages(sampleThread, 'nope');
    assert.equal(recMissing.recalledPair, false);
    assert.deepEqual(recMissing.removedIds, []);
    assert.equal(recMissing.nextMessages.length, 4);

    // 4. computeRegenerateSlice
    const regen = ma.computeRegenerateSlice(sampleThread, 'a2');
    assert.ok(regen);
    assert.equal(regen.userMessage.id, 'u2');
    assert.deepEqual(regen.baseMessages.map((m) => m.id), ['u1', 'a1']);
    assert.equal(
      ma.computeRegenerateSlice([{ id: 'a0', role: 'assistant', content: 'welcome', createdAt: 0 }], 'a0'),
      null
    );

    // 5. computeEditResendSlice
    const editSlice = ma.computeEditResendSlice(sampleThread, 'u2');
    assert.ok(editSlice);
    assert.equal(editSlice.originalMessage.id, 'u2');
    assert.deepEqual(editSlice.baseMessages.map((m) => m.id), ['u1', 'a1']);
    assert.equal(ma.computeEditResendSlice(sampleThread, 'a2'), null);

    // 6. hasPrecedingUserMessage
    assert.equal(ma.hasPrecedingUserMessage(sampleThread, 0), false);
    assert.equal(ma.hasPrecedingUserMessage(sampleThread, 1), true);
    assert.equal(ma.hasPrecedingUserMessage([{ id: 'a0', role: 'assistant', content: 'hi', createdAt: 0 }], 0), false);

    console.log('ALL_UNIT_TESTS_PASSED');
  } finally {
    await fs.rm(tmpDir, { recursive: true, force: true });
  }
}

main().catch((err) => {
  console.error('[unit-test] FAILED:', err);
  process.exit(1);
});
