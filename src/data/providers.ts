import type {
  CcaSettings,
  LlmRuntimeConfig,
  ModelPresetItem,
  ModelProviderPreset,
  PhoneAgentProtocol,
} from '../types/cca';

export const MODEL_PROVIDER_PRESETS: ModelProviderPreset[] = [
  {
    id: 'deepseek',
    name: 'DeepSeek',
    shortName: 'DeepSeek',
    baseUrl: 'https://api.deepseek.com/v1',
    keyPlaceholder: 'sk-...',
    keyGuideUrl: 'https://platform.deepseek.com/api_keys',
    description: 'DeepSeek V4.1 Flash 极速多模态 / V4 Pro 旗舰推理与写小程序首选',
    models: [
      { id: 'deepseek-flash', name: 'DeepSeek V4.1 Flash', supportsVision: true, supportsTools: true, reasoning: true, recommended: true, note: '极速多模态看图 · 1M 上下文 · 日常主力' },
      { id: 'deepseek-v4-pro', name: 'DeepSeek V4 Pro', supportsTools: true, reasoning: true, recommended: true, note: '旗舰推理 · 复杂 Agent / 写小程序首选' },
    ],
  },
  {
    id: 'qwen',
    name: '通义千问（阿里云百炼）',
    shortName: '通义千问',
    baseUrl: 'https://dashscope.aliyuncs.com/compatible-mode/v1',
    keyPlaceholder: 'sk-...',
    keyGuideUrl: 'https://bailian.console.aliyun.com/',
    description: '国内访问快，Qwen3.6 全系多模态与推理表现稳',
    models: [
      { id: 'qwen3.6-plus', name: 'Qwen 3.6 Plus', supportsVision: true, supportsTools: true, reasoning: true, recommended: true, note: '多模态旗舰主力' },
      { id: 'qwen3.6-max-preview', name: 'Qwen 3.6 Max', supportsTools: true, reasoning: true, note: '最强推理与编程' },
      { id: 'qwen3.6-flash', name: 'Qwen 3.6 Flash', supportsVision: true, supportsTools: true, note: '极速高性价比' },
      { id: 'qwen-plus', name: 'Qwen Plus', supportsTools: true, note: '兼容别名' },
    ],
  },
  {
    id: 'zhipu',
    name: '智谱 GLM（支持 AutoGLM）',
    shortName: '智谱',
    baseUrl: 'https://open.bigmodel.cn/api/paas/v4',
    keyPlaceholder: 'xxx.xxx',
    keyGuideUrl: 'https://open.bigmodel.cn/usercenter/apikeys',
    description: 'GLM-5.3 强推理 Agent 与原生 AutoGLM 手机代操作专用模型',
    models: [
      { id: 'glm-5.3', name: 'GLM-5.3', supportsTools: true, reasoning: true, recommended: true, note: '旗舰推理与 Agent' },
      { id: 'glm-5.3-flash', name: 'GLM-5.3 Flash', supportsTools: true, reasoning: true, recommended: true, note: '高速省钱' },
      { id: 'glm-5', name: 'GLM-5', supportsTools: true, reasoning: true, note: '通用主力' },
      { id: 'autoglm-phone', name: 'AutoGLM Phone', supportsVision: true, isGuiSpecialist: true, recommended: true, note: '手机代操作专用' },
    ],
  },
  {
    id: 'doubao',
    name: '火山方舟（豆包 / UI-TARS）',
    shortName: '豆包',
    baseUrl: 'https://ark.cn-beijing.volces.com/api/v3',
    keyPlaceholder: 'ark-api-key',
    keyGuideUrl: 'https://console.volcengine.com/ark',
    description: '国内低延迟，支持豆包 Seed 2.1 旗舰与 UI-TARS 视觉操控模型',
    models: [
      { id: 'doubao-seed-2-1-pro-260915', name: 'Doubao Seed 2.1 Pro', supportsVision: true, supportsTools: true, reasoning: true, recommended: true, note: '多模态旗舰 · 1M 上下文' },
      { id: 'doubao-seed-2-1-lite-260915', name: 'Doubao Seed 2.1 Lite', supportsVision: true, supportsTools: true, reasoning: true, note: '轻量高速' },
      { id: 'doubao-1-5-ui-tars-250428', name: 'UI-TARS 1.5', supportsVision: true, isGuiSpecialist: true, recommended: true, note: 'GUI 定位专用' },
    ],
  },
  {
    id: 'kimi',
    name: 'Kimi（Moonshot）',
    shortName: 'Kimi',
    baseUrl: 'https://api.moonshot.cn/v1',
    keyPlaceholder: 'sk-...',
    keyGuideUrl: 'https://platform.moonshot.cn/console/api-keys',
    description: '原生多模态长上下文 Agent 与自然中文表达',
    models: [
      { id: 'kimi-k3.1-pro', name: 'Kimi K3.1 Pro', supportsVision: true, supportsTools: true, reasoning: true, recommended: true, note: '旗舰视觉 Agent' },
      { id: 'kimi-k3.1-pro-highspeed', name: 'Kimi K3.1 Pro Fast', supportsVision: true, supportsTools: true, reasoning: true, note: '高速版' },
      { id: 'kimi-k2.5', name: 'Kimi K2.5', supportsVision: true, supportsTools: true, reasoning: true, note: '稳定均衡' },
    ],
  },
  {
    id: 'siliconflow',
    name: '硅基流动 SiliconFlow',
    shortName: '硅基流动',
    baseUrl: 'https://api.siliconflow.cn/v1',
    keyPlaceholder: 'sk-...',
    keyGuideUrl: 'https://cloud.siliconflow.cn/account/ak',
    description: '一站式聚合 DeepSeek V4 / Qwen3 开源旗舰',
    models: [
      { id: 'deepseek-ai/DeepSeek-V4-Pro', name: 'DeepSeek V4 Pro', supportsTools: true, reasoning: true, recommended: true, note: '复杂工程主力' },
      { id: 'deepseek-ai/DeepSeek-V4.1-Flash', name: 'DeepSeek V4.1 Flash', supportsVision: true, supportsTools: true, reasoning: true, recommended: true, note: '极速多模态' },
      { id: 'Qwen/Qwen3-Coder-480B-A35B-Instruct', name: 'Qwen3 Coder 480B', supportsTools: true, note: '编程专精' },
      { id: 'Qwen/Qwen3-VL-32B-Instruct', name: 'Qwen3-VL 32B', supportsVision: true, supportsTools: true, note: '看屏推荐' },
    ],
  },
  {
    id: 'openai',
    name: 'OpenAI',
    shortName: 'OpenAI',
    baseUrl: 'https://api.openai.com/v1',
    keyPlaceholder: 'sk-proj-...',
    keyGuideUrl: 'https://platform.openai.com/api-keys',
    description: 'GPT-6 全系原生多模态与强 Agentic 编程',
    models: [
      { id: 'gpt-6.3-astra', name: 'GPT-6.3 Astra', supportsVision: true, supportsTools: true, reasoning: true, recommended: true, note: '旗舰推理与编程' },
      { id: 'gpt-6.2-sol', name: 'GPT-6.2 Sol', supportsVision: true, supportsTools: true, reasoning: true, recommended: true, note: '均衡主力' },
      { id: 'gpt-6-luna', name: 'GPT-6 Luna', supportsVision: true, supportsTools: true, note: '极速轻量' },
    ],
  },
  {
    id: 'gemini',
    name: 'Google Gemini',
    shortName: 'Gemini',
    baseUrl: 'https://generativelanguage.googleapis.com/v1beta/openai',
    keyPlaceholder: 'AIza...',
    keyGuideUrl: 'https://aistudio.google.com/apikey',
    description: 'Gemini 4 / 3.8 Flash 原生多模态、高速度与强推理',
    models: [
      { id: 'gemini-4-argon', name: 'Gemini 4 Argon', supportsVision: true, supportsTools: true, reasoning: true, recommended: true, note: '旗舰重推理与 Agent' },
      { id: 'gemini-4-neon', name: 'Gemini 4 Neon', supportsVision: true, supportsTools: true, reasoning: true, note: '高速强编程' },
      { id: 'gemini-3.8-flash', name: 'Gemini 3.8 Flash', supportsVision: true, supportsTools: true, reasoning: true, recommended: true, note: '日常极速多模态' },
    ],
  },
  {
    id: 'openrouter',
    name: 'OpenRouter（聚合全球模型）',
    shortName: 'OpenRouter',
    baseUrl: 'https://openrouter.ai/api/v1',
    keyPlaceholder: 'sk-or-v1-...',
    keyGuideUrl: 'https://openrouter.ai/keys',
    description: '一个 Key 畅用 Claude 5 / GPT-6 / Gemini 4 / DeepSeek V4',
    models: [
      { id: 'anthropic/claude-sonnet-5-6', name: 'Claude Sonnet 5.6', supportsVision: true, supportsTools: true, reasoning: true, recommended: true, note: '均衡主力' },
      { id: 'anthropic/claude-fable-5-2', name: 'Claude Fable 5.2', supportsVision: true, supportsTools: true, reasoning: true, note: '顶级编程推理' },
      { id: 'openai/gpt-6.3-astra', name: 'GPT-6.3 Astra', supportsVision: true, supportsTools: true, reasoning: true },
      { id: 'google/gemini-4-argon', name: 'Gemini 4 Argon', supportsVision: true, supportsTools: true, reasoning: true },
      { id: 'deepseek/deepseek-v4-pro', name: 'DeepSeek V4 Pro', supportsTools: true, reasoning: true },
    ],
  },
  {
    id: 'custom',
    name: '自定义 OpenAI 兼容接口',
    shortName: '自定义',
    baseUrl: '',
    keyPlaceholder: '可留空（本地 vLLM / Ollama）',
    description: '接入任意中转站、Ollama、vLLM、LM Studio 或自建 AutoGLM',
    models: [],
  },
];

