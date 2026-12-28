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
    assert.equal(chatLlm.model, 'deepseek-flash', 'legacy deepseek-chat must auto-migrate to deepseek-flash');
    assert.equal(chatLlm.supportsVision, true);
    assert.equal(chatLlm.reasoning, true);

    const dsPro = providers.resolveActiveChatLlm({ ...baseSettings, activeModelId: 'deepseek-reasoner' });
    assert.equal(dsPro.model, 'deepseek-v4-pro', 'legacy deepseek-reasoner must auto-migrate to deepseek-v4-pro');

    // DeepSeek V4.1 Flash itself supports vision; fallback to Qwen works when active is text-only deepseek-v4-pro
    const normalVision = providers.resolveNormalVisionLlm(baseSettings);
    assert.equal(normalVision.providerId, 'deepseek');
    assert.equal(normalVision.supportsVision, true);
    assert.equal(normalVision.protocol, 'som');

    // When active model is text-only deepseek-v4-pro, auto-picks deepseek-flash (first configured vision model)
    const textOnlyProVision = providers.resolveNormalVisionLlm({ ...baseSettings, activeModelId: 'deepseek-v4-pro' });
    assert.equal(textOnlyProVision.providerId, 'deepseek');
    assert.equal(textOnlyProVision.model, 'deepseek-flash');
    assert.equal(textOnlyProVision.supportsVision, true);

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
      `const KEYS = { plugins: 'xcc.local.plugins', pluginData: 'xcc.local.pluginData', pluginSnapshots: 'xcc.local.pluginSnapshots', reminders: 'xcc.local.reminders', plans: 'xcc.local.plans', shipments: 'xcc.local.shipments' };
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
      `export function aggregateActivePickups() { return []; }
       export async function executeCcaAction(action) {
         if (globalThis.__executedStubActions) globalThis.__executedStubActions.push(action);
         return 'ok:' + action.type;
       }\n`,
      'utf8'
    );
    const approvalCardsPath = await transpileModule('src/services/approvalCards.ts', tmpDir);
    const approvalCards = await import(pathToFileURL(approvalCardsPath).href);
    const buildSdkPath = await transpileModule('src/plugins/runtime/sdk.ts', tmpDir);
    const buildSrcdocPath = await transpileModule('src/plugins/runtime/buildSrcdoc.ts', tmpDir, [
      ["'./sdk'", "'./sdk.mjs'"],
    ]);
    assert.ok(buildSdkPath && buildSrcdocPath);
    const telemetryPath = await transpileModule('src/plugins/runtime/telemetry.ts', tmpDir);
    assert.ok(telemetryPath);
    const verifierPath = await transpileModule('src/agent/pluginVerifier.ts', tmpDir, [
      ["'../plugins/runtime/buildSrcdoc'", "'../plugins/runtime/buildSrcdoc.mjs'"],
    ]);
    const agendaPath = await transpileModule('src/services/agenda.ts', tmpDir);
    const behaviorLogPath = await transpileModule('src/services/behaviorLog.ts', tmpDir);
    const plannerPath = await transpileModule('src/services/proactivePlanner.ts', tmpDir, [
      ["'./agenda'", "'./agenda.mjs'"],
    ]);
    const httpStubPath = path.join(tmpDir, 'src/services/connectors/http-stub.mjs');
    await fs.mkdir(path.dirname(httpStubPath), { recursive: true });
    await fs.writeFile(httpStubPath, `export async function httpRequest() { return { ok: false, status: 0, text: '' }; }\n`, 'utf8');
    const providersStubPath = path.join(tmpDir, 'src/data/providers-stub.mjs');
    await fs.mkdir(path.dirname(providersStubPath), { recursive: true });
    await fs.writeFile(providersStubPath, `export function resolveActiveChatLlm() { return null; } export function normalizeChatCompletionsUrl(u) { return u; }\n`, 'utf8');
    const habitMinerPath = await transpileModule('src/services/habitMiner.ts', tmpDir, [
      ["'../bridge/ccaBridge'", "'../bridge/ccaBridge.mjs'"],
      ["'../data/providers'", "'../data/providers-stub.mjs'"],
      ["'./agenda'", "'./agenda.mjs'"],
      ["'./behaviorLog'", "'./behaviorLog.mjs'"],
      ["'./connectors/http'", "'./connectors/http-stub.mjs'"],
      ["'./memoryEngine'", "'./memoryEngine.mjs'"],
    ]);
    const weeklyReportStubPath = path.join(tmpDir, 'src/services/weeklyReport-stub.mjs');
    await fs.writeFile(
      weeklyReportStubPath,
      `export async function runWeeklyReportIfDue() { return { generated: false, title: '本周习惯与提醒小结', body: 'ok', stats: {} }; }\n`,
      'utf8'
    );
    const weeklyReportPath = await transpileModule('src/services/weeklyReport.ts', tmpDir, [
      ["'../data/personaSkill'", "'../data/personaSkill-stub.mjs'"],
      ["'../data/providers'", "'../data/providers-stub.mjs'"],
      ["'./behaviorLog'", "'./behaviorLog.mjs'"],
      ["'./connectors/http'", "'./connectors/http-stub.mjs'"],
      ["'./habitMiner'", "'./habitMiner.mjs'"],
      ["'./hub'", "'./hub-weekly-stub.mjs'"],
      ["'./memoryEngine'", "'./memoryEngine.mjs'"],
    ]);
    await fs.writeFile(path.join(tmpDir, 'src/data/personaSkill-stub.mjs'), `export const ZEST_VOICE_SKILL_PROMPT = '';\n`, 'utf8');
    await fs.writeFile(path.join(tmpDir, 'src/services/hub-weekly-stub.mjs'), `export function saveLatestBriefingLocal() {}\n`, 'utf8');
    const runnerStubPath = path.join(tmpDir, 'src/services/proactiveRunner-stub.mjs');
    await fs.writeFile(
      runnerStubPath,
      `export function getLastPlannedReminders() { return []; }
       export async function runProactivePlanner() { return { ok: true, agendaCount: 0, planned: [], usedLlm: 0, cooldownNotices: [] }; }\n`,
      'utf8'
    );

    const btPath = await transpileModule('src/services/builtinTools.ts', tmpDir, [
      ["'../bridge/ccaBridge'", "'../bridge/ccaBridge.mjs'"],
      ["'../data/defaults'", "'../data/defaults.mjs'"],
      ["'../agent/pluginVerifier'", "'../agent/pluginVerifier.mjs'"],
      ["'../plugins/runtime/capabilityBus'", "'../plugins/runtime/capabilityBus.mjs'"],
      ["'../plugins/runtime/telemetry'", "'../plugins/runtime/telemetry.mjs'"],
      ["'./actions'", "'./actions-bt-stub.mjs'"],
      ["'./approvalCards'", "'./approvalCards.mjs'"],
      ["'./agenda'", "'./agenda.mjs'"],
      ["'./behaviorLog'", "'./behaviorLog.mjs'"],
      ["'./habitMiner'", "'./habitMiner.mjs'"],
      ["'./weeklyReport'", "'./weeklyReport-stub.mjs'"],
      ["'./proactivePlanner'", "'./proactivePlanner.mjs'"],
      ["'./proactiveRunner'", "'./proactiveRunner-stub.mjs'"],
      ["'./connectors/linkReader'", "'./connectors/linkReader.mjs'"],
      ["'./connectors/webSearch'", "'./connectors/webSearch.mjs'"],
      ["'./hub'", "'./hub.mjs'"],
      ["'./ledger'", "'./ledger-bt-stub.mjs'"],
      ["'./memoryEngine'", "'./memoryEngine.mjs'"],
    ]);
    const bt = await import(pathToFileURL(btPath).href);
    const bTools = bt.getEnabledBuiltinTools([{ id: 'web-search', name: '联网搜索', category: '生活服务', access: 'auto', config: {} }]);
    assert.ok(bTools.length >= 28, `expected full builtin tool suite (>=28), got ${bTools.length}`);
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
      'zest_plugin_plan',
      'zest_plugin_patch',
      'zest_plugin_rollback',
    ]) {
      assert.ok(bTools.some((t) => t.toolName === reqTool), `missing builtin tool ${reqTool}`);
    }

    // Agent Harness tests: argRepair, pluginVerifier, toolRouter, traceStore
    const argRepairPath = await transpileModule('src/agent/argRepair.ts', tmpDir);
    const argRepair = await import(pathToFileURL(argRepairPath).href);
    const okArg = argRepair.parseToolCallArgs('zest_plugin_save', '{"id":"demo","name":"演示","html":"<div>\nhi</div>",}');
    assert.equal(okArg.ok, true);
    assert.equal(okArg.repaired, true);
    assert.equal(okArg.args.id, 'demo');
    const badArg = argRepair.parseToolCallArgs('zest_reminder_upsert', '{broken json');
    assert.equal(badArg.ok, false, 'invalid JSON must NEVER silently return {}');
    assert.ok(badArg.error);

    const verifier = await import(pathToFileURL(verifierPath).href);
    assert.equal(verifier.verifyPluginStatic('<div><script>window.cca.ui.toast("hi")</script></div>').ok, false);
    assert.equal(verifier.verifyPluginStatic('<div><script>localStorage.setItem("a","1")</script></div>').ok, false);
    assert.equal(verifier.verifyPluginStatic('<div><script>alert("hi")</script></div>').ok, false);
    assert.equal(verifier.verifyPluginStatic('<script src="https://cdn.example.com/x.js"></script><div>ok</div>').ok, false);
    assert.equal(verifier.verifyPluginStatic('<div><script>const x = {;</script></div>').ok, false);
    const cleanCheck = verifier.verifyPluginStatic('<style>body{padding:12px}</style><div>hi</div><script>async function init(){await window.cca.storage.get("k");window.cca.toast("ok");}init();</script>');
    assert.equal(cleanCheck.ok, true, `expected clean plugin to pass, got: ${cleanCheck.errors.join('; ')}`);

    const routerPath = await transpileModule('src/agent/toolRouter.ts', tmpDir, [
      ["'../services/builtinTools'", "'../services/builtinTools.mjs'"],
    ]);
    const router = await import(pathToFileURL(routerPath).href);
    assert.equal(router.classifyAgentMode('帮我做一个番茄钟小程序'), 'plugin_builder');
    assert.equal(router.classifyAgentMode('把拿快递提醒改成今晚十一点'), 'data_ops');
    assert.equal(router.classifyAgentMode('今天北京冷不冷'), 'chat');
    const pluginRouted = router.routeToolsForMode('plugin_builder', bTools);
    assert.ok(pluginRouted.length <= 16 && pluginRouted.some((t) => t.toolName === 'zest_plugin_patch'));
    assert.ok(pluginRouted.some((t) => t.toolName === 'zest_plugin_plan'));
    const chatRouted = router.routeToolsForMode('chat', bTools);
    assert.ok(chatRouted.length <= 16 && !chatRouted.some((t) => t.toolName === 'zest_plugin_save'));

    const tracePath = await transpileModule('src/agent/traceStore.ts', tmpDir);
    const traceMod = await import(pathToFileURL(tracePath).href);
    traceMod.clearAgentTraces();
    traceMod.saveAgentTrace({
      id: 'tr-test',
      startedAt: Date.now() - 1500,
      durationMs: 1500,
      model: 'deepseek-v4-pro',
      mode: 'plugin_builder',
      reasoningEffort: 'high',
      routedToolsCount: 14,
      rounds: 3,
      autoRepairs: 1,
      compactedChars: 420,
      ok: true,
      userPromptPreview: '做一个饮水打卡小程序',
      events: [{ at: Date.now(), kind: 'verify_pass', label: '通过沙箱自检' }],
    });
    const loadedTraces = traceMod.loadAgentTraces();
    assert.equal(loadedTraces.length, 1);
    assert.ok(traceMod.formatTraceForCopy(loadedTraces[0]).includes('deepseek-v4-pro'));

    // Verify additional core data/plugin tools exist
    for (const reqTool of [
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

    // =========================================================================
    // v1.2.1 End-to-End Tests: Unified Plugin Storage + Type Alignment + Bus + Compaction
    // =========================================================================
    localStorage.clear();
    const unifiedSecMatch = hubSrc.match(/function pluginStorePrefix[\s\S]*?(?=\nexport async function fetchEcosystem)/);
    assert.ok(unifiedSecMatch, 'unified plugin storage section must exist in hub.ts');
    const hubUnifiedPath = path.join(tmpDir, 'src/services/hub-unified.mjs');
    const hubUnifiedTranspiled = ts.transpileModule(
      `import { dispatchBusEvent } from '../plugins/runtime/capabilityBus.mjs';
       const KEYS = { plugins: 'xcc.local.plugins', pluginData: 'xcc.local.pluginData', pluginSnapshots: 'xcc.local.pluginSnapshots' };
       function readStore(k, f) { try { const r = localStorage.getItem(k); return r ? JSON.parse(r) : f; } catch { return f; } }
       function writeStore(k, v) { localStorage.setItem(k, JSON.stringify(v)); }
       export {
         getLocalPluginByIdSync,
         listLocalPluginsSync,
         upsertLocalPluginSync,
         rollbackLocalPluginSync,
         deleteRemotePlugin,
         sanitizePluginPermissions,
       } from './hub.mjs';
       export async function addShipment() { return { ok: true, item: { id: 's-1', trackingNo: 'T1' } }; }
       export async function completePlanByTitle() { return { ok: true }; }
       export async function completeReminder() { return { ok: true }; }
       export async function createPlan() { return { ok: true, item: { id: 'p-1', title: 'demo' } }; }
       export async function createReminder() { return { ok: true, item: { id: 'r-1' } }; }
       export async function createTask() { return { ok: true, item: { id: 't-1' } }; }
       export async function deletePlanByMatch() { return { ok: true }; }
       export async function deleteReminder() { return { ok: true }; }
       export async function emitEcosystemEvent(_s, p) { return { ok: true, event: p }; }
       export async function fetchPlans() { return { items: [], plans: [] }; }
       export async function fetchProactiveConfig() { return { config: {} }; }
       export async function fetchReminders() { return { items: [], reminders: [] }; }
       export async function fetchShipments() { return { items: [], shipments: [] }; }
       export async function fetchTasks() { return { items: [] }; }
       export async function markPickupCollectedHub() { return { ok: true }; }
       export async function saveBriefingConfig() { return { ok: true }; }
       export async function saveProactiveConfig() { return { ok: true }; }
       export async function updatePlan() { return { ok: true }; }
       export async function updateReminder() { return { ok: true }; }
       export async function upsertReminderByTitle() { return { ok: true, updated: false, item: { id: 'r-1', title: 'demo', dueAt: Date.now() } }; }
       ${unifiedSecMatch[0]}`,
      { compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 } }
    );
    await fs.writeFile(hubUnifiedPath, hubUnifiedTranspiled.outputText, 'utf8');
    const hubUnified = await import(pathToFileURL(hubUnifiedPath).href);

    const ledgerHostStub = path.join(tmpDir, 'src/services/ledger-host-stub.mjs');
    await fs.writeFile(
      ledgerHostStub,
      `export const LEDGER_CATEGORIES = ['餐饮'];
       export async function addLedgerEntry() { return { ok: true }; }
       export async function deleteLedgerEntry() { return true; }
       export function formatLedgerQueryForLlm() { return ''; }\n`,
      'utf8'
    );
    const openclawHostStub = path.join(tmpDir, 'src/services/openclaw-host-stub.mjs');
    await fs.writeFile(
      openclawHostStub,
      `export function parseCcaActions() { return { cleanText: '', actions: [] }; }
       export async function streamOpenClawChat() {}\n`,
      'utf8'
    );
    const hostPath = await transpileModule('src/plugins/runtime/host.ts', tmpDir, [
      ["'../../bridge/ccaBridge'", "'../../bridge/ccaBridge.mjs'"],
      ["'../../services/hub'", "'../../services/hub-unified.mjs'"],
      ["'../../services/agenda'", "'../../services/agenda.mjs'"],
      ["'../../services/actions'", "'../../services/actions-bt-stub.mjs'"],
      ["'../../services/ledger'", "'../../services/ledger-host-stub.mjs'"],
      ["'./capabilityBus'", "'./capabilityBus.mjs'"],
      ["'./telemetry'", "'./telemetry.mjs'"],
      ["'../../services/openclaw'", "'../../services/openclaw-host-stub.mjs'"],
    ]);
    const hostMod = await import(pathToFileURL(hostPath).href);

    const btUnifiedPath = path.join(tmpDir, 'src/services/builtinTools-unified.mjs');
    const btUnifiedSrc = (await fs.readFile(path.join(root, 'src/services/builtinTools.ts'), 'utf8'))
      .replaceAll("'../bridge/ccaBridge'", "'../bridge/ccaBridge.mjs'")
      .replaceAll("'../data/defaults'", "'../data/defaults.mjs'")
      .replaceAll("'../agent/pluginVerifier'", "'../agent/pluginVerifier.mjs'")
      .replaceAll("'../plugins/runtime/capabilityBus'", "'../plugins/runtime/capabilityBus.mjs'")
      .replaceAll("'../plugins/runtime/telemetry'", "'../plugins/runtime/telemetry.mjs'")
      .replaceAll("'./actions'", "'./actions-bt-stub.mjs'")
      .replaceAll("'./approvalCards'", "'./approvalCards.mjs'")
      .replaceAll("'./agenda'", "'./agenda.mjs'")
      .replaceAll("'./behaviorLog'", "'./behaviorLog.mjs'")
      .replaceAll("'./habitMiner'", "'./habitMiner.mjs'")
      .replaceAll("'./weeklyReport'", "'./weeklyReport-stub.mjs'")
      .replaceAll("'./proactivePlanner'", "'./proactivePlanner.mjs'")
      .replaceAll("'./proactiveRunner'", "'./proactiveRunner-stub.mjs'")
      .replaceAll("'./connectors/linkReader'", "'./connectors/linkReader.mjs'")
      .replaceAll("'./connectors/webSearch'", "'./connectors/webSearch.mjs'")
      .replaceAll("'./hub'", "'./hub-unified.mjs'")
      .replaceAll("'./ledger'", "'./ledger-bt-stub.mjs'")
      .replaceAll("'./memoryEngine'", "'./memoryEngine.mjs'");
    const btUnifiedTranspiled = ts.transpileModule(btUnifiedSrc, {
      compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022, esModuleInterop: true },
    });
    await fs.writeFile(btUnifiedPath, btUnifiedTranspiled.outputText, 'utf8');
    const btUnified = await import(pathToFileURL(btUnifiedPath).href);

    const mcpClientStub = path.join(tmpDir, 'src/services/mcpClient-stub.mjs');
    await fs.writeFile(mcpClientStub, `export async function callMcpTool() { return { ok: true, text: '' }; }\n`, 'utf8');
    const harnessPath = await transpileModule('src/agent/harness.ts', tmpDir, [
      ["'../services/approvalCards'", "'../services/approvalCards.mjs'"],
      ["'../services/builtinTools'", "'../services/builtinTools-unified.mjs'"],
      ["'../services/mcpClient'", "'../services/mcpClient-stub.mjs'"],
      ["'./argRepair'", "'./argRepair.mjs'"],
      ["'./toolRouter'", "'./toolRouter.mjs'"],
      ["'./traceStore'", "'./traceStore.mjs'"],
    ]);
    const harnessMod = await import(pathToFileURL(harnessPath).href);

    const zeroHubSettings = { hubUrl: '', token: '' };
    const zeroHubHostCtx = { settings: zeroHubSettings, events: [], onToast: () => {} };
    const zeroHubBtCtx = { settings: zeroHubSettings };
    const uTools = btUnified.getEnabledBuiltinTools([]);
    const toolGet = uTools.find((t) => t.toolName === 'zest_plugin_get');
    const toolDataGet = uTools.find((t) => t.toolName === 'zest_plugin_data_get');
    const toolDataSet = uTools.find((t) => t.toolName === 'zest_plugin_data_set');

    const dayPlannerPlugin = {
      id: 'day-planner',
      name: '一日编排',
      description: '时间轴',
      version: '1.0.0',
      placement: 'page',
      permissions: ['notify', 'reminders'],
      approvedPermissions: ['notify', 'reminders'],
      status: 'active',
      author: 'Zest',
      updatedAt: Date.now(),
      html: '<script>async function load(){ const raw = await window.cca.storage.get("day_plan_2026-12-28"); return JSON.parse(raw || "[]"); } async function save(v){ await window.cca.storage.set("day_plan_2026-12-28", JSON.stringify(v)); }</script>',
    };
    const nativePlugin = {
      id: 'native-notes',
      name: '原生数组插件',
      description: 'native',
      version: '1.0.0',
      placement: 'page',
      permissions: ['notify'],
      approvedPermissions: ['notify'],
      status: 'active',
      author: 'Zest',
      updatedAt: Date.now(),
      html: '<script>async function load(){ const raw = await window.cca.storage.get("items"); return Array.isArray(raw) ? raw : []; }</script>',
    };
    hubUnified.upsertLocalPluginSync(dayPlannerPlugin);
    hubUnified.upsertLocalPluginSync(nativePlugin);

    // 1. Bus event emitted on LLM write
    const dataChangedEvents = [];
    const unsubDataBus = bus.subscribeBusEvent('plugin.data.changed', (ev) => dataChangedEvents.push(ev));

    // 2. Zero-Hub LLM -> Plugin (with JSON-string auto-alignment for JSON.parse plugin!)
    const dayItems = [
      { id: 'p1', s: '07:40', e: '08:00', title: '起床洗漱', done: true },
      { id: 'p2', s: '09:00', e: '11:30', title: '自习', done: false },
    ];
    const llmWriteRes = await btUnified.executeBuiltinTool(
      toolDataSet,
      { id: 'day-planner', key: 'day_plan_2026-12-28', value: dayItems },
      zeroHubBtCtx
    );
    assert.equal(llmWriteRes.ok, true);
    assert.ok(llmWriteRes.text.includes('json-string(array)'), `expected auto-serialized json-string(array), got: ${llmWriteRes.text}`);
    assert.ok(llmWriteRes.text.includes('已自动序列化'), 'should explain auto-serialization to LLM');

    const pluginReadStr = await hostMod.handlePluginCall(
      dayPlannerPlugin,
      'storage.get',
      { key: 'day_plan_2026-12-28' },
      zeroHubHostCtx
    );
    assert.equal(typeof pluginReadStr, 'string', 'day-planner expects JSON string');
    assert.deepEqual(JSON.parse(pluginReadStr), dayItems, 'plugin JSON.parse(storage.get) must match LLM write');
    const pluginReadAll = await hostMod.handlePluginCall(dayPlannerPlugin, 'storage.getAll', {}, zeroHubHostCtx);
    assert.deepEqual(JSON.parse(pluginReadAll['day_plan_2026-12-28']), dayItems);

    assert.equal(dataChangedEvents.length, 1);
    assert.equal(dataChangedEvents[0].source, 'llm');
    assert.equal(dataChangedEvents[0].payload.pluginId, 'day-planner');
    unsubDataBus();

    // Native-array plugin keeps raw array
    const nativeWriteRes = await btUnified.executeBuiltinTool(
      toolDataSet,
      { id: 'native-notes', key: 'items', value: [{ t: 'A' }] },
      zeroHubBtCtx
    );
    assert.equal(nativeWriteRes.ok, true);
    assert.ok(nativeWriteRes.text.includes('类型：array'));
    const nativeGot = await hostMod.handlePluginCall(nativePlugin, 'storage.get', { key: 'items' }, zeroHubHostCtx);
    assert.ok(Array.isArray(nativeGot));
    assert.deepEqual(nativeGot, [{ t: 'A' }]);

    // zest_plugin_get includes storageTypes
    const pGetRes = await btUnified.executeBuiltinTool(toolGet, { id: 'day-planner' }, zeroHubBtCtx);
    const pGetJson = JSON.parse(pGetRes.text);
    assert.equal(pGetJson.storageTypes['day_plan_2026-12-28'], 'json-string(array)');

    // 3. Zero-Hub Plugin -> LLM
    await hostMod.handlePluginCall(
      dayPlannerPlugin,
      'storage.set',
      { key: 'user_note', value: { text: 'ok' } },
      zeroHubHostCtx
    );
    const llmReadBack = await btUnified.executeBuiltinTool(
      toolDataGet,
      { id: 'day-planner', key: 'user_note' },
      zeroHubBtCtx
    );
    assert.deepEqual(JSON.parse(llmReadBack.text), { text: 'ok' });

    // 4. Remove synchronization (both directions clear BOTH buckets)
    await hostMod.handlePluginCall(dayPlannerPlugin, 'storage.remove', { key: 'user_note' }, zeroHubHostCtx);
    assert.equal(localStorage.getItem('cca.pluginstore.day-planner.user_note'), null);
    assert.equal(JSON.parse(localStorage.getItem('xcc.local.pluginData'))['day-planner'].user_note, undefined);

    await btUnified.executeBuiltinTool(
      toolDataSet,
      { id: 'day-planner', key: 'day_plan_2026-12-28', remove: true },
      zeroHubBtCtx
    );
    assert.equal(localStorage.getItem('cca.pluginstore.day-planner.day_plan_2026-12-28'), null);
    assert.equal(JSON.parse(localStorage.getItem('xcc.local.pluginData'))['day-planner']['day_plan_2026-12-28'], undefined);

    // 5. Pre-v1.2.1 split-bucket migration (hub-only -> plugin, prefix-only -> LLM)
    localStorage.setItem(
      'xcc.local.pluginData',
      JSON.stringify({ 'day-planner': { legacy_hub_key: [{ id: 'old1' }] } })
    );
    assert.equal(localStorage.getItem('cca.pluginstore.day-planner.legacy_hub_key'), null);
    const migratedHubVal = await hostMod.handlePluginCall(
      dayPlannerPlugin,
      'storage.get',
      { key: 'legacy_hub_key' },
      zeroHubHostCtx
    );
    assert.deepEqual(migratedHubVal, [{ id: 'old1' }]);
    assert.deepEqual(JSON.parse(localStorage.getItem('cca.pluginstore.day-planner.legacy_hub_key')), [{ id: 'old1' }]);

    localStorage.setItem('cca.pluginstore.other-plugin.k1', JSON.stringify({ from: 'prefix' }));
    const migratedPrefixRes = await btUnified.executeBuiltinTool(
      toolDataGet,
      { id: 'other-plugin', key: 'k1' },
      zeroHubBtCtx
    );
    assert.deepEqual(JSON.parse(migratedPrefixRes.text), { from: 'prefix' });
    assert.deepEqual(JSON.parse(localStorage.getItem('xcc.local.pluginData'))['other-plugin'].k1, { from: 'prefix' });

    // 6. compactApiMessages must NOT prematurely fold the sole/latest zest_plugin_get result
    const bigHtml = '<div>' + 'x'.repeat(2000) + '</div>';
    const singleGetMsgs = [
      { role: 'system', content: 'sys' },
      { role: 'user', content: '录入行程' },
      {
        role: 'assistant',
        content: null,
        tool_calls: [{ id: 'c1', type: 'function', function: { name: 'zest_plugin_get', arguments: '{"id":"day-planner"}' } }],
      },
      { role: 'tool', tool_call_id: 'c1', content: bigHtml },
      { role: 'assistant', content: null, tool_calls: [{ id: 'c2', type: 'function', function: { name: 'zest_plugin_data_set', arguments: '{}' } }] },
      { role: 'tool', tool_call_id: 'c2', content: 'ok' },
      { role: 'assistant', content: 'checking' },
      { role: 'user', content: 'continue' },
    ];
    const notFolded = harnessMod.compactApiMessages(singleGetMsgs, 3);
    assert.equal(notFolded.savedChars, 0, 'latest sole zest_plugin_get under 32k chars must NOT be folded');

    const supersededMsgs = [
      ...singleGetMsgs,
      {
        role: 'assistant',
        content: null,
        tool_calls: [{ id: 'c3', type: 'function', function: { name: 'zest_plugin_get', arguments: '{"id":"day-planner"}' } }],
      },
      { role: 'tool', tool_call_id: 'c3', content: bigHtml },
    ];
    const folded = harnessMod.compactApiMessages(supersededMsgs, 4);
    assert.ok(folded.savedChars > 1000, 'superseded older zest_plugin_get MUST be folded');

    // =========================================================================
    // v1.2.2 Tests: Telemetry + Zest UI Kit + Dry-Run Responder + 390px Layout Audit + zest_plugin_inspect
    // =========================================================================
    const telemetryMod = await import(pathToFileURL(telemetryPath).href);
    telemetryMod.clearPluginTelemetry();
    telemetryMod.recordPluginOpened('day-planner');
    telemetryMod.recordPluginStorageRead('day-planner', 'day_plan_2026-12-28', true);
    telemetryMod.recordPluginStorageRead('day-planner', 'missing_key', false);
    telemetryMod.recordPluginStorageRead('day-planner', 'day_plan_2026-12-28', true); // dedupe check
    telemetryMod.recordPluginRuntimeError('day-planner', 'SyntaxError: Unexpected token');
    telemetryMod.recordPluginRuntimeError('day-planner', 'SyntaxError: Unexpected token'); // dedupe consecutive
    const tel = telemetryMod.getPluginTelemetry('day-planner');
    assert.ok(tel && tel.lastOpenedAt > 0);
    assert.equal(tel.storageReads.length, 2, 'telemetry storageReads must dedupe by key');
    assert.equal(tel.storageReads[0].key, 'day_plan_2026-12-28');
    assert.equal(tel.storageReads[0].found, true);
    assert.equal(tel.storageReads[1].found, false);
    assert.equal(tel.recentErrors.length, 1, 'consecutive identical errors must dedupe');

    // zest_plugin_get exposes runtimeTelemetry
    const pGetWithTel = await btUnified.executeBuiltinTool(toolGet, { id: 'day-planner' }, zeroHubBtCtx);
    const pGetWithTelJson = JSON.parse(pGetWithTel.text);
    assert.ok(pGetWithTelJson.runtimeTelemetry, 'zest_plugin_get must include runtimeTelemetry');
    assert.equal(pGetWithTelJson.runtimeTelemetry.storageReads.length, 2);

    // host.ts storage.get records telemetry automatically
    telemetryMod.clearPluginTelemetry('native-notes');
    await hostMod.handlePluginCall(nativePlugin, 'storage.get', { key: 'items' }, zeroHubHostCtx);
    await hostMod.handlePluginCall(nativePlugin, 'storage.get', { key: 'nonexistent' }, zeroHubHostCtx);
    const nativeTel = telemetryMod.getPluginTelemetry('native-notes');
    assert.equal(nativeTel.storageReads.find((r) => r.key === 'items')?.found, true);
    assert.equal(nativeTel.storageReads.find((r) => r.key === 'nonexistent')?.found, false);

    // buildSrcdoc.ts includes Zest UI Kit classes and upgraded probe metrics
    const buildSrcdocMod = await import(pathToFileURL(buildSrcdocPath).href);
    for (const cls of ['.z-page', '.z-card', '.z-hero', '.z-btn-primary', '.z-tabs', '.z-input', '.z-empty', '.z-num', '.z-check']) {
      assert.ok(buildSrcdocMod.ZEST_UI_KIT_CSS.includes(cls), `ZEST_UI_KIT_CSS missing ${cls}`);
    }
    const probeSrcDoc = buildSrcdocMod.buildPluginSrcdoc(dayPlannerPlugin, 'dark', 'page', {
      verifyProbe: true,
      clickButtons: false,
    });
    assert.ok(probeSrcDoc.includes('.z-card'), 'srcDoc must inject Zest UI Kit');
    assert.ok(probeSrcDoc.includes('visibleTextPreview'), 'probe must report visibleTextPreview');
    assert.ok(probeSrcDoc.includes('overflowPx'), 'probe must report overflowPx');
    assert.ok(probeSrcDoc.includes('tinyButtons'), 'probe must report tinyButtons');
    assert.ok(probeSrcDoc.includes('lowContrastSamples'), 'probe must report lowContrastSamples');
    assert.ok(probeSrcDoc.includes('var SHOULD_CLICK = false;'), 'clickButtons:false must disable clicks');

    // Validate probe script parses as valid JS
    const probeScriptRaw = buildSrcdocMod.buildVerifyProbeScript(false).replace(/<\/?script>/g, '');
    assert.doesNotThrow(() => new Function(probeScriptRaw), 'verify probe script must be valid JS');

    // createDryRunHostResponder: read-only real data + strict side-effect firewall
    const initialSnap = { day_plan: [{ title: '药理学' }] };
    const responder = verifier.createDryRunHostResponder(initialSnap);
    assert.deepEqual(responder.handle('storage.get', { key: 'day_plan' }), [{ title: '药理学' }]);
    assert.equal(responder.handle('storage.get', { key: 'wrong_key' }), null);
    assert.deepEqual(responder.handle('storage.getAll', {}), initialSnap);
    assert.equal(responder.handle('storage.set', { key: 'day_plan', value: [] }).dryRun, true);
    assert.equal(responder.handle('notify', { title: 'hi' }).dryRun, true);
    assert.equal(responder.handle('alarm.set', { hour: 8 }).dryRun, true);
    assert.equal(responder.handle('ledger.add', { amount: 99 }).dryRun, true);
    assert.equal(responder.handle('ask', { prompt: 'hi' }), '');
    assert.deepEqual(initialSnap.day_plan, [{ title: '药理学' }], 'dry-run MUST NOT mutate initialStorage');
    assert.ok(responder.getStorageReads().some((r) => r.key === 'day_plan' && r.found === true));
    assert.ok(responder.getStorageReads().some((r) => r.key === 'wrong_key' && r.found === false));
    for (const blockedName of ['storage.set', 'notify', 'alarm.set', 'ledger.add', 'ask']) {
      assert.ok(responder.getBlockedCalls().includes(blockedName), `dry-run must record blocked ${blockedName}`);
    }

    // computeLayoutAuditFindings: clean, blank, severe overflow, warnings
    const cleanAudit = verifier.computeLayoutAuditFindings({
      hasContent: true, textLen: 120, visibleTextPreview: '今日安排 3 项', interactiveCount: 4, overflowPx: 0,
      clippedLabels: [], tinyButtons: [], overlappingCount: 0, lowContrastSamples: [],
    });
    assert.equal(cleanAudit.errors.length, 0);
    assert.equal(cleanAudit.warnings.length, 0);

    const blankAudit = verifier.computeLayoutAuditFindings({ hasContent: false });
    assert.ok(blankAudit.errors.some((e) => e.includes('空白')));

    const severeOverflow = verifier.computeLayoutAuditFindings({ hasContent: true, overflowPx: 48 });
    assert.ok(severeOverflow.errors.some((e) => e.includes('48px')));

    const polishWarnings = verifier.computeLayoutAuditFindings({
      hasContent: true,
      overflowPx: 10,
      clippedLabels: ['长标题'],
      tinyButtons: ['关闭'],
      overlappingCount: 2,
      lowContrastSamples: ['隐身字'],
    });
    assert.equal(polishWarnings.errors.length, 0);
    assert.equal(polishWarnings.warnings.length, 5, 'all 5 polish warning types must be reported');

    // formatRenderSummaryForLlm
    const summaryText = verifier.formatRenderSummaryForLlm({
      ok: true,
      stage: 'sandbox',
      errors: [],
      warnings: ['存在轻微横向溢出（10px），建议检查容器宽度与 padding。'],
      renderSummary: {
        visibleTextPreview: '09:00 自习：药理学',
        textLen: 12,
        interactiveCount: 2,
        storageKeysRead: [{ key: 'day_plan_2026-12-28', found: true }, { key: 'old_k', found: false }],
        blockedSideEffects: [],
        overflowPx: 10,
        clippedLabels: [],
        tinyButtons: [],
        overlappingCount: 0,
        lowContrastSamples: [],
      },
    });
    assert.ok(summaryText.includes('day_plan_2026-12-28(命中)'));
    assert.ok(summaryText.includes('old_k(未命中)'));
    assert.ok(summaryText.includes('09:00 自习：药理学'));
    assert.ok(summaryText.includes('轻微横向溢出'));

    // zest_plugin_inspect registered & routed in plugin_builder mode
    assert.ok(uTools.some((t) => t.toolName === 'zest_plugin_inspect'), 'zest_plugin_inspect must be registered');
    const pluginRoutedWithInspect = router.routeToolsForMode('plugin_builder', uTools);
    assert.ok(pluginRoutedWithInspect.some((t) => t.toolName === 'zest_plugin_inspect'), 'plugin_builder must include zest_plugin_inspect');

    // =========================================================================
    // Proactive Reminders 2.0 (P1): Agenda + Planner + SDK Permission + Tools
    // =========================================================================
    localStorage.clear();
    const agendaMod = await import(pathToFileURL(agendaPath).href);
    const plannerMod = await import(pathToFileURL(plannerPath).href);

    // 1. 'agenda' is a valid low-risk permission
    assert.deepEqual(hubPlugins.sanitizePluginPermissions(['agenda']), ['agenda']);

    // Use a fixed base time at 08:00 local time on 2026-12-28
    const baseNow = new Date(2026, 11, 28, 8, 0, 0, 0).getTime();
    const todayKey = '2026-12-28';
    const mkTime = (h, m) => new Date(2026, 11, 28, h, m, 0, 0).getTime();

    // 2. publishAgenda with HH:MM, ISO, bring, location, done filtering
    const pubRes = agendaMod.publishAgenda(
      'plugin:day-planner',
      [
        { title: '午饭', startTime: '11:30', note: '吃完回宿舍眯20分钟' },
        { title: '分子病毒学实验', startTime: '13:30', location: '1215', bring: ['白大褂', '校园卡'] },
        { title: '已完成晨跑', startTime: '07:00', done: true },
        { title: '取快递', startTime: '2026-12-28T16:15:00+08:00', location: '东二门' },
      ],
      { source: 'plugin', label: '一日编排', now: baseNow }
    );
    assert.equal(pubRes.accepted, 3, 'done item must be filtered out');
    assert.equal(pubRes.rejected, 1);

    // 3. extractTimelineFromPluginData heuristic on legacy plugin storage
    const legacyItems = agendaMod.extractTimelineFromPluginData(
      'old-planner',
      '旧编排',
      {
        settings: [{ title: '忽略设置', start: '09:00' }],
        config: [{ title: '忽略配置', start: '10:00' }],
        schedule: JSON.stringify([
          { title: '药理复习', start: '19:00', end: '21:00' },
          { title: '洗漱睡觉', time: '23:00' },
        ]),
        byDate: {
          [todayKey]: [{ name: '组会', startTime: '14:00', room: 'A302' }],
          '2025-01-01': [{ name: '陈年旧事', startTime: '10:00' }],
        },
      },
      baseNow
    );
    assert.ok(legacyItems.some((i) => i.title === '药理复习'));
    assert.ok(legacyItems.some((i) => i.title === '洗漱睡觉'));
    assert.ok(legacyItems.some((i) => i.title === '组会' && i.location === 'A302'));
    assert.ok(!legacyItems.some((i) => i.title.includes('忽略')));
    assert.ok(!legacyItems.some((i) => i.title === '陈年旧事'));

    // 4. parsePlanTimeframe
    const tfToday18 = agendaMod.parsePlanTimeframe('今天 18:00', baseNow);
    assert.equal(tfToday18, mkTime(18, 0));
    const tfTomorrowAm = agendaMod.parsePlanTimeframe('明天上午', baseNow);
    assert.equal(tfTomorrowAm, new Date(2026, 11, 29, 9, 0, 0, 0).getTime());
    const tfTonight = agendaMod.parsePlanTimeframe('今晚', baseNow);
    assert.equal(tfTonight, mkTime(20, 0));

    // 5. collectAgenda dedupe + skip heuristic for already-published plugin
    const collected = agendaMod.collectAgenda({
      now: baseNow,
      plugins: [
        {
          id: 'day-planner',
          name: '一日编排',
          data: { list: [{ title: '启发式重复项', startTime: '10:30' }] },
        },
        {
          id: 'old-planner',
          name: '旧编排',
          data: { list: [{ title: '药理复习', startTime: '19:00' }] },
        },
      ],
      calendarEvents: [
        { id: 'c1', title: '分子病毒学实验', startMs: mkTime(13, 30), endMs: mkTime(15, 30), location: '实验楼1215' },
      ],
      plans: [
        { id: 'pl1', title: '取快递', timeframe: '今天 16:20', note: '顺丰取件码6759', status: 'active', source: 'chat', createdAt: baseNow, updatedAt: baseNow },
      ],
    });
    assert.ok(!collected.some((i) => i.title === '启发式重复项'), 'published plugin must not be heuristically double-scanned');
    const labItem = collected.find((i) => i.title.includes('分子病毒学实验'));
    assert.ok(labItem && labItem.bring?.includes('白大褂'), 'deduped item keeps richer fields');
    const parcelItem = collected.find((i) => i.title === '取快递');
    assert.ok(parcelItem && parcelItem.location === '东二门' && parcelItem.note?.includes('6759'), 'dedupe merges location and note');

    // 6. proactivePlanner leadMinutesFor
    const cfg = { ...plannerMod.DEFAULT_AUTO_REMIND_CONFIG };
    assert.equal(plannerMod.leadMinutesFor({ id: '1', source: 'plan', title: '交报告', startAt: mkTime(20, 0), kind: 'deadline' }, cfg), 120);
    assert.equal(plannerMod.leadMinutesFor({ id: '2', source: 'plugin', title: '实验', startAt: mkTime(13, 30), kind: 'event', location: '1215' }, cfg), 15);
    assert.equal(plannerMod.leadMinutesFor({ id: '3', source: 'plugin', title: '午饭', startAt: mkTime(11, 30), kind: 'event' }, cfg), 10);

    // 7. buildReminderTriggers: mute, manual dup, quiet hours, 15m merge, rate limits, urgent bypass
    const triggers = plannerMod.buildReminderTriggers(
      [
        { id: 'm1', source: 'plugin', title: '喝水打卡', startAt: mkTime(9, 0), kind: 'event' },
        { id: 'd1', source: 'plugin', title: '午饭', startAt: mkTime(11, 30), kind: 'event' },
        { id: 'g1', source: 'plugin', title: '出门去A', startAt: mkTime(10, 0), kind: 'event' },
        { id: 'g2', source: 'plugin', title: '签到B', startAt: mkTime(10, 10), kind: 'event' },
        { id: 'r1', source: 'plugin', title: '看文献', startAt: mkTime(13, 0), kind: 'event' },
        { id: 'r2', source: 'plugin', title: '写笔记', startAt: mkTime(13, 25), kind: 'event' },
        { id: 'r3', source: 'plugin', title: '整理数据', startAt: mkTime(13, 45), kind: 'event' },
        { id: 'u1', source: 'plan', title: '紧急提交报告', startAt: mkTime(13, 50), kind: 'deadline', priority: 'high' },
        { id: 'q1', source: 'plugin', title: '夜宵', startAt: new Date(2026, 11, 28, 23, 50, 0, 0).getTime(), kind: 'event' },
        { id: 'qu', source: 'plan', title: '零点截止作业', startAt: new Date(2026, 11, 29, 0, 30, 0, 0).getTime(), kind: 'deadline', priority: 'high' },
      ],
      { ...cfg, mutedKeywords: ['喝水'], maxPerHour: 2, maxPerDay: 12, mergeWindowMinutes: 15 },
      {
        now: baseNow,
        existing: [{ id: 'manual-1', title: '吃午饭', dueAt: mkTime(11, 35), status: 'active' }],
        quiet: { enabled: true, start: '23:30', end: '07:00' },
      }
    );
    assert.ok(!triggers.some((t) => t.items.some((i) => i.title.includes('喝水'))), 'muted keyword must be skipped');
    assert.ok(!triggers.some((t) => t.items.some((i) => i.title === '午饭')), 'manual duplicate must be skipped');
    const mergedTrigger = triggers.find((t) => t.items.some((i) => i.title === '出门去A'));
    assert.ok(mergedTrigger && mergedTrigger.items.length === 2, 'items within 15m must merge');
    const nonUrgent13 = triggers.filter((t) => !t.urgent && t.fireAt >= mkTime(12, 40) && t.fireAt <= mkTime(14, 0));
    assert.equal(nonUrgent13.length, 2, 'maxPerHour=2 must cap non-urgent triggers');
    assert.ok(triggers.some((t) => t.items.some((i) => i.title === '整理数据')), 'overflow non-urgent item must be merged into previous trigger');
    assert.ok(triggers.some((t) => t.urgent && t.items.some((i) => i.title === '紧急提交报告')), 'urgent trigger bypasses hourly limit');
    assert.ok(!triggers.some((t) => t.items.some((i) => i.title === '夜宵')), 'non-urgent trigger in quiet hours must be dropped');
    assert.ok(triggers.some((t) => t.items.some((i) => i.title === '零点截止作业')), 'urgent/deadline bypasses quiet hours');

    // 8. templateTriggerCopy
    const singleCopy = plannerMod.templateTriggerCopy(
      {
        key: 'k1',
        fireAt: mkTime(16, 0),
        urgent: false,
        items: [{ id: 'p1', source: 'plugin', title: '取快递', startAt: mkTime(16, 15), kind: 'event', location: '东二门', bring: ['手机'] }],
      },
      { pickupHints: ['顺丰取件码 6759'] }
    );
    assert.ok(singleCopy.title.includes('取快递'));
    assert.ok(singleCopy.body.includes('东二门') && singleCopy.body.includes('手机') && singleCopy.body.includes('6759'));

    const multiCopy = plannerMod.templateTriggerCopy(mergedTrigger);
    assert.ok(multiCopy.title.includes('出门去A') && multiCopy.title.includes('签到B'));

    // 9. Tools registered, routed, and dry-run verifier handles agenda.*
    for (const toolName of ['zest_agenda_today', 'zest_agenda_publish', 'zest_proactive_tune']) {
      assert.ok(uTools.some((t) => t.toolName === toolName), `${toolName} must be registered`);
    }
    const chatRoutedAgenda = router.routeToolsForMode('chat', uTools);
    assert.ok(chatRoutedAgenda.some((t) => t.toolName === 'zest_agenda_today'));
    assert.ok(chatRoutedAgenda.some((t) => t.toolName === 'zest_proactive_tune'));
    const dataOpsMode = router.classifyAgentMode('看看我的今日安排并少提醒点喝水');
    assert.equal(dataOpsMode, 'data_ops');
    const dataOpsRouted = router.routeToolsForMode(dataOpsMode, uTools);
    assert.ok(dataOpsRouted.some((t) => t.toolName === 'zest_agenda_publish'));
    assert.ok(router.routeToolsForMode('plugin_builder', uTools).some((t) => t.toolName === 'zest_agenda_today'));

    const dryRun = verifier.createDryRunHostResponder({});
    assert.deepEqual(dryRun.handle('agenda.list'), []);
    assert.equal(dryRun.handle('agenda.publish', { items: [] }).dryRun, true);
    assert.equal(dryRun.handle('agenda.clear').dryRun, true);
    assert.ok(dryRun.getBlockedCalls().includes('agenda.publish'));
    assert.ok(dryRun.getBlockedCalls().includes('agenda.clear'));

    // =========================================================================
    // Proactive Reminders 2.0 (P2-P4): BehaviorLog, Habits, Phase Check, Report
    // =========================================================================
    localStorage.clear();
    const behMod = await import(pathToFileURL(behaviorLogPath).href);
    const habitMod = await import(pathToFileURL(habitMinerPath).href);
    const weeklyMod = await import(pathToFileURL(weeklyReportPath).href);

    // 10. normalizeTopic strips reminder/phase prefixes cleanly
    assert.equal(behMod.normalizeTopic('10 分钟后：喝水'), '喝水');
    assert.equal(behMod.normalizeTopic('上一段「药理复习」做完了吗？'), '药理复习');
    assert.equal(behMod.normalizeTopic('提醒：13:20 出门去实验室'), '出门去实验室');

    // 11. recordBehaviorEvent dedupe & computeLeadAdjustment & cooldown & tone
    const tBase = new Date(2026, 11, 28, 12, 0, 0, 0).getTime();
    assert.ok(behMod.recordBehaviorEvent({ type: 'reminder_snooze', title: '午睡', at: tBase - 3 * 86400_000 }));
    assert.equal(behMod.recordBehaviorEvent({ type: 'reminder_snooze', title: '午睡', at: tBase - 3 * 86400_000 + 20_000 }), null, '60s dedupe');
    behMod.recordBehaviorEvent({ type: 'reminder_snooze', title: '午睡', at: tBase - 2 * 86400_000 });
    behMod.recordBehaviorEvent({ type: 'reminder_snooze', title: '午睡', at: tBase - 1 * 86400_000 });
    assert.equal(behMod.computeLeadAdjustment('午睡', behMod.getBehaviorEvents(14, tBase), tBase), -15);

    // 3 consecutive dismisses -> cooldown; 1 done resets
    behMod.recordBehaviorEvent({ type: 'reminder_dismiss', title: '拉伸运动', at: tBase - 3000_000 });
    behMod.recordBehaviorEvent({ type: 'reminder_dismiss', title: '拉伸运动', at: tBase - 2000_000 });
    behMod.recordBehaviorEvent({ type: 'reminder_dismiss', title: '拉伸运动', at: tBase - 1000_000 });
    assert.deepEqual(behMod.getConsecutiveDismissTopics(behMod.getBehaviorEvents(14, tBase), tBase), ['拉伸运动']);
    assert.deepEqual(behMod.consumeNewCooldownNotices(['拉伸运动'], tBase), ['拉伸运动']);
    assert.deepEqual(behMod.consumeNewCooldownNotices(['拉伸运动'], tBase + 1000), [], 'notice fires once per 7 days');
    behMod.recordBehaviorEvent({ type: 'reminder_done', title: '拉伸运动', at: tBase });
    assert.deepEqual(behMod.getConsecutiveDismissTopics(behMod.getBehaviorEvents(14, tBase), tBase + 1000), []);

    // tone state: recent snoozes -> procrastinating
    behMod.recordBehaviorEvent({ type: 'reminder_snooze', title: '写报告', at: tBase - 30 * 60_000 });
    behMod.recordBehaviorEvent({ type: 'reminder_snooze', title: '写报告', at: tBase - 10 * 60_000 });
    assert.equal(behMod.computeUserToneState('写报告', behMod.getBehaviorEvents(14, tBase), tBase), 'procrastinating');

    // 12. phaseShift + phaseCheck + leadAdjustments + autoCooldownTopics + rain hint
    const shift = behMod.applyPhaseShift(mkTime(13, 0), 15, '实验准备', mkTime(12, 30));
    assert.equal(shift.shiftMinutes, 15);
    const p2Triggers = plannerMod.buildReminderTriggers(
      [
        { id: 'ph1', source: 'plugin', title: '药理复习', startAt: mkTime(13, 0), endAt: mkTime(14, 0), kind: 'event' },
        { id: 'ph2', source: 'plugin', title: '实验课', startAt: mkTime(14, 20), kind: 'event', location: '1215' },
        { id: 'cd1', source: 'plugin', title: '拉伸运动', startAt: mkTime(15, 0), kind: 'event' },
        { id: 'dl1', source: 'plan', title: '交报告', startAt: mkTime(20, 0), kind: 'deadline', priority: 'high' },
      ],
      cfg,
      {
        now: mkTime(12, 0),
        autoCooldownTopics: ['拉伸运动'],
        leadAdjustments: { 药理复习: -5 },
        phaseShift: { afterMs: mkTime(13, 0), shiftMinutes: 15 },
        normalizeTopicFn: behMod.normalizeTopic,
      }
    );
    assert.ok(!p2Triggers.some((t) => t.items.some((i) => i.title === '拉伸运动')), 'cooldown topic must be skipped');
    const shiftedStart = p2Triggers.find((t) => !t.isPhaseCheck && t.items[0].title === '药理复习');
    // 13:00 + 15m shift = 13:15; lead 10 - 5 = 5m -> fireAt 13:10
    assert.equal(shiftedStart.fireAt, mkTime(13, 10));
    const dlTrigger = p2Triggers.find((t) => t.items[0].title === '交报告');
    // deadline is NOT shifted by phaseShift (20:00 - 120m = 18:00)
    assert.equal(dlTrigger.fireAt, mkTime(18, 0));
    const phaseCheck = p2Triggers.find((t) => t.isPhaseCheck);
    assert.ok(phaseCheck && phaseCheck.key.startsWith('phase-'));
    // 14:00 + 15m shift = 14:15
    assert.equal(phaseCheck.fireAt, mkTime(14, 15));
    const phaseCopy = plannerMod.templateTriggerCopy(phaseCheck);
    assert.ok(phaseCopy.title.includes('药理复习') && phaseCopy.body.includes('顺延15分'));
    const rainCopy = plannerMod.templateTriggerCopy(
      { key: 'rk', fireAt: mkTime(14, 20), urgent: false, items: [{ id: 'x', source: 'plugin', title: '实验课', startAt: mkTime(14, 35), kind: 'event', location: '1215' }] },
      { weatherRain: true }
    );
    assert.ok(rainCopy.body.includes('带伞'));

    // 13. habitMiner: cluster >= 3 distinct weekday days within ±30m, skip existing, materialize
    const mon = new Date(2026, 11, 21, 13, 20, 0, 0).getTime(); // Monday
    const mineEvents = [
      { id: 'h1', type: 'agenda_event', at: mon, minuteOfDay: 13 * 60 + 20, dayOfWeek: 1, title: '去实验室', topic: '去实验室' },
      { id: 'h2', type: 'agenda_event', at: mon + 86400_000, minuteOfDay: 13 * 60 + 30, dayOfWeek: 2, title: '去实验室', topic: '去实验室' },
      { id: 'h3', type: 'agenda_event', at: mon + 2 * 86400_000, minuteOfDay: 13 * 60 + 10, dayOfWeek: 3, title: '去实验室', topic: '去实验室' },
      { id: 'h4', type: 'agenda_event', at: mon + 3 * 86400_000, minuteOfDay: 13 * 60 + 22, dayOfWeek: 4, title: '去实验室', topic: '去实验室' },
      { id: 's1', type: 'agenda_event', at: mon, minuteOfDay: 9 * 60, dayOfWeek: 1, title: '偶尔的事', topic: '偶尔的事' },
    ];
    const cands = habitMod.mineHabitCandidates(mineEvents, [], mon + 4 * 86400_000);
    assert.equal(cands.length, 1);
    assert.equal(cands[0].topic, '去实验室');
    assert.equal(cands[0].repeat, 'weekdays');
    assert.equal(cands[0].distinctDays, 4);
    const matItems = habitMod.buildHabitAgendaInputs(
      [{ id: 'hr1', title: '去实验室', topic: '去实验室', time: '13:20', repeat: 'weekdays', leadMinutes: 15, status: 'confirmed', confidence: 0.9, occurrences: 4, createdAt: mon, updatedAt: mon }],
      mon
    );
    assert.equal(matItems.length, 2, 'Monday + Tuesday should materialize');
    const satMat = habitMod.buildHabitAgendaInputs(
      [{ id: 'hr1', title: '去实验室', topic: '去实验室', time: '13:20', repeat: 'weekdays', leadMinutes: 15, status: 'confirmed', confidence: 0.9, occurrences: 4, createdAt: mon, updatedAt: mon }],
      new Date(2026, 11, 26, 8, 0, 0, 0).getTime() // Saturday
    );
    assert.equal(satMat.length, 0, 'Saturday + Sunday skipped for weekdays habit');

    // 14. weeklyReport stats & fallback
    const wStats = weeklyMod.buildWeeklyStats(
      [
        { id: 'w1', type: 'reminder_done', at: tBase - 86400_000, minuteOfDay: 10 * 60, dayOfWeek: 6, topic: '药理复习' },
        { id: 'w2', type: 'reminder_done', at: tBase - 2 * 86400_000, minuteOfDay: 10 * 60 + 20, dayOfWeek: 5, topic: '药理复习' },
        { id: 'w3', type: 'reminder_snooze', at: tBase - 86400_000, minuteOfDay: 23 * 60, dayOfWeek: 6, topic: '睡觉' },
      ],
      [{ id: 'hr1', title: '去实验室', topic: '去实验室', time: '13:20', repeat: 'weekdays', leadMinutes: 15, status: 'confirmed', confidence: 0.9, occurrences: 4, createdAt: mon, updatedAt: mon }],
      tBase
    );
    assert.equal(wStats.completionRate, 67);
    assert.equal(wStats.confirmedHabitsCount, 1);
    const wFallback = weeklyMod.formatWeeklyReportFallback(wStats);
    assert.ok(wFallback.includes('67%') && wFallback.includes('药理复习') && wFallback.includes('睡觉'));

    // 15. habit tools registered & routed
    assert.ok(uTools.some((t) => t.toolName === 'zest_habit_list'));
    assert.ok(uTools.some((t) => t.toolName === 'zest_habit_manage'));
    assert.ok(router.routeToolsForMode('chat', uTools).some((t) => t.toolName === 'zest_habit_list'));
    assert.equal(router.classifyAgentMode('帮我把后面顺延15分钟再发周报'), 'data_ops');

    // =========================================================================
    // Claw-Style Creation Approval Cards (Alarm & Daily Routine Confirmation)
    // =========================================================================
    assert.equal(approvalCards.needsCreationApproval('zest_alarm_set'), true);
    assert.equal(approvalCards.needsCreationApproval('zest_timer_set'), true);
    assert.equal(approvalCards.needsCreationApproval('zest_calendar_create'), true);
    assert.equal(approvalCards.needsCreationApproval('zest_reminder_upsert'), true);
    assert.equal(approvalCards.needsCreationApproval('zest_plan_upsert'), true);
    assert.equal(approvalCards.needsCreationApproval('zest_notify_schedule'), true);
    assert.equal(approvalCards.needsCreationApproval('zest_agenda_publish'), true);
    assert.equal(approvalCards.needsCreationApproval('zest_agenda_publish', { action: 'publish', items: [] }), true);
    assert.equal(approvalCards.needsCreationApproval('zest_agenda_publish', { action: 'clear' }), false);
    assert.equal(approvalCards.needsCreationApproval('zest_agenda_publish', { action: 'remove', matchTitle: '午睡' }), false);
    assert.equal(approvalCards.needsCreationApproval('zest_reminder_list'), false);

    // Card view models
    const alarmCard = approvalCards.buildApprovalCardFromTool('zest_alarm_set', '系统闹钟', {
      hour: 13,
      minute: 10,
      message: '午睡起床',
    });
    assert.equal(alarmCard.kind, 'alarm');
    assert.equal(alarmCard.heroTime, '13:10');
    assert.equal(alarmCard.repeatLabel, '仅今天');
    assert.equal(alarmCard.confirmLabel, '同意创建');
    assert.equal(alarmCard.allowSession, false);
    assert.equal(alarmCard.editable, 'alarm');

    const weekdayAlarmCard = approvalCards.buildApprovalCardFromTool('zest_alarm_set', '系统闹钟', {
      hour: 7,
      minute: 30,
      days: [2, 3, 4, 5, 6],
      message: '早起',
    });
    assert.equal(weekdayAlarmCard.repeatLabel, '工作日');

    const remCard = approvalCards.buildApprovalCardFromTool('zest_reminder_upsert', '日常提醒', {
      title: '喝水',
      dueAtIso: '2026-12-28T15:00:00+08:00',
      repeat: 'daily',
      note: '温水',
    });
    assert.equal(remCard.kind, 'reminder');
    assert.equal(remCard.repeatLabel, '每天');
    assert.equal(remCard.confirmLabel, '同意创建');

    const agendaCard = approvalCards.buildApprovalCardFromTool('zest_agenda_publish', '今日安排', {
      items: [
        { startTime: '13:10', title: '午睡起床', note: '洗脸出门' },
        { startTime: '14:00', endTime: '16:00', title: '实验室', location: '3号楼' },
      ],
    });
    assert.equal(agendaCard.kind, 'agenda');
    assert.equal(agendaCard.agendaItems.length, 2);
    assert.equal(agendaCard.agendaItems[1].time, '14:00-16:00');
    assert.equal(agendaCard.editable, 'none');

    const calCard = approvalCards.buildApprovalCardFromTool('zest_calendar_create', '系统日历', {
      title: '组会',
      startIso: '2026-12-29T10:00:00+08:00',
      endIso: '2026-12-29T11:00:00+08:00',
      location: '会议室A',
    });
    assert.equal(calCard.kind, 'calendar');
    assert.equal(calCard.confirmLabel, '同意写入');

    const planCard = approvalCards.buildApprovalCardFromTool('zest_plan_upsert', '近期计划', {
      title: '写实验报告',
      timeframe: '本周',
      priority: 'high',
    });
    assert.equal(planCard.kind, 'plan');
    assert.equal(planCard.urgent, true);

    const timerCard = approvalCards.buildApprovalCardFromTool('zest_timer_set', '系统倒计时', {
      seconds: 90,
      message: '煮面',
    });
    assert.equal(timerCard.kind, 'timer');
    assert.equal(timerCard.heroTime, '1 分 30 秒');

    const notifyCard = approvalCards.buildApprovalCardFromTool('zest_notify_schedule', '锁屏提醒', {
      title: '取快递',
      body: '驿站',
      delayMinutes: 20,
    });
    assert.equal(notifyCard.kind, 'notify');
    assert.equal(notifyCard.heroTime, '20 分钟后');

    const mcpCard = approvalCards.buildApprovalCardFromTool('order_coffee', '瑞幸 MCP', { item: '拿铁' }, '准备下单');
    assert.equal(mcpCard.kind, 'mcp');
    assert.equal(mcpCard.allowSession, true);
    assert.equal(mcpCard.confirmLabel, '批准本次');

    // toolCallToCcaAction & applyEditedArgsToAction
    const alarmAction = approvalCards.toolCallToCcaAction('zest_alarm_set', {
      hour: 13,
      minute: 10,
      message: '午睡起床',
    });
    assert.equal(alarmAction.type, 'alarm');
    assert.equal(approvalCards.buildApprovalCardFromAction(alarmAction).heroTime, '13:10');
    const editedAlarmAction = approvalCards.applyEditedArgsToAction(alarmAction, {
      hour: 13,
      minute: 15,
      days: [2, 4, 6],
    });
    assert.equal(editedAlarmAction.hour, 13);
    assert.equal(editedAlarmAction.minute, 15);
    assert.deepEqual(editedAlarmAction.days, [2, 4, 6]);

    // Tool router checks
    assert.equal(router.classifyAgentMode('帮我创建日常和闹钟'), 'data_ops');
    const chatRoutedFinal = router.routeToolsForMode('chat', uTools);
    assert.ok(chatRoutedFinal.some((t) => t.toolName === 'zest_calendar_create'));
    assert.ok(chatRoutedFinal.some((t) => t.toolName === 'zest_agenda_publish'));

    // Harness integration: edited approval executes edited args; rejection blocks execution
    const bridgeModForApproval = await import(pathToFileURL(path.join(tmpDir, 'src/bridge/ccaBridge.mjs')).href);
    const alarmCalls = [];
    bridgeModForApproval.ccaBridge.setAlarm = async (opts) => {
      alarmCalls.push(opts);
      return { ok: true, skippedUi: true };
    };

    const confirmCalls = [];
    let turnNumAlarm = 0;
    const alarmToolResults = [];
    await harnessMod.runAgentHarness({
      cfg: { providerId: 'mock', providerName: 'mock', baseUrl: '', apiKey: '', model: 'mock', supportsTools: true },
      recentMessages: [],
      lastUserText: '帮我设个 13:10 午睡起床闹钟',
      apiMessages: [{ role: 'user', content: '帮我设个 13:10 午睡起床闹钟' }],
      allTools: uTools,
      builtinToolCtx: zeroHubBtCtx,
      abortedRef: { value: false },
      stripLengthLimitNotice: (t) => ({ text: t, hadNotice: false }),
      flushSplitter: () => {},
      callbacks: {
        onDelta: () => {},
        onConfirmTool: async (req) => {
          confirmCalls.push(req);
          return { approved: true, editedArgs: { hour: 13, minute: 15, message: '午睡起床' } };
        },
        onDone: () => {},
        onError: (e) => { throw new Error(e); },
      },
      runSingleTurn: async ({ apiMessages }) => {
        turnNumAlarm += 1;
        if (turnNumAlarm === 1) {
          return {
            content: '',
            toolCalls: [{ index: 0, id: 'c-alarm-1', name: 'zest_alarm_set', arguments: JSON.stringify({ hour: 13, minute: 10, message: '午睡起床' }) }],
            finishReason: 'tool_calls',
          };
        }
        alarmToolResults.push(...apiMessages.filter((m) => m.role === 'tool'));
        return { content: '好啦，已按 13:15 创建闹钟', toolCalls: [], finishReason: 'stop' };
      },
    });
    assert.equal(confirmCalls.length, 1);
    assert.equal(confirmCalls[0].confirmMode, 'creation');
    assert.equal(alarmCalls.length, 1);
    assert.equal(alarmCalls[0].hour, 13);
    assert.equal(alarmCalls[0].minute, 15, 'must execute edited 13:15 instead of original 13:10');

    // Rejection test for reminder
    const remBeforeReject = (await hubUnified.fetchReminders(zeroHubSettings)).items.length;
    let turnNumRem = 0;
    const rejectToolResults = [];
    await harnessMod.runAgentHarness({
      cfg: { providerId: 'mock', providerName: 'mock', baseUrl: '', apiKey: '', model: 'mock', supportsTools: true },
      recentMessages: [],
      lastUserText: '每天晚上10点提醒我拉伸',
      apiMessages: [{ role: 'user', content: '每天晚上10点提醒我拉伸' }],
      allTools: uTools,
      builtinToolCtx: zeroHubBtCtx,
      abortedRef: { value: false },
      stripLengthLimitNotice: (t) => ({ text: t, hadNotice: false }),
      flushSplitter: () => {},
      callbacks: {
        onDelta: () => {},
        onConfirmTool: async (req) => {
          assert.equal(req.confirmMode, 'creation');
          return { approved: false };
        },
        onDone: () => {},
        onError: (e) => { throw new Error(e); },
      },
      runSingleTurn: async ({ apiMessages }) => {
        turnNumRem += 1;
        if (turnNumRem === 1) {
          return {
            content: '',
            toolCalls: [{ index: 0, id: 'c-rem-1', name: 'zest_reminder_upsert', arguments: JSON.stringify({ title: '睡前拉伸', dueAtIso: '2026-12-28T22:00:00+08:00', repeat: 'daily' }) }],
            finishReason: 'tool_calls',
          };
        }
        rejectToolResults.push(...apiMessages.filter((m) => m.role === 'tool'));
        return { content: '好哒，那就不建啦', toolCalls: [], finishReason: 'stop' };
      },
    });
    const remAfterReject = (await hubUnified.fetchReminders(zeroHubSettings)).items.length;
    assert.equal(remAfterReject, remBeforeReject, 'rejected reminder must not be created');
    assert.ok(rejectToolResults.some((m) => String(m.content).includes('拒绝')));

    // DeepSeek CU-style native phone agent checks
    const engineJava = await fs.readFile(path.join(root, 'android/app/src/main/java/app/zest/assistant/DirectPhoneAgentEngine.java'), 'utf8');
    const a11yJava = await fs.readFile(path.join(root, 'android/app/src/main/java/app/zest/assistant/CcaAccessibilityService.java'), 'utf8');
    const runnerJava = await fs.readFile(path.join(root, 'android/app/src/main/java/app/zest/assistant/CcaPhoneAgentRunner.java'), 'utf8');
    for (const sym of ['buildCuTools', 'parseToolCalls', 'prevScreenshotBase64', 'pixelOnlyMode', 'long_press', 'scroll_until_text', 'clipboard_paste', 'press_enter', 'open_app']) {
      assert.ok(engineJava.includes(sym), `DirectPhoneAgentEngine must include ${sym}`);
    }
    for (const fn of ['performLongPressPx', 'performPressEnter', 'performClipboardPaste', 'performOpenApp', 'performScrollUntilText']) {
      assert.ok(a11yJava.includes(fn), `CcaAccessibilityService must include ${fn}`);
    }
    assert.ok(runnerJava.includes('pixelOnlyMode') && runnerJava.includes('prevScreenshotBase64') && runnerJava.includes('allowedPackages.add(openedPkg)'));

    // =========================================================================
    // Expanded Claw Approval Cards: Ride, Order, Task, Route, Deeplink, Media, Pickup, Ledger, Proactive
    // =========================================================================
    for (const toolName of [
      'zest_ride_hail',
      'zest_phone_order',
      'zest_phone_task',
      'zest_amap_route',
      'zest_deeplink',
      'zest_media_control',
      'zest_pickup_add',
      'zest_ledger_add',
      'zest_proactive_update',
      'zest_proactive_tune',
    ]) {
      assert.equal(approvalCards.needsCreationApproval(toolName), true, `${toolName} must require approval`);
    }

    // View models & action round-trips
    const rideCard = approvalCards.buildApprovalCardFromTool('zest_ride_hail', '打车出行', {
      destination: '虹桥火车站',
      origin: '望京SOHO',
      rideType: '快车',
    });
    assert.equal(rideCard.kind, 'ride');
    assert.equal(rideCard.headline, '虹桥火车站');
    assert.equal(rideCard.editable, 'ride');
    const rideAction = approvalCards.toolCallToCcaAction('zest_ride_hail', { destination: '虹桥火车站' });
    const editedRide = approvalCards.applyEditedArgsToAction(rideAction, {
      platform: 'amap_taxi',
      mode: 'deeplink',
    });
    assert.equal(editedRide.platform, 'amap_taxi');
    assert.equal(editedRide.provider, 'amap');
    assert.equal(editedRide.mode, 'deeplink');

    const orderCard = approvalCards.buildApprovalCardFromTool('zest_phone_order', 'AI 代点单', {
      brand: '瑞幸咖啡',
      item: '生椰拿铁',
      store: '西铁营店',
      specs: '少冰',
    });
    assert.equal(orderCard.kind, 'order');
    assert.equal(orderCard.confirmLabel, '同意代点单');
    assert.equal(approvalCards.toolCallToCcaAction('zest_phone_order', { brand: '瑞幸', item: '拿铁' }).type, 'phone_order');

    const taskCard = approvalCards.buildApprovalCardFromTool('zest_phone_task', 'AI 代操作', {
      goal: '买布洛芬',
      appName: '美团',
    });
    assert.equal(taskCard.kind, 'phone_task');
    assert.equal(approvalCards.toolCallToCcaAction('zest_phone_task', { goal: '买布洛芬' }).type, 'phone_task');

    const routeCard = approvalCards.buildApprovalCardFromTool('zest_amap_route', '高德导航', {
      destination: '国贸',
      mode: 'transit',
    });
    assert.equal(routeCard.kind, 'route');
    assert.equal(routeCard.repeatLabel, '公交地铁');
    assert.equal(approvalCards.toolCallToCcaAction('zest_amap_route', { destination: '国贸', mode: 'transit' }).type, 'amap_route');

    const deepCard = approvalCards.buildApprovalCardFromTool('zest_deeplink', '拉起应用', {
      label: '打开美团',
      url: 'imeituan://home',
    });
    assert.equal(deepCard.kind, 'deeplink');
    assert.equal(approvalCards.toolCallToCcaAction('zest_deeplink', { label: '打开美团', url: 'imeituan://home' }).type, 'deeplink');

    const mediaCard = approvalCards.buildApprovalCardFromTool('zest_media_control', '音乐控制', {
      action: 'open_netease',
      query: '晴天',
    });
    assert.equal(mediaCard.kind, 'media');
    assert.equal(mediaCard.headline, '打开网易云搜索');
    assert.equal(approvalCards.toolCallToCcaAction('zest_media_control', { action: 'open_netease', query: '晴天' }).type, 'media_control');

    const pickupCard = approvalCards.buildApprovalCardFromTool('zest_pickup_add', '取件 / 快递', {
      kind: 'parcel',
      pickupCode: '4-2-108',
      station: '东门驿站',
      label: '耳机',
    });
    assert.equal(pickupCard.kind, 'pickup');
    assert.equal(pickupCard.heroTime, '4-2-108');
    assert.equal(approvalCards.toolCallToCcaAction('zest_pickup_add', { pickupCode: '4-2-108' }).type, 'pickup_add');

    const ledgerCard = approvalCards.buildApprovalCardFromTool('zest_ledger_add', '本地记账', {
      direction: 'expense',
      amount: 19.9,
      merchant: '瑞幸咖啡',
      category: '餐饮',
    });
    assert.equal(ledgerCard.kind, 'ledger');
    assert.equal(ledgerCard.heroTime, '-¥19.90');
    assert.equal(approvalCards.toolCallToCcaAction('zest_ledger_add', { amount: 19.9, merchant: '瑞幸' }).type, 'ledger_add');

    const proactiveCard = approvalCards.buildApprovalCardFromTool('zest_proactive_update', '主动关怀', {
      morningWeatherTime: '07:30',
      hydrationEnabled: false,
    });
    assert.equal(proactiveCard.kind, 'proactive');
    assert.ok(proactiveCard.fields.some((f) => f.label === '早安天气时间' && f.value === '07:30'));
    assert.equal(approvalCards.toolCallToCcaAction('zest_proactive_update', { weatherCity: '上海' }).type, 'proactive_config');

    // Sensitive MCP detection (English + Chinese + read-only prefix guard)
    assert.equal(mcp.isSensitiveMcpTool('order_taxi', '打车'), true);
    assert.equal(mcp.isSensitiveMcpTool('ride_book', '叫车下单'), true);
    assert.equal(mcp.isSensitiveMcpTool('query_ride_price', '查询叫车预估价'), false);
    assert.equal(mcp.isSensitiveMcpTool('estimate_taxi', '预估打车费用'), false);

    // Router checks for ride/order/nav/media
    assert.equal(router.classifyAgentMode('帮我打车去虹桥火车站'), 'data_ops');
    assert.equal(router.classifyAgentMode('今天北京冷不冷'), 'chat');
    const dataOpsPhoneRouted = router.routeToolsForMode('data_ops', uTools);
    for (const toolName of [
      'zest_ride_hail',
      'zest_phone_order',
      'zest_phone_task',
      'zest_amap_route',
      'zest_deeplink',
      'zest_media_control',
    ]) {
      assert.ok(dataOpsPhoneRouted.some((t) => t.toolName === toolName), `data_ops must include ${toolName}`);
    }

    // Harness integration test: ride_hail edited platform/mode executes edited args; reject blocks execution
    globalThis.__executedStubActions = [];
    let turnNumRide = 0;
    await harnessMod.runAgentHarness({
      cfg: { providerId: 'mock', providerName: 'mock', baseUrl: '', apiKey: '', model: 'mock', supportsTools: true },
      recentMessages: [],
      lastUserText: '帮我打车去虹桥火车站',
      apiMessages: [{ role: 'user', content: '帮我打车去虹桥火车站' }],
      allTools: uTools,
      builtinToolCtx: zeroHubBtCtx,
      abortedRef: { value: false },
      stripLengthLimitNotice: (t) => ({ text: t, hadNotice: false }),
      flushSplitter: () => {},
      callbacks: {
        onDelta: () => {},
        onConfirmTool: async (req) => {
          assert.equal(req.confirmMode, 'creation');
          assert.equal(req.toolName, 'zest_ride_hail');
          return { approved: true, editedArgs: { destination: '虹桥火车站', platform: 'amap_taxi', mode: 'agent' } };
        },
        onDone: () => {},
        onError: (e) => { throw new Error(e); },
      },
      runSingleTurn: async () => {
        turnNumRide += 1;
        if (turnNumRide === 1) {
          return {
            content: '',
            toolCalls: [{ index: 0, id: 'c-ride-1', name: 'zest_ride_hail', arguments: JSON.stringify({ destination: '虹桥火车站' }) }],
            finishReason: 'tool_calls',
          };
        }
        return { content: '好哒，已用高德打车启动代叫车', toolCalls: [], finishReason: 'stop' };
      },
    });
    assert.equal(globalThis.__executedStubActions.length, 1);
    assert.equal(globalThis.__executedStubActions[0].type, 'ride_hail');
    assert.equal(globalThis.__executedStubActions[0].platform, 'amap_taxi');
    assert.equal(globalThis.__executedStubActions[0].mode, 'agent');

    globalThis.__executedStubActions = [];
    let turnNumRideReject = 0;
    await harnessMod.runAgentHarness({
      cfg: { providerId: 'mock', providerName: 'mock', baseUrl: '', apiKey: '', model: 'mock', supportsTools: true },
      recentMessages: [],
      lastUserText: '帮我打车去虹桥火车站',
      apiMessages: [{ role: 'user', content: '帮我打车去虹桥火车站' }],
      allTools: uTools,
      builtinToolCtx: zeroHubBtCtx,
      abortedRef: { value: false },
      stripLengthLimitNotice: (t) => ({ text: t, hadNotice: false }),
      flushSplitter: () => {},
      callbacks: {
        onDelta: () => {},
        onConfirmTool: async () => ({ approved: false }),
        onDone: () => {},
        onError: (e) => { throw new Error(e); },
      },
      runSingleTurn: async () => {
        turnNumRideReject += 1;
        if (turnNumRideReject === 1) {
          return {
            content: '',
            toolCalls: [{ index: 0, id: 'c-ride-2', name: 'zest_ride_hail', arguments: JSON.stringify({ destination: '虹桥火车站' }) }],
            finishReason: 'tool_calls',
          };
        }
        return { content: '好的，已取消叫车', toolCalls: [], finishReason: 'stop' };
      },
    });
    assert.equal(globalThis.__executedStubActions.length, 0, 'rejected ride_hail must not execute');

    // Non-blocking inline card proposal test (zero modal popup, zero auto-exec)
    const proposed = [];
    let modalConfirmCalled = false;
    let turnPropose = 0;
    const proposeToolMsgs = [];
    await harnessMod.runAgentHarness({
      cfg: { providerId: 'mock', providerName: 'mock', baseUrl: '', apiKey: '', model: 'mock', supportsTools: true },
      recentMessages: [],
      lastUserText: '帮我订个五点的闹钟',
      apiMessages: [{ role: 'user', content: '帮我订个五点的闹钟' }],
      allTools: uTools,
      builtinToolCtx: zeroHubBtCtx,
      abortedRef: { value: false },
      stripLengthLimitNotice: (t) => ({ text: t, hadNotice: false }),
      flushSplitter: () => {},
      callbacks: {
        onDelta: () => {},
        onProposeCard: (act) => { proposed.push(act); },
        onConfirmTool: async () => {
          modalConfirmCalled = true;
          return { approved: false };
        },
        onDone: () => {},
        onError: (e) => { throw new Error(e); },
      },
      runSingleTurn: async ({ apiMessages }) => {
        turnPropose += 1;
        if (turnPropose === 1) {
          return {
            content: '',
            toolCalls: [{ index: 0, id: 'c-prop-1', name: 'zest_alarm_set', arguments: JSON.stringify({ hour: 17, minute: 0, message: '五点' }) }],
            finishReason: 'tool_calls',
          };
        }
        proposeToolMsgs.push(...apiMessages.filter((m) => m.role === 'tool'));
        return { content: '点下面的卡片就能设好五点闹钟啦', toolCalls: [], finishReason: 'stop' };
      },
    });
    assert.equal(modalConfirmCalled, false, 'onProposeCard must bypass blocking modal');
    assert.equal(proposed.length, 1);
    assert.equal(proposed[0].type, 'alarm');
    assert.equal(proposed[0].hour, 17);
    assert.equal(globalThis.__executedStubActions.length, 0, 'proposed card must wait for user tap');
    assert.ok(proposeToolMsgs.some((m) => String(m.content).includes('内联操作卡片')));
    delete globalThis.__executedStubActions;

    // =========================================================================
    // Proactive Reminders -> In-App AI Proactive Chat Delivery
    // =========================================================================
    const deliveryPath = await transpileModule('src/services/proactiveDelivery.ts', tmpDir);
    const delivery = await import(pathToFileURL(deliveryPath).href);

    // 1. formatProactiveChatContent & buildProactiveChatMessage
    assert.equal(
      delivery.formatProactiveChatContent({ title: '喝口水', body: '起来活动一下肩颈' }),
      '**喝口水**\n\n起来活动一下肩颈'
    );
    assert.equal(
      delivery.formatProactiveChatContent({ title: '该吃午饭啦', body: '该吃午饭啦' }),
      '该吃午饭啦'
    );
    assert.equal(
      delivery.formatProactiveChatContent({ title: '开会', body: '开会了，带电脑' }),
      '开会了，带电脑'
    );
    assert.equal(
      delivery.formatProactiveChatContent({ title: '取快递', body: '' }),
      '**取快递**\n\n到时间啦，记得看一下～'
    );

    const builtMsg = delivery.buildProactiveChatMessage({
      id: 'item-1',
      title: '出发提醒 · 实验楼',
      body: '还有 25 分钟，出门记得带伞',
      category: 'travel',
      receivedAt: 1700000000000,
      deepLinkUrl: 'amapuri://route/plan/',
      deepLinkLabel: '高德导航',
      reminderId: 'phase-abc',
    }, 'phase_done');
    assert.equal(builtMsg.id, 'proactive-item-1');
    assert.equal(builtMsg.role, 'assistant');
    assert.equal(builtMsg.proactive, true);
    assert.equal(builtMsg.proactiveCategory, 'travel');
    assert.equal(builtMsg.proactiveTitle, '出发提醒 · 实验楼');
    assert.equal(builtMsg.proactiveReminderId, 'phase-abc');
    assert.equal(builtMsg.proactiveActionMode, 'phase_check');
    assert.equal(builtMsg.proactiveResolvedAction, 'phase_done');
    assert.equal(builtMsg.actions?.[0]?.type, 'deeplink');
    assert.equal(builtMsg.actions?.[0]?.label, '高德导航');

    const builtDefaultCat = delivery.buildProactiveChatMessage({
      id: 'item-2',
      title: '新习惯',
      body: '要不要记住',
      receivedAt: 1700000000001,
      actionMode: 'habit',
    });
    assert.equal(builtDefaultCat.proactiveCategory, 'habit');

    // 2. collectDueWebReminders
    const webDueNow = 1_767_000_000_000;
    const dueRemId = 'rem-due-1';
    const leadRemId = 'phase-lead-1';
    const dueFeedId = `rem-${dueRemId}-due-${Math.floor((webDueNow - 60_000) / 60_000)}`;
    const webDue = delivery.collectDueWebReminders(
      [
        {
          id: dueRemId,
          title: '交周报',
          note: '发给组长',
          dueAt: webDueNow - 60_000,
          leadMinutes: [],
          status: 'active',
          source: 'manual',
          category: 'schedule',
          createdAt: webDueNow - 3600_000,
          updatedAt: webDueNow - 3600_000,
        },
        {
          id: leadRemId,
          title: '去上课',
          note: '带校园卡',
          dueAt: webDueNow + 14 * 60_000,
          leadMinutes: [15, 60],
          status: 'active',
          source: 'auto',
          category: 'schedule',
          createdAt: webDueNow - 3600_000,
          updatedAt: webDueNow - 3600_000,
        },
        {
          id: 'rem-done',
          title: '已完成',
          dueAt: webDueNow - 60_000,
          leadMinutes: [],
          status: 'done',
          source: 'manual',
          createdAt: webDueNow - 3600_000,
          updatedAt: webDueNow - 3600_000,
        },
        {
          id: 'rem-stale',
          title: '太久前',
          dueAt: webDueNow - 20 * 60_000,
          leadMinutes: [],
          status: 'active',
          source: 'manual',
          createdAt: webDueNow - 3600_000,
          updatedAt: webDueNow - 3600_000,
        },
        {
          id: 'rem-already',
          title: '已发送',
          dueAt: webDueNow - 60_000,
          leadMinutes: [],
          status: 'active',
          source: 'manual',
          createdAt: webDueNow - 3600_000,
          updatedAt: webDueNow - 3600_000,
        },
      ],
      webDueNow,
      new Set([`rem-rem-already-due-${Math.floor((webDueNow - 60_000) / 60_000)}`])
    );
    assert.equal(webDue.length, 2, 'only active in-window undelivered due/lead reminders should emit');
    assert.ok(webDue.some((x) => x.id === dueFeedId && x.actionMode === 'reminder'));
    assert.ok(webDue.some((x) => x.reminderId === leadRemId && x.actionMode === 'phase_check' && x.title.startsWith('15 分钟后：')));

    // 3. normalizeLlmConversationRoles
    const normLeading = delivery.normalizeLlmConversationRoles([
      { role: 'system', content: '你是 Zest。' },
      { role: 'assistant', content: '早安，今天有雨记得带伞。', proactive: true },
      { role: 'user', content: '那我中午穿啥？' },
    ]);
    assert.equal(normLeading.length, 2);
    assert.equal(normLeading[0].role, 'system');
    assert.ok(String(normLeading[0].content).includes('本轮对话前你刚刚主动发给用户的提醒'));
    assert.ok(String(normLeading[0].content).includes('早安，今天有雨记得带伞。'));
    assert.equal(normLeading[1].role, 'user');

    const imgContent = [
      { type: 'text', text: '看看这张图' },
      { type: 'image_url', image_url: { url: 'data:image/png;base64,abc' } },
    ];
    const normConsecutive = delivery.normalizeLlmConversationRoles([
      { role: 'system', content: 'sys' },
      { role: 'user', content: 'hi' },
      { role: 'assistant', content: '你好呀' },
      { role: 'assistant', content: '喝口水吧', proactive: true },
      { role: 'assistant', content: '10 分钟后开会', proactive: true },
      { role: 'user', content: imgContent },
    ]);
    assert.equal(normConsecutive.length, 4);
    assert.deepEqual(normConsecutive.map((m) => m.role), ['system', 'user', 'assistant', 'user']);
    assert.ok(String(normConsecutive[2].content).includes('你好呀'));
    assert.ok(String(normConsecutive[2].content).includes('[主动提醒] 喝口水吧'));
    assert.ok(String(normConsecutive[2].content).includes('[主动提醒] 10 分钟后开会'));
    assert.ok(!('proactive' in normConsecutive[2]), 'internal proactive flag must be stripped');
    assert.deepEqual(normConsecutive[3].content, imgContent, 'multimodal user content array must be preserved');

    // 4. Static contract assertions on Android Java proactive chat mirror pipeline
    const [parJava, cnrJava, mainJava] = await Promise.all([
      fs.readFile(path.join(root, 'android/app/src/main/java/app/zest/assistant/ProactiveAlarmReceiver.java'), 'utf8'),
      fs.readFile(path.join(root, 'android/app/src/main/java/app/zest/assistant/CcaNotificationReceiver.java'), 'utf8'),
      fs.readFile(path.join(root, 'android/app/src/main/java/app/zest/assistant/MainActivity.java'), 'utf8'),
    ]);
    assert.ok(parJava.includes('EXTRA_CATEGORY'), 'ProactiveAlarmReceiver must propagate EXTRA_CATEGORY');
    assert.ok(parJava.includes('category != null && !category.isEmpty() ? category : "schedule",\n                true,\n                feedId'), 'custom_reminder must pass deliverToChat=true');
    assert.ok(cnrJava.includes('CcaEventStore.addHubFeed(ctx, ev)'), 'CcaNotificationReceiver must persist proactive feed');
    assert.ok(cnrJava.includes('CcaBridgePlugin.emitHubInbox(ev)'), 'CcaNotificationReceiver must emit hubInbox');
    assert.ok(cnrJava.includes('putExtra("zest_open_tab", "home")'), 'notification click must open home chat tab');
    assert.ok(mainJava.includes('"home".equals(openTab)'), 'MainActivity must handle zest_open_tab=home');
    assert.ok(mainJava.includes('CcaBridgePlugin.emitOpenTab("home", reminderId)'), 'MainActivity must emit openTab event');

    console.log('ALL_UNIT_TESTS_PASSED');
  } finally {
    await fs.rm(tmpDir, { recursive: true, force: true });
  }
}

main().catch((err) => {
  console.error('[unit-test] FAILED:', err);
  process.exit(1);
});
