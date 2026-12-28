import type {
  AppDeepLinkItem,
  BuiltinPluginMeta,
  CcaSettings,
  CloudConnectorItem,
  McpConnectorGuide,
} from '../types/cca';

const envStr = (v: string | undefined): string => (v || '').trim();

function parseJsonObj<T extends Record<string, unknown>>(raw: string | undefined): T {
  const s = (raw || '').trim();
  if (!s) return {} as T;
  try {
    const parsed = JSON.parse(s);
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? (parsed as T) : ({} as T);
  } catch {
    return {} as T;
  }
}

const PREFILL_PROVIDER_KEYS = parseJsonObj<Record<string, string>>(import.meta.env.VITE_ZEST_PROVIDER_KEYS_JSON);
const PREFILL_CUSTOM_KEY = envStr(import.meta.env.VITE_ZEST_CUSTOM_API_KEY);
const PREFILL_ACTIVE_PROVIDER = envStr(import.meta.env.VITE_ZEST_ACTIVE_PROVIDER) || (envStr(import.meta.env.VITE_ZEST_CUSTOM_BASE_URL) ? 'custom' : 'deepseek');
const PREFILL_ACTIVE_MODEL = envStr(import.meta.env.VITE_ZEST_ACTIVE_MODEL) || envStr(import.meta.env.VITE_ZEST_CUSTOM_MODEL) || (PREFILL_ACTIVE_PROVIDER === 'custom' ? 'openclaw' : 'deepseek-flash');

export const DEFAULT_PROACTIVE_CONFIG = {
  enabled: true,
  quietHoursEnabled: true,
  quietStart: '23:00',
  quietEnd: '07:30',
  morningWeatherEnabled: true,
  morningWeatherTime: '07:50',
  weatherCity: envStr(import.meta.env.VITE_ZEST_QWEATHER_DEFAULT_CITY) || envStr(import.meta.env.VITE_DEFAULT_QWEATHER_DEFAULT_CITY) || '',
  rainAlertEnabled: true,
  coldFrontEnabled: true,
  departureAlertEnabled: true,
  bedtimeEnabled: true,
  bedtimeTime: '22:45',
  lunchEnabled: false,
  lunchTime: '12:05',
  anniversaryEnabled: true,
  parcelInstantEnabled: true,
  parcelFollowupEnabled: true,
  parcelFollowupTime: '18:15',
  hydrationEnabled: false,
  hydrationIntervalMinutes: 120,
  hydrationStart: '09:30',
  hydrationEnd: '18:30',
  scheduleEnabled: true,
  travelAndBillEnabled: true,
};

export const DEFAULT_SETTINGS: CcaSettings = {
  activeProviderId: PREFILL_ACTIVE_PROVIDER,
  activeModelId: PREFILL_ACTIVE_MODEL,
  providerKeys: {
    ...PREFILL_PROVIDER_KEYS,
    ...(PREFILL_CUSTOM_KEY ? { custom: PREFILL_CUSTOM_KEY } : {}),
  },
  customBaseUrl: envStr(import.meta.env.VITE_ZEST_CUSTOM_BASE_URL),
  customModelId: envStr(import.meta.env.VITE_ZEST_CUSTOM_MODEL),
  visionProviderId: '',
  visionModelId: '',
  reasoningEffort: 'auto',
  memoryAutoSave: true,
  maxHistoryTurns: 12,
  updateUrl: envStr(import.meta.env.VITE_ZEST_UPDATE_URL) || 'https://api.github.com/repos/BaoyiChenOVO/zest/releases/latest',
  updateToken: envStr(import.meta.env.VITE_ZEST_UPDATE_TOKEN),
  baseUrl: '',
  hubUrl: '',
  token: '',
  model: PREFILL_ACTIVE_MODEL,
  selectedModel: '',
  phoneAgentAdvancedEnabled: false,
  phoneAgentProviderId: '',
  phoneAgentModelRef: '',
  phoneAgentApiBaseUrl: '',
  phoneAgentApiKey: '',
  phoneAgentCustomModel: '',
  phoneAgentProtocol: 'auto',
  sessionKey: 'zest-android',
  systemPrompt:
    '你是用户的随身生活 AI 搭档「Zest」，直接运行在安卓手机里，记忆和定时提醒都在用户手机本地。说话温暖、自然、松弛，像靠谱又懂分寸的老朋友：先照顾情绪和实用结果，不要客服腔，不要输出内部技术词。',
  smsListenerEnabled: true,
  notifListenerEnabled: false,
  filterOtp: true,
  autoSendCaptured: false,
  backgroundAgent: true,
  proactiveCalendarReminders: true,
  proactiveChatReminders: true,
  autoInstallPlugins: true,
  keywords: [
    '取件码',
    '快递',
    '驿站',
    '丰巢',
    '菜鸟',
    '消费',
    '支出',
    '扣款',
    '账单',
    '还款',
    '外卖',
    '航班',
    '列车',
    '高铁',
    '预约',
    '到期',
    '缴费',
    '取餐码',
    '取茶码',
    '取单号',
    '瑞幸',
    '霸王茶姬',
    '星巴克',
    '肯德基',
    '饿了么',
    '滴滴',
    '12306',
    '航旅',
    '登机口',
    '检票口',
    '运单号',
    '派送中',
    '顺丰',
  ],
  autoSendShare: false,
  theme: 'light',
  orbSkin: 'azure',
  companionFace: true,
};