export function getProviderPreset(providerId: string): ModelProviderPreset {
  return MODEL_PROVIDER_PRESETS.find((p) => p.id === providerId) || MODEL_PROVIDER_PRESETS[0];
}

export function getModelPreset(providerId: string, modelId: string): ModelPresetItem | undefined {
  return getProviderPreset(providerId).models.find((m) => m.id === modelId);
}

export function normalizeChatCompletionsUrl(baseUrl: string): string {
  const clean = (baseUrl || '').trim().replace(/\/+$/, '');
  if (!clean) return '';
  if (/\/chat\/completions$/i.test(clean)) return clean;
  if (/\/v\d+(?:\/openai)?$/i.test(clean)) return `${clean}/chat/completions`;
  return `${clean}/chat/completions`;
}

export function detectPhoneProtocol(modelId: string, hint: PhoneAgentProtocol = 'auto'): 'som' | 'autoglm' {
  if (hint === 'autoglm') return 'autoglm';
  if (hint === 'som') return 'som';
  if (/autoglm[-_ ]?phone|autoglm-gui|ui-tars|os-atlas/i.test(modelId || '')) {
    return 'autoglm';
  }
  return 'som';
}

const LEGACY_MODEL_ALIASES: Record<string, Record<string, string>> = {
  deepseek: {
    'deepseek-chat': 'deepseek-flash',
    'deepseek-reasoner': 'deepseek-v4-pro',
    'deepseek-v4-flash': 'deepseek-flash',
  },
};

