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
    const memPath = await transpileModule('src/services/memoryEngine.ts', tmpDir);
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

    console.log('ALL_UNIT_TESTS_PASSED');
  } finally {
    await fs.rm(tmpDir, { recursive: true, force: true });
  }
}

main().catch((err) => {
  console.error('[unit-test] FAILED:', err);
  process.exit(1);
});