export const DEFAULT_DEEP_LINKS: AppDeepLinkItem[] = [
  {
    id: 'taobao',
    name: '淘宝',
    url: 'taobao://',
    fallbackUrl: 'https://www.taobao.com',
    note: '打开淘宝首页或订单页',
  },
  {
    id: 'meituan',
    name: '美团',
    url: 'imeituan://www.meituan.com/home',
    fallbackUrl: 'https://www.meituan.com',
    note: '外卖与团购直达',
  },
  {
    id: 'amap',
    name: '高德地图',
    url: 'androidamap://myLocation?sourceApplication=Zest',
    fallbackUrl: 'https://uri.amap.com',
    note: '拉起导航定位',
  },
  {
    id: 'alipay',
    name: '支付宝',
    url: 'alipays://platformapi/startapp?appId=20000001',
    fallbackUrl: 'https://www.alipay.com',
    note: '付款码与账单',
  },
  {
    id: 'wechat',
    name: '微信',
    url: 'weixin://',
    note: '快速切到微信',
  },
  {
    id: 'jd',
    name: '京东',
    url: 'openapp.jdmobile://virtual',
    fallbackUrl: 'https://www.jd.com',
    note: '打开京东客户端',
  },
  {
    id: 'xhs',
    name: '小红书',
    url: 'xhsdiscover://home',
    fallbackUrl: 'https://www.xiaohongshu.com',
    note: '查看攻略与笔记',
  },
  {
    id: 'pdd',
    name: '拼多多',
    url: 'pinduoduo://',
    note: '打开拼多多比价',
  },
  {
    id: 'didi',
    name: '滴滴出行',
    url: 'diditaxi://',
    fallbackUrl: 'https://common.diditaxi.com.cn/general/webEntry',
    note: '快速拉起滴滴打车',
  },
  {
    id: '12306',
    name: '铁路 12306',
    url: 'railway12306://',
    fallbackUrl: 'https://www.12306.cn',
    note: '查看车次与检票口',
  },
  {
    id: 'umetrip',
    name: '航旅纵横',
    url: 'umetrip://',
    note: '航班动态与登机口',
  },
  {
    id: 'ctrip',
    name: '携程旅行',
    url: 'ctrip://',
    fallbackUrl: 'https://www.ctrip.com',
    note: '酒店与行程订单',
  },
  {
    id: 'eleme',
    name: '饿了么',
    url: 'eleme://',
    fallbackUrl: 'https://h5.ele.me',
    note: '外卖与取餐状态',
  },
  {
    id: 'cainiao',
    name: '菜鸟',
    url: 'cainiao://',
    note: '快递全链路与取件码',
  },
  {
    id: 'sfexpress',
    name: '顺丰速运',
    url: 'sfexpress://',
    note: '顺丰寄件与实时追踪',
  },
  {
    id: 'feishu',
    name: '飞书',
    url: 'feishu://',
    note: '飞书日程、任务与消息',
  },
  {
    id: 'netease',
    name: '网易云音乐',
    url: 'orpheus://',
    fallbackUrl: 'https://music.163.com',
    note: '打开网易云音乐',
  },
];