function migrateModelId(providerId: string, modelId: string): string {
  const clean = (modelId || '').trim();
  return LEGACY_MODEL_ALIASES[providerId]?.[clean] || clean;
}

export function resolveActiveChatLlm(settings: CcaSettings): LlmRuntimeConfig | null {
  const providerId = settings.activeProviderId || 'deepseek';
  if (providerId === 'custom') {
    const baseUrl = (settings.customBaseUrl || '').trim().replace(/\/+$/, '');
    const model = (settings.customModelId || settings.activeModelId || '').trim();
    if (!baseUrl || !model) return null;
    return {
      providerId: 'custom',
      providerName: '自定义接口',
      baseUrl,
      apiKey: (settings.providerKeys?.custom || '').trim(),
      model,
      supportsVision: true,
      supportsTools: true,
      reasoning: /pro|reasoner|think|r1|v4|glm-5|gpt-6|gemini-4|claude|k3|seed-2/i.test(model),
      reasoningEffort: settings.reasoningEffort || 'auto',
    };
  }
  const preset = getProviderPreset(providerId);
  const apiKey = (settings.providerKeys?.[providerId] || '').trim();
  const rawModel = (settings.activeModelId || preset.models[0]?.id || '').trim();
  const model = migrateModelId(preset.id, rawModel);
  if (!apiKey || !model) return null;
  const meta = preset.models.find((m) => m.id === model);
  return {
    providerId: preset.id,
    providerName: preset.shortName,
    baseUrl: preset.baseUrl,
    apiKey,
    model,
    supportsVision: meta?.supportsVision,
    supportsTools: meta?.supportsTools !== false,
    reasoning: meta?.reasoning ?? /pro|reasoner|think|r1|v4|glm-5|gpt-6|gemini-4|claude|k3|seed-2/i.test(model),
    reasoningEffort: settings.reasoningEffort || 'auto',
  };
}