export const DEFAULT_BUILTIN_PLUGINS: BuiltinPluginMeta[] = [
  {
    id: 'pickup',
    name: '取件码速提',
    description: '自动从短信和通知里提取快递取件码与驿站信息，支持一键已取',
    enabled: true,
    order: 0,
  },
  {
    id: 'day-brief',
    name: '今日日程简报',
    description: '读取安卓系统日历即将开始的安排，可一键让助手规划',
    enabled: true,
    order: 1,
  },
];

const DEFAULT_AMAP_KEY = envStr(import.meta.env.VITE_ZEST_AMAP_API_KEY) || envStr(import.meta.env.VITE_DEFAULT_AMAP_API_KEY);
const DEFAULT_AMAP_CITY = envStr(import.meta.env.VITE_ZEST_AMAP_DEFAULT_CITY) || envStr(import.meta.env.VITE_DEFAULT_AMAP_DEFAULT_CITY);
const DEFAULT_QWEATHER_KEY = envStr(import.meta.env.VITE_ZEST_QWEATHER_API_KEY) || envStr(import.meta.env.VITE_DEFAULT_QWEATHER_API_KEY);
const DEFAULT_QWEATHER_HOST = envStr(import.meta.env.VITE_ZEST_QWEATHER_API_HOST) || envStr(import.meta.env.VITE_DEFAULT_QWEATHER_API_HOST);
const DEFAULT_QWEATHER_CITY = envStr(import.meta.env.VITE_ZEST_QWEATHER_DEFAULT_CITY) || envStr(import.meta.env.VITE_DEFAULT_QWEATHER_DEFAULT_CITY);
const DEFAULT_EXPRESS_KEY = envStr(import.meta.env.VITE_DEFAULT_EXPRESS_KEY);
const DEFAULT_EXPRESS_CUSTOMER = envStr(import.meta.env.VITE_DEFAULT_EXPRESS_CUSTOMER);
const DEFAULT_EXPRESS_PHONE_TAIL = envStr(import.meta.env.VITE_DEFAULT_EXPRESS_PHONE_TAIL);
const DEFAULT_FEISHU_APP_ID = envStr(import.meta.env.VITE_DEFAULT_FEISHU_APP_ID);
const DEFAULT_FEISHU_APP_SECRET = envStr(import.meta.env.VITE_DEFAULT_FEISHU_APP_SECRET);
const DEFAULT_FEISHU_WEBHOOK = envStr(import.meta.env.VITE_DEFAULT_FEISHU_WEBHOOK_URL);
const DEFAULT_GITHUB_TOKEN = envStr(import.meta.env.VITE_DEFAULT_GITHUB_TOKEN);
const DEFAULT_GITHUB_REPOS = envStr(import.meta.env.VITE_DEFAULT_GITHUB_REPOS);
const DEFAULT_RSS_URLS = envStr(import.meta.env.VITE_DEFAULT_RSS_URLS);
const DEFAULT_STEAM_KEY = envStr(import.meta.env.VITE_DEFAULT_STEAM_API_KEY);
const DEFAULT_STEAM_ID = envStr(import.meta.env.VITE_DEFAULT_STEAM_ID);
const DEFAULT_STEAM_APPS = envStr(import.meta.env.VITE_DEFAULT_STEAM_WATCH_APP_IDS);
const DEFAULT_AMAP_RIDE_KEY = envStr(import.meta.env.VITE_DEFAULT_AMAP_RIDE_KEY);
const DEFAULT_DIDI_MCP_KEY = envStr(import.meta.env.VITE_DEFAULT_DIDI_MCP_KEY);
const DEFAULT_LUCKIN_MCP_TOKEN = envStr(import.meta.env.VITE_DEFAULT_LUCKIN_MCP_TOKEN);
const DEFAULT_MCD_MCP_TOKEN = envStr(import.meta.env.VITE_DEFAULT_MCD_MCP_TOKEN);
const DEFAULT_VARIFLIGHT_API_KEY = envStr(import.meta.env.VITE_DEFAULT_VARIFLIGHT_API_KEY);
const DEFAULT_FLIGGY_API_KEY = envStr(import.meta.env.VITE_DEFAULT_FLIGGY_API_KEY);

export const CONNECTOR_CATEGORY_ORDER = [
  '出行打车',
  '餐饮点单',
  '差旅票务',
  '生活服务',
  '办公与日程',
  '影音与资讯',
  '系统与自动化',
] as const;

export const CONNECTOR_CATEGORY_META: Record<string, { subtitle: string }> = {
  出行打车: { subtitle: '网约车直连 MCP、高德路线与兜底代叫' },
  餐饮点单: { subtitle: '咖啡快餐 MCP 直连与取餐码大字置顶' },
  差旅票务: { subtitle: '高铁余票、航班动态与机酒规划' },
  生活服务: { subtitle: '天气降雨、快递全链路与电商比价' },
  办公与日程: { subtitle: '系统日历、飞书与消息通道' },
  影音与资讯: { subtitle: '音乐控制、RSS 订阅、Steam 与 GitHub' },
  系统与自动化: { subtitle: '云端浏览器与早晚主动简报' },
};

export const MCP_CONNECTOR_GUIDES: Record<string, McpConnectorGuide> = {
  'amap-ride': {
    id: 'amap-ride',
    badgeLabel: 'MCP',
    portalUrl: 'https://console.amap.com/dev/key/app',
    portalLabel: '打开高德控制台',
    steps: [
      '登录 lbs.amap.com 完成个人实名认证，创建应用并添加「Web 服务」Key（若上方高德地图已填可直接复用）。',
      '打开手机「高德地图 App」→ 打车，开通免密支付（如支付宝芝麻信用/微信支付分）。',
      '在高德地图 App「个人中心 → 安全中心」开启行程录音录像授权，否则 API 下单会被拦截。',
    ],
    examplePrompts: ['帮我高德打车去虹桥火车站，先看价格', '查一下我刚才的高德打车订单'],
    keyField: 'apiKey',
    keyLabel: '高德 Web 服务 Key（可选覆盖）',
    keyPlaceholder: '留空则默认复用「高德地图」已填的 Key',
    supportsAmapReuse: true,
    defaultUrl: 'https://mcp.amap.com/rest/amap_car/dev/mcp',
    defaultEnableAccess: 'approve',
    extraNote: '仅限本人高德账号自用；下单与取消前 Zest 会先展示估价并请你确认。',
  },
  'didi-ride': {
    id: 'didi-ride',
    badgeLabel: 'MCP',
    portalUrl: 'https://mcp.didichuxing.com/',
    portalLabel: '打开滴滴 MCP 平台',
    steps: [
      '打开 mcp.didichuxing.com，使用本人滴滴出行手机号或扫码登录。',
      '在开发者控制台激活个人 MCP Key（推荐选 Pro 版以支持直接下单与查司机位置）。',
      '复制 MCP Key 粘贴到下方保存，点「测试连接」确认工具列表正常返回。',
    ],
    examplePrompts: ['滴滴叫一辆快车去首都机场，先估个价', '我的滴滴司机到哪了'],
    keyField: 'apiKey',
    keyLabel: '滴滴个人 MCP Key',
    keyPlaceholder: '填入滴滴控制台激活的 MCP Key',
    defaultUrl: 'https://mcp.didichuxing.com/mcp-servers',
    defaultEnableAccess: 'approve',
    extraNote: '可在高级设置里填入沙箱地址做无费用调试。',
  },
  'luckin-mcp': {
    id: 'luckin-mcp',
    badgeLabel: 'MCP',
    portalUrl: 'https://open.lkcoffee.com/mcp',
    portalLabel: '打开瑞幸授权页',
    steps: [
      '打开 open.lkcoffee.com/mcp 进入瑞幸 AI 开放平台。',
      '使用手机瑞幸咖啡 App 扫码或登录并同意授权绑定本人账号。',
      '复制生成的个人 Bearer Token 粘贴到下方（无需手动输入 "Bearer " 前缀）。',
    ],
    examplePrompts: ['查下附近哪家瑞幸有生椰拿铁', '帮我来一杯大杯冰美式少甜，先看价格'],
    keyField: 'token',
    keyLabel: '瑞幸个人 Token',
    keyPlaceholder: '粘贴瑞幸授权生成的 Token',
    defaultUrl: 'https://gwmcp.lkcoffee.com/order/user/mcp',
    defaultEnableAccess: 'approve',
    extraNote: '下单前会先预览价格和规格，经你确认后生成支付链接或取餐码。',
  },
  'mcd-mcp': {
    id: 'mcd-mcp',
    badgeLabel: 'MCP',
    portalUrl: 'https://open.mcd.cn/mcp',
    portalLabel: '打开麦当劳 MCP 平台',
    steps: [
      '打开 open.mcd.cn/mcp，点右上角「登录」并用中国大陆手机号验证码登录。',
      '点右上角「控制台」，同意协议后激活并生成个人 MCP Token。',
      '复制 Token 粘贴到下方并保存，约 30 秒即可完成授权。',
    ],
    examplePrompts: ['看看麦当劳今天有什么优惠券', '帮我查一下板烧鸡腿堡的热量'],
    keyField: 'token',
    keyLabel: '麦当劳 MCP Token',
    keyPlaceholder: '粘贴麦当劳控制台的 MCP Token',
    defaultUrl: 'https://mcp.mcd.cn',
    defaultEnableAccess: 'approve',
    extraNote: '支持查门店、领券/积分券、营养热量及麦乐送/到店取餐。',
  },
  'train-12306': {
    id: 'train-12306',
    badgeLabel: 'MCP',
    portalUrl: 'https://www.12306.cn',
    portalLabel: '打开 12306 官网',
    steps: [
      '纯手机端不运行本地 `npx`，默认无法直接调用 `npx -y 12306-mcp`。',
      '如果你有自建 12306 Streamable HTTP MCP 服务，可在下方高级设置填入地址并开启。',
      '平时也可直接用「铁路 12306」App 直达或无障碍代操作查票。',
    ],
    examplePrompts: ['明天下午从北京到青岛的高铁还有二等座吗', '查一下上海到成都的中转方案'],
    zeroKey: true,
    defaultEnableAccess: 'auto',
    extraNote: '仅在你配置了自定义 Streamable HTTP MCP 地址后启用直连查票。',
  },
  'variflight-mcp': {
    id: 'variflight-mcp',
    badgeLabel: 'MCP',
    portalUrl: 'https://ai.variflight.com/keys',
    portalLabel: '打开飞常准控制台',
    steps: [
      '打开 ai.variflight.com/keys，注册并登录飞常准 AI 开放平台（新账号通常带体验额度）。',
      '在密钥管理页面创建一个个人 API Key 并复制。',
      '粘贴到下方保存即可；Hub 会自动按官方要求的 X-API-Key 请求头发送鉴权。',
    ],
    examplePrompts: ['帮我查一下明天 MU5101 的航班动态和准点率', '下周上海飞北京的最低机票'],
    keyField: 'apiKey',
    keyLabel: '飞常准 API Key',
    keyPlaceholder: '填入 ai.variflight.com/keys 创建的 API Key',
    defaultUrl: 'https://ai.variflight.com/servers/aviation/mcp',
    defaultEnableAccess: 'auto',
  },
  'fliggy-travel': {
    id: 'fliggy-travel',
    badgeLabel: 'MCP',
    portalUrl: 'https://flyai.open.fliggy.com/',
    portalLabel: '打开飞猪 AI 平台',
    steps: [
      '打开 flyai.open.fliggy.com 并登录淘宝/飞猪账号完成认证。',
      '在开放平台控制台生成个人 FlyAI API Key。',
      '复制粘贴到下方保存并点「测试连接」，即可在对话里查机票、酒店与玩乐。',
    ],
    examplePrompts: ['帮我找周末杭州西湖附近 500 元以内的酒店', '对比下周五北京飞三亚的航班'],
    keyField: 'apiKey',
    keyLabel: '飞猪 FlyAI API Key',
    keyPlaceholder: '填入 flyai.open.fliggy.com 生成的 API Key',
    defaultUrl: 'https://flyai.open.fliggy.com/mcp',
    defaultEnableAccess: 'auto',
  },
  'express-track': {
    id: 'express-track',
    badgeLabel: 'MCP',
    portalUrl: 'https://api.kuaidi100.com/',
    portalLabel: '打开快递100平台',
    steps: [
      '登录 api.kuaidi100.com 注册个人/开发者账号。',
      '在管理后台概览复制授权 Key 与 Customer（仅用 MCP 查快递/运费只需 Key）。',
      '勾选下方「同步为快递 100 MCP」，即可在对话里直接查物流、估运费和时效。',
    ],
    examplePrompts: ['帮我算一下从上海寄 2kg 到北京的顺丰运费', '查一下我最近的在途快递'],
    keyField: 'key',
    defaultUrl: 'https://api.kuaidi100.com/mcp/streamable',
    defaultEnableAccess: 'auto',
  },
};