/**
 * Resolve the normal vision model for phone-agent fallback:
 * 1. Explicit visionProviderId + visionModelId if configured with key
 * 2. Active chat model if it supports vision
 * 3. Any configured provider key that has a vision-capable preset model
 * 4. Fall back to active chat model itself (best-effort text+node mode)
 */
export function resolveNormalVisionLlm(settings: CcaSettings): LlmRuntimeConfig | null {
  if (settings.visionProviderId && settings.visionModelId) {
    const vp = getProviderPreset(settings.visionProviderId);
    const vKey = (settings.providerKeys?.[vp.id] || '').trim();
    const vBase = vp.id === 'custom' ? (settings.customBaseUrl || '').trim() : vp.baseUrl;
    if (vBase && settings.visionModelId.trim() && (vp.id === 'custom' || vKey)) {
      return {
        providerId: vp.id,
        providerName: vp.shortName,
        baseUrl: vBase.replace(/\/+$/, ''),
        apiKey: vKey,
        model: settings.visionModelId.trim(),
        supportsVision: true,
        protocol: detectPhoneProtocol(settings.visionModelId, 'som'),
      };
    }
  }

  const active = resolveActiveChatLlm(settings);
  if (active && active.supportsVision) {
    return { ...active, protocol: 'som' };
  }

  // Auto-pick first vision model among providers that already have an API key
  for (const preset of MODEL_PROVIDER_PRESETS) {
    if (preset.id === 'custom') continue;
    const key = (settings.providerKeys?.[preset.id] || '').trim();
    if (!key) continue;
    const vm = preset.models.find((m) => m.supportsVision && !m.isGuiSpecialist) || preset.models.find((m) => m.supportsVision);
    if (vm) {
      return {
        providerId: preset.id,
        providerName: preset.shortName,
        baseUrl: preset.baseUrl,
        apiKey: key,
        model: vm.id,
        supportsVision: true,
        protocol: 'som',
      };
    }
  }

  return active ? { ...active, protocol: 'som' } : null;
}

/**
 * Resolve optional advanced dedicated GUI phone-agent model (AutoGLM / UI-TARS / custom).
 * Returns undefined when disabled or incomplete so caller seamlessly uses normal vision model.
 */
export function resolveAdvancedPhoneLlm(settings: CcaSettings): {
  enabled: true;
  baseUrl: string;
  apiKey?: string;
  model: string;
  protocol: PhoneAgentProtocol;
} | undefined {
  if (!settings.phoneAgentAdvancedEnabled) return undefined;
  const protocol = settings.phoneAgentProtocol || 'auto';

  const customBase = (settings.phoneAgentApiBaseUrl || '').trim().replace(/\/+$/, '');
  const customModel = (settings.phoneAgentCustomModel || '').trim();
  if (customBase && customModel) {
    return {
      enabled: true,
      baseUrl: customBase,
      apiKey: (settings.phoneAgentApiKey || '').trim() || undefined,
      model: customModel,
      protocol,
    };
  }

  const pid = (settings.phoneAgentProviderId || '').trim();
  const mid = (settings.phoneAgentModelRef || '').trim();
  if (pid && mid) {
    const preset = getProviderPreset(pid);
    const key = (settings.providerKeys?.[pid] || '').trim();
    const base = pid === 'custom' ? (settings.customBaseUrl || '').trim().replace(/\/+$/, '') : preset.baseUrl;
    if (base && (pid === 'custom' || key)) {
      return {
        enabled: true,
        baseUrl: base,
        apiKey: key || undefined,
        model: mid,
        protocol,
      };
    }
  }

  return undefined;
}