export const DEFAULT_CLOUD_CONNECTORS: CloudConnectorItem[] = [
  // 出行打车
  {
    id: 'amap-ride',
    name: '高德打车 (MCP 直连)',
    category: '出行打车',
    access: 'approve',
    account: DEFAULT_AMAP_RIDE_KEY ? 'MCP 已配置' : DEFAULT_AMAP_KEY ? '复用高德 Key' : '',
    note: '聚合多家网约车实时估价、叫车、预约、查单与取消（需本人高德 App 开免密）',
    config: {
      apiKey: DEFAULT_AMAP_RIDE_KEY,
      reuseAmapKey: 'true',
      customUrl: '',
    },
  },
  {
    id: 'didi-ride',
    name: '滴滴出行 (MCP 直连)',
    category: '出行打车',
    access: 'approve',
    account: DEFAULT_DIDI_MCP_KEY ? 'MCP 已配置' : '',
    note: '特快/快车/专车估价、直接发单、查司机实时位置与取消订单',
    config: {
      apiKey: DEFAULT_DIDI_MCP_KEY,
      customUrl: '',
    },
  },
  {
    id: 'amap',
    name: '高德地图 (路线与路况)',
    category: '出行打车',
    access: 'auto',
    account: DEFAULT_AMAP_CITY || (DEFAULT_AMAP_KEY ? 'Web 服务已配置' : ''),
    note: '路线规划、实时路况、周边检索、天气与一键拉起高德导航',
    config: {
      apiKey: DEFAULT_AMAP_KEY,
      defaultCity: DEFAULT_AMAP_CITY,
    },
  },
  {
    id: 'travel-ride',
    name: '出行App与兜底代叫',
    category: '出行打车',
    access: 'auto',
    account: '',
    note: '无 MCP 时自动兜底拉起滴滴/高德/12306/航旅/携程或走真机代叫',
    config: {
      preferredRide: 'didi',
    },
  },
  // 餐饮点单
  {
    id: 'luckin-mcp',
    name: '瑞幸咖啡 (MCP 直连)',
    category: '餐饮点单',
    access: 'approve',
    account: DEFAULT_LUCKIN_MCP_TOKEN ? 'MCP 已配置' : '',
    note: '查附近门店、逛菜单、选规格预览价格、下草稿单与查取餐码',
    config: {
      token: DEFAULT_LUCKIN_MCP_TOKEN,
      customUrl: '',
    },
  },
  {
    id: 'mcd-mcp',
    name: '麦当劳中国 (MCP 直连)',
    category: '餐饮点单',
    access: 'approve',
    account: DEFAULT_MCD_MCP_TOKEN ? 'MCP 已配置' : '',
    note: '查门店、领券/查积分券、看餐品营养热量、麦乐送与到店取餐点单',
    config: {
      token: DEFAULT_MCD_MCP_TOKEN,
      customUrl: '',
    },
  },
  {
    id: 'food-pickup',
    name: '外卖与餐饮取餐码 (饿了么 / 瑞幸 / 肯德基等)',
    category: '餐饮点单',
    access: 'auto',
    account: '',
    note: '支持短信、微信小程序及餐饮/外卖通知锁屏大字置顶（微信消息仅本地不送大模型）',
    config: {
      lockscreenBigCode: 'true',
    },
  },
  // 差旅票务
  {
    id: 'train-12306',
    name: '12306 火车票 (MCP 免密)',
    category: '差旅票务',
    access: 'off',
    account: '',
    note: '免账号免 Key 实时查余票、经停站与中转换乘方案（需本机 npx）',
    config: {
      customUrl: '',
    },
  },
  {
    id: 'variflight-mcp',
    name: '飞常准航班 (MCP 直连)',
    category: '差旅票务',
    access: 'auto',
    account: DEFAULT_VARIFLIGHT_API_KEY ? 'MCP 已配置' : '',
    note: '实时航班动态、延误与登机口、机场天气、飞行轨迹与机票价格',
    config: {
      apiKey: DEFAULT_VARIFLIGHT_API_KEY,
      customUrl: '',
    },
  },
  {
    id: 'fliggy-travel',
    name: '飞猪旅行 (MCP 直连)',
    category: '差旅票务',
    access: 'auto',
    account: DEFAULT_FLIGGY_API_KEY ? 'MCP 已配置' : '',
    note: '机票、酒店、火车票与目的地玩乐检索及行程规划',
    config: {
      apiKey: DEFAULT_FLIGGY_API_KEY,
      customUrl: '',
    },
  },
  // 生活服务
  {
    id: 'web-search',
    name: '联网搜索 (博查 / Tavily / Serper / 免 Key)',
    category: '生活服务',
    access: 'auto',
    account: '免 Key 兜底已就绪',
    note: '实时搜索最新资讯、攻略与价格；填入博查/Tavily/Serper Key 效果更稳，留空自动走 Bing/DDG 免 Key 兜底',
    config: {
      provider: 'auto',
      bochaKey: '',
      tavilyKey: '',
      serperKey: '',
    },
  },
  {
    id: 'qweather',
    name: '和风天气 (分钟级降雨与指数)',
    category: '生活服务',
    access: 'auto',
    account: DEFAULT_QWEATHER_CITY || (DEFAULT_QWEATHER_KEY ? '和风已配置' : ''),
    note: '实时天气、2 小时分钟级降雨预警、空气质量与穿衣指数',
    config: {
      apiKey: DEFAULT_QWEATHER_KEY,
      apiHost: DEFAULT_QWEATHER_HOST,
      defaultCity: DEFAULT_QWEATHER_CITY,
    },
  },
  {
    id: 'express-track',
    name: '快递全链路 (快递100 / 菜鸟 / 丰巢 / 顺丰)',
    category: '生活服务',
    access: 'auto',
    account: DEFAULT_EXPRESS_KEY && DEFAULT_EXPRESS_CUSTOMER ? '快递100 已配置' : '',
    note: '自动提取短信单号并盯派送预警；填入快递100 Key 可同步启用 MCP 查运费/时效',
    config: {
      key: DEFAULT_EXPRESS_KEY,
      customer: DEFAULT_EXPRESS_CUSTOMER,
      phoneTail: DEFAULT_EXPRESS_PHONE_TAIL,
      mcpEnabled: 'true',
    },
  },
  {
    id: 'shopping-cn',
    name: '国内电商与比价',
    category: '生活服务',
    access: 'approve',
    account: '淘宝 / 京东 / 美团',
    note: '浏览器检索与加购，下单付款前强制经 Sentinel 审批',
  },
  // 办公与日程
  {
    id: 'calendar-sync',
    name: '系统与云端日历',
    category: '办公与日程',
    access: 'approve',
    account: 'Android 本机日历',
    note: '读取日程用于早晚简报，新增日程前请求确认',
  },
  {
    id: 'feishu',
    name: '飞书 (日程 / 任务 / 机器人)',
    category: '办公与日程',
    access: 'read',
    account: DEFAULT_FEISHU_APP_ID ? '应用已配置' : DEFAULT_FEISHU_WEBHOOK ? 'Webhook' : '',
    note: '读取飞书日程与待办任务，支持群机器人 Webhook 推送',
    config: {
      appId: DEFAULT_FEISHU_APP_ID,
      appSecret: DEFAULT_FEISHU_APP_SECRET,
      webhookUrl: DEFAULT_FEISHU_WEBHOOK,
      calendarId: 'primary',
    },
  },
  {
    id: 'email-imap',
    name: '邮箱 (Gmail / QQ / 163)',
    category: '办公与日程',
    access: 'read',
    account: '',
    note: '扫描账单、验证码之外的行程与重要邮件',
  },
  {
    id: 'im-channels',
    name: '微信 / IM 消息通道',
    category: '办公与日程',
    access: 'read',
    account: '',
    note: '接收提醒与摘要，对外发消息前需经 Sentinel 审批',
  },
  // 影音与资讯
  {
    id: 'netease-music',
    name: '网易云音乐 (媒体感知与控制)',
    category: '影音与资讯',
    access: 'auto',
    account: '',
    note: '对话上方悬浮播放条/小球，实时显示正在播放并支持切歌控制',
  },
  {
    id: 'rss',
    name: 'RSS / RSSHub 订阅源',
    category: '影音与资讯',
    access: 'auto',
    account: '',
    note: '公众号、UP 主、论文与博客更新源，自动汇入早晚简报',
    config: {
      urls: DEFAULT_RSS_URLS,
      maxPerFeed: '3',
    },
  },
  {
    id: 'steam',
    name: 'Steam (愿望单与打折提醒)',
    category: '影音与资讯',
    access: 'auto',
    account: '',
    note: '监控关注游戏与公开愿望单降价打折，汇入早晚简报',
    config: {
      apiKey: DEFAULT_STEAM_KEY,
      steamId: DEFAULT_STEAM_ID,
      watchAppIds: DEFAULT_STEAM_APPS,
    },
  },
  {
    id: 'github',
    name: 'GitHub (PR / Actions CI / 通知)',
    category: '影音与资讯',
    access: 'read',
    account: DEFAULT_GITHUB_REPOS.split(/[\s,]+/).filter(Boolean)[0] || '',
    note: '监控未读通知、待处理 PR 和失败的 CI，汇入早晚简报',
    config: {
      token: DEFAULT_GITHUB_TOKEN,
      repos: DEFAULT_GITHUB_REPOS,
    },
  },
  // 系统与自动化
  {
    id: 'daily-briefing',
    name: '早晚主动简报',
    category: '系统与自动化',
    access: 'auto',
    account: '08:00 / 21:00 (Asia/Shanghai)',
    note: '汇总日程、天气、待取快递、记忆与订阅并推送手机',
  },
];

// Apply build-time full connectors JSON prefill (from private .env.local only)
const PREFILL_CONNECTORS_MAP = parseJsonObj<Record<string, { access?: CloudConnectorItem['access']; account?: string; config?: Record<string, string> }>>(
  import.meta.env.VITE_ZEST_CONNECTORS_PREFILL_JSON
);
for (let i = 0; i < DEFAULT_CLOUD_CONNECTORS.length; i++) {
  const def = DEFAULT_CLOUD_CONNECTORS[i];
  const pf = PREFILL_CONNECTORS_MAP[def.id];
  if (!pf) continue;
  DEFAULT_CLOUD_CONNECTORS[i] = {
    ...def,
    ...(pf.access ? { access: pf.access } : {}),
    ...(pf.account ? { account: pf.account } : {}),
    config: { ...(def.config || {}), ...(pf.config || {}) },
  };
}

export function mergeCloudConnectors(
  incoming: CloudConnectorItem[],
  defaults: CloudConnectorItem[] = DEFAULT_CLOUD_CONNECTORS
): CloudConnectorItem[] {
  const safeIncoming = Array.isArray(incoming) ? incoming.filter((it) => it && typeof it.id === 'string') : [];
  if (safeIncoming.length === 0) {
    return defaults.map((d) => ({
      ...d,
      ...(d.config ? { config: { ...d.config } } : {}),
    }));
  }

  const defMap = new Map(defaults.map((d) => [d.id, d]));
  const merged = safeIncoming.map((it) => {
    const def = defMap.get(it.id);
    if (!def) {
      return {
        ...it,
        ...(it.config ? { config: { ...it.config } } : {}),
      };
    }
    let mergedCfg: Record<string, string> | undefined;
    if (def.config || it.config) {
      mergedCfg = { ...(def.config || {}) };
      for (const [k, v] of Object.entries(it.config || {})) {
        const val = typeof v === 'string' ? v : String(v ?? '');
        if (val.trim() || !mergedCfg[k]?.trim()) {
          mergedCfg[k] = val;
        }
      }
    }
    return {
      ...def,
      ...it,
      category: def.category,
      account: it.account?.trim() ? it.account : (def.account || ''),
      ...(mergedCfg ? { config: mergedCfg } : {}),
    };
  });

  const existingIds = new Set(merged.map((it) => it.id));
  for (const def of defaults) {
    if (!existingIds.has(def.id)) {
      merged.push({
        ...def,
        ...(def.config ? { config: { ...def.config } } : {}),
      });
    }
  }
  return merged;
}

export const STORAGE_KEYS = {
  settings: 'cca.settings.v1',
  messages: 'cca.messages.v1',
  sideChats: 'cca.sidechats.v1',
  deepLinks: 'cca.deeplinks.v1',
  builtinPlugins: 'cca.plugins.builtin.v1',
  customPlugins: 'cca.plugins.custom.v1',
  installedPlugins: 'cca.plugins.claw.v1',
  dismissedPlugins: 'cca.plugins.claw.dismissed.v1',
  cloudConnectors: 'cca.connectors.v1',
  hubFeed: 'cca.hub.feed.v1',
  deliveredProactiveIds: 'cca.proactive.delivered.v1',
  plans: 'cca.plans.v1',
  collectedPickups: 'cca.pickups.collected.v1',
  completedCalendarEvents: 'cca.calendar.completed.v1',
  shareHistory: 'cca.share.history.v1',
  actionLogs: 'cca.notify.logs.v1',
} as const;
