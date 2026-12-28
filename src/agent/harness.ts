import { buildApprovalCardFromTool, needsCreationApproval, toolCallToCcaAction } from '../services/approvalCards';
import { describeBuiltinToolStep, executeBuiltinTool, isBuiltinTool, type BuiltinToolExecContext } from '../services/builtinTools';
import { callMcpTool } from '../services/mcpClient';
import type {
  CcaAction,
  ChatMessage,
  LlmRuntimeConfig,
  McpToolDefinition,
  PendingMcpConfirm,
  ThinkingStep,
  ToolConfirmDecision,
} from '../types/cca';
import { parseToolCallArgs } from './argRepair';
import { classifyAgentMode, PLUGIN_BUILDER_SKILL_PROMPT, routeToolsForMode, type AgentMode } from './toolRouter';
import { saveAgentTrace, type AgentTraceEvent } from './traceStore';

export interface HarnessToolCall {
  index: number;
  id: string;
  name: string;
  arguments: string;
}

export interface HarnessTurnResult {
  content: string;
  reasoningContent?: string;
  toolCalls: HarnessToolCall[];
  finishReason?: string;
  error?: string;
}

export interface HarnessCallbacks {
  onDelta: (text: string) => void;
  onThinkingDelta?: (text: string) => void;
  onStep?: (step: ThinkingStep) => void;
  onFoldInterimToThinking?: (interimText: string) => void;
  onReplaceContent?: (newContent: string) => void;
  onTruncated?: () => void;
  onProposeCard?: (action: CcaAction) => void;
  onConfirmTool?: (confirm: Omit<PendingMcpConfirm, 'resolve'>) => Promise<ToolConfirmDecision>;
  onDone: () => void;
  onError: (message: string) => void;
}

export interface HarnessRunOptions {
  cfg: LlmRuntimeConfig;
  recentMessages: ChatMessage[];
  lastUserText: string;
  apiMessages: Array<Record<string, unknown>>;
  allTools: McpToolDefinition[];
  builtinToolCtx?: BuiltinToolExecContext;
  abortedRef: { value: boolean };
  callbacks: HarnessCallbacks;
  stripLengthLimitNotice: (text: string) => { text: string; hadNotice: boolean };
  flushSplitter: () => void;
  runSingleTurn: (params: {
    cfg: LlmRuntimeConfig;
    apiMessages: Array<Record<string, unknown>>;
    tools: McpToolDefinition[];
    reasoningEffort?: 'none' | 'low' | 'high' | 'max';
  }) => Promise<HarnessTurnResult>;
}

const MODE_LABELS: Record<AgentMode, string> = {
  chat: '对话模式',
  plugin_builder: '微插件工程模式',
  data_ops: '本地数据模式',
};

function resolveEffectiveEffort(
  cfg: LlmRuntimeConfig,
  mode: AgentMode
): 'none' | 'low' | 'high' | 'max' | undefined {
  const pref = cfg.reasoningEffort || 'auto';
  if (pref === 'none' || pref === 'low' || pref === 'high' || pref === 'max') {
    return pref;
  }
  // Auto policy across ALL providers: elevate to high thinking in plugin_builder mode for reasoning-capable models
  if (
    mode === 'plugin_builder' &&
    (cfg.reasoning ||
      cfg.providerId === 'deepseek' ||
      /pro|reasoner|think|r1|v4|deepseek-flash|glm-5|gpt-6|gemini-4|claude|k3|seed-2|qwen3\.6/i.test(cfg.model))
  ) {
    return 'high';
  }
  return undefined;
}

/**
 * Context compaction: fold superseded large `zest_plugin_save` HTML payloads and superseded
 * `zest_plugin_get` tool responses so iterative repairs stay razor-sharp without forcing redundant re-reads.
 */
export function compactApiMessages(
  messages: Array<Record<string, unknown>>,
  currentRound: number
): { compacted: Array<Record<string, unknown>>; savedChars: number } {
  if (currentRound < 2 || messages.length < 6) {
    return { compacted: messages, savedChars: 0 };
  }
  let savedChars = 0;
  // Keep the most recent 4 messages completely intact
  const protectedFrom = Math.max(1, messages.length - 4);
  const totalChars = messages.reduce((sum, m) => sum + JSON.stringify(m).length, 0);

  // Track every zest_plugin_get call and the latest get/save/patch index per plugin id
  const callIdToPluginId = new Map<string, string>();
  const callIdToIdx = new Map<string, number>();
  const latestPluginOpIdx = new Map<string, number>();
  messages.forEach((msg, idx) => {
    if (msg.role !== 'assistant' || !Array.isArray(msg.tool_calls)) return;
    for (const tc of msg.tool_calls as Array<Record<string, unknown>>) {
      const fn = tc.function as { name?: string; arguments?: string } | undefined;
      if (!fn?.name) continue;
      if (
        fn.name !== 'zest_plugin_get' &&
        fn.name !== 'zest_plugin_save' &&
        fn.name !== 'zest_plugin_patch'
      ) {
        continue;
      }
      let pluginId = '__unknown__';
      if (typeof fn.arguments === 'string') {
        try {
          const parsed = JSON.parse(fn.arguments) as { id?: string };
          if (parsed.id) pluginId = String(parsed.id);
        } catch {
          pluginId = fn.arguments.match(/"id"\s*:\s*"([^"]+)"/)?.[1] || '__unknown__';
        }
      }
      latestPluginOpIdx.set(pluginId, idx);
      if (fn.name === 'zest_plugin_get' && typeof tc.id === 'string') {
        callIdToPluginId.set(tc.id, pluginId);
        callIdToIdx.set(tc.id, idx);
      }
    }
  });

  const compacted = messages.map((msg, idx) => {
    if (idx >= protectedFrom) return msg;

    if (msg.role === 'assistant' && Array.isArray(msg.tool_calls)) {
      const nextCalls = (msg.tool_calls as Array<Record<string, unknown>>).map((tc) => {
        const fn = tc.function as { name?: string; arguments?: string } | undefined;
        if (fn?.name === 'zest_plugin_save' && typeof fn.arguments === 'string' && fn.arguments.length > 600) {
          savedChars += fn.arguments.length - 120;
          let summaryName = '';
          try {
            const parsed = JSON.parse(fn.arguments) as { id?: string; name?: string };
            summaryName = parsed.name || parsed.id || '';
          } catch {
            summaryName = fn.arguments.match(/"id"\s*:\s*"([^"]+)"/)?.[1] || '';
          }
          return {
            ...tc,
            function: {
              ...fn,
              arguments: JSON.stringify({
                id: summaryName || 'plugin',
                html: `[已折叠旧版插件源码，共 ${fn.arguments.length} 字符，请以最新保存或 zest_plugin_get 为准]`,
              }),
            },
          };
        }
        return tc;
      });
      return { ...msg, tool_calls: nextCalls };
    }

    if (msg.role === 'tool' && typeof msg.tool_call_id === 'string' && callIdToPluginId.has(msg.tool_call_id)) {
      const pluginId = callIdToPluginId.get(msg.tool_call_id)!;
      const callIdx = callIdToIdx.get(msg.tool_call_id) ?? idx;
      const superseded = (latestPluginOpIdx.get(pluginId) ?? callIdx) > callIdx;
      const content = typeof msg.content === 'string' ? msg.content : '';
      if (content.length > 900 && (superseded || totalChars > 32000)) {
        savedChars += content.length - 80;
        return {
          ...msg,
          content: `[已折叠较早轮次读取的插件源码（共 ${content.length} 字符），需要再次修改请重新调用 zest_plugin_get]`,
        };
      }
    }
    return msg;
  });

  return { compacted, savedChars };
}

export async function runAgentHarness(opts: HarnessRunOptions): Promise<void> {
  const {
    cfg,
    recentMessages,
    lastUserText,
    apiMessages,
    allTools,
    builtinToolCtx,
    abortedRef,
    callbacks,
    stripLengthLimitNotice,
    flushSplitter,
    runSingleTurn,
  } = opts;

  const startedAt = Date.now();
  const traceId = `tr-${startedAt}-${Math.random().toString(36).slice(2, 6)}`;
  const mode = classifyAgentMode(lastUserText, recentMessages);
  const routedTools = routeToolsForMode(mode, allTools, lastUserText);
  const effectiveEffort = resolveEffectiveEffort(cfg, mode);
  const maxRounds = mode === 'plugin_builder' ? 10 : 8;
  const traceEvents: AgentTraceEvent[] = [];
  let autoRepairs = 0;
  let totalCompactedChars = 0;
  let roundsUsed = 0;
  const failureCounts = new Map<string, number>();

  const pushTrace = (kind: AgentTraceEvent['kind'], label: string, detail?: string) => {
    traceEvents.push({ at: Date.now(), kind, label, ...(detail ? { detail: detail.slice(0, 260) } : {}) });
  };

  pushTrace('mode', `${MODE_LABELS[mode]} · 路由 ${routedTools.length}/${allTools.length} 个工具`, effectiveEffort ? `reasoning_effort=${effectiveEffort}` : undefined);

  // Inject specialized engineering contract only for plugin_builder mode (keeps everyday chat prompt lean)
  if (mode === 'plugin_builder' && apiMessages[0]?.role === 'system' && typeof apiMessages[0].content === 'string') {
    apiMessages[0] = {
      ...apiMessages[0],
      content: `${apiMessages[0].content}\n\n${PLUGIN_BUILDER_SKILL_PROMPT}`,
    };
    const now = Date.now();
    callbacks.onStep?.({
      id: 'harness-mode',
      kind: 'status',
      label: `已进入微插件工程模式 · ${routedTools.length} 个工具`,
      detail: effectiveEffort ? `思考强度 ${effectiveEffort}` : undefined,
      status: 'done',
      startedAt: now,
      endedAt: now,
    });
  }

  const finalizeTrace = (ok: boolean, error?: string) => {
    saveAgentTrace({
      id: traceId,
      startedAt,
      durationMs: Math.max(0, Date.now() - startedAt),
      model: cfg.model,
      mode,
      reasoningEffort: effectiveEffort,
      routedToolsCount: routedTools.length,
      rounds: roundsUsed,
      autoRepairs,
      ...(totalCompactedChars > 0 ? { compactedChars: totalCompactedChars } : {}),
      ok,
      ...(error ? { error } : {}),
      userPromptPreview: String(lastUserText || '').replace(/\s+/g, ' ').slice(0, 90),
      events: traceEvents,
    });
  };

  let autoContinueCount = 0;
  let combinedAnswer = '';

  for (let round = 0; round < maxRounds; round++) {
    if (abortedRef.value) {
      finalizeTrace(false, '用户中断');
      return;
    }
    roundsUsed = round + 1;
    const turnStepId = `llm-turn-${round}`;
    const turnStart = Date.now();
    callbacks.onStep?.({
      id: turnStepId,
      kind: 'think',
      label: round === 0 ? '正在理解问题并构思回答' : '正在整理工具结果并继续',
      detail: cfg.model,
      status: 'running',
      startedAt: turnStart,
    });

    const { compacted: turnMessages, savedChars } = compactApiMessages(apiMessages, round);
    if (savedChars > 0) {
      totalCompactedChars += savedChars;
      pushTrace('compact', `已折叠旧版插件源码上下文`, `节省 ${savedChars} 字符`);
    }

    const res = await runSingleTurn({
      cfg,
      apiMessages: turnMessages,
      tools: routedTools,
      reasoningEffort: effectiveEffort,
    });

    callbacks.onStep?.({
      id: turnStepId,
      kind: 'think',
      label: round === 0 ? '已完成核心思考' : '已完成工具结果分析',
      detail: cfg.model,
      status: 'done',
      startedAt: turnStart,
      endedAt: Date.now(),
    });

    if (abortedRef.value) {
      finalizeTrace(false, '用户中断');
      return;
    }

    if (res.error) {
      pushTrace('error', '模型请求失败', res.error);
      finalizeTrace(false, res.error);
      callbacks.onError(res.error);
      return;
    }

    if (!res.toolCalls || res.toolCalls.length === 0) {
      flushSplitter();
      const { text: cleanedTurn, hadNotice } = stripLengthLimitNotice(res.content);
      if (hadNotice) {
        callbacks.onReplaceContent?.(combinedAnswer + cleanedTurn);
      }
      const hitLength = res.finishReason === 'length' || hadNotice;
      if (hitLength && cleanedTurn.trim().length > 0 && autoContinueCount < 2) {
        autoContinueCount += 1;
        combinedAnswer += cleanedTurn;
        pushTrace('continue', `触发无缝自动续写 #${autoContinueCount}`);
        callbacks.onStep?.({
          id: `auto-continue-${autoContinueCount}`,
          kind: 'think',
          label: '内容较长，正在无缝续写…',
          status: 'running',
          startedAt: Date.now(),
        });
        apiMessages.push({ role: 'assistant', content: cleanedTurn });
        apiMessages.push({
          role: 'user',
          content: '请紧接上文中断的地方无缝继续输出，不要重复已写的内容，也不要额外解释。',
        });
        continue;
      }
      if (hitLength) {
        callbacks.onTruncated?.();
      }
      finalizeTrace(true);
      callbacks.onDone();
      return;
    }

    // Fold interim narration ("我先看看手机里...") into thinking so main bubble stays crisp
    if (res.content && res.content.trim()) {
      flushSplitter();
      callbacks.onFoldInterimToThinking?.(res.content.trim());
    }

    // DeepSeek V4 / R1 compliance: echo reasoning_content on tool-calling assistant messages
    const assistantTurnMsg: Record<string, unknown> = {
      role: 'assistant',
      content: res.content || null,
      tool_calls: res.toolCalls.map((tc) => ({
        id: tc.id || `call_${round}_${tc.index}`,
        type: 'function',
        function: { name: tc.name, arguments: tc.arguments || '{}' },
      })),
    };
    if (res.reasoningContent && res.reasoningContent.trim()) {
      assistantTurnMsg.reasoning_content = res.reasoningContent;
    }
    apiMessages.push(assistantTurnMsg);

    for (const tc of res.toolCalls) {
      const callId = tc.id || `call_${round}_${tc.index}`;
      const def = routedTools.find((t) => t.openAiName === tc.name) || allTools.find((t) => t.openAiName === tc.name);
      if (!def) {
        pushTrace('error', `未知工具 ${tc.name}`);
        apiMessages.push({ role: 'tool', tool_call_id: callId, content: `未找到对应工具：${tc.name}` });
        continue;
      }

      const parsedRes = parseToolCallArgs(def.toolName, tc.arguments);
      if (!parsedRes.ok) {
        autoRepairs += 1;
        pushTrace('arg_repair', `参数解析失败已打回自修：${def.toolName}`, parsedRes.error);
        const failKey = `${def.toolName}:__parse_error__`;
        const count = (failureCounts.get(failKey) || 0) + 1;
        failureCounts.set(failKey, count);
        const errHint =
          count >= 2
            ? '\n提示：你已连续两次输出损坏的 JSON 参数，请精简 HTML/字符串并确保引号与换行符正确转义后重试。'
            : '';
        apiMessages.push({
          role: 'tool',
          tool_call_id: callId,
          content: `TOOL_ARG_PARSE_ERROR: ${def.toolName} 参数 JSON 无效（${parsedRes.error}）。片段预览：${parsedRes.preview}\n请修正 JSON 格式后重新调用。${errHint}`,
        });
        continue;
      }
      if (parsedRes.repaired) {
        autoRepairs += 1;
        pushTrace('arg_repair', `已自动修复工具参数 JSON：${def.toolName}`);
      }

      const args = parsedRes.args;
      const stepId = `mcp-${Date.now()}-${tc.index}`;
      const stepStart = Date.now();
      const isBuiltin = isBuiltinTool(def);
      const liveLabel = isBuiltin ? describeBuiltinToolStep(def.toolName, args) : `调用 ${def.serverName}`;
      pushTrace('tool_call', liveLabel, def.toolName);
      callbacks.onStep?.({
        id: stepId,
        kind: 'tool',
        label: liveLabel,
        detail: def.toolName,
        status: 'running',
        startedAt: stepStart,
      });

      const isCreationConfirm = isBuiltin && needsCreationApproval(def.toolName, args);
      if (isCreationConfirm && callbacks.onProposeCard) {
        const cardAction = toolCallToCcaAction(def.toolName, args);
        if (cardAction) {
          const previewCard = buildApprovalCardFromTool(def.toolName, def.serverName, args);
          callbacks.onProposeCard(cardAction);
          callbacks.onStep?.({
            id: stepId,
            kind: 'tool',
            label: `已生成卡片：${previewCard.categoryLabel}`,
            detail: previewCard.heroTime ? `${previewCard.heroTime} · ${previewCard.headline}` : previewCard.headline,
            status: 'done',
            startedAt: stepStart,
            endedAt: Date.now(),
          });
          pushTrace('tool_result', `已生成内联卡片 ${def.toolName}`);
          apiMessages.push({
            role: 'tool',
            tool_call_id: callId,
            content: `已在聊天消息下方为用户生成「${previewCard.categoryLabel}」内联操作卡片（等待用户点击卡片按钮执行，尚未执行）。请用 1~2 句简短自然的话告诉用户直接点下方卡片即可，不要再文字反问「可以吗 / 回一句设」，也不要说「已取消」或「已设好」。`,
          });
          continue;
        }
      }

      let approved = true;
      let effectiveArgs = args;
      if ((def.sensitive || isCreationConfirm) && callbacks.onConfirmTool) {
        const previewCard = isCreationConfirm
          ? buildApprovalCardFromTool(def.toolName, def.serverName, args)
          : null;
        if (previewCard) {
          callbacks.onStep?.({
            id: stepId,
            kind: 'tool',
            label: `等待你确认：${previewCard.categoryLabel}`,
            detail: previewCard.heroTime ? `${previewCard.heroTime} · ${previewCard.headline}` : previewCard.headline,
            status: 'running',
            startedAt: stepStart,
          });
        }
        const decision = await callbacks.onConfirmTool({
          id: stepId,
          toolName: def.toolName,
          serverName: def.serverName,
          args,
          confirmMode: isCreationConfirm ? 'creation' : 'mcp',
          reason: isCreationConfirm
            ? `请确认是否创建这条${previewCard?.categoryLabel || def.serverName}`
            : `${def.serverName} 即将执行下单/叫车/预订或取消等敏感操作，请确认后继续`,
        });
        if (typeof decision === 'boolean') {
          approved = decision;
        } else {
          approved = Boolean(decision?.approved);
          if (decision?.editedArgs) {
            effectiveArgs = decision.editedArgs;
          }
        }
      }

      if (!approved) {
        callbacks.onStep?.({
          id: stepId,
          kind: 'tool',
          label: isCreationConfirm ? '已拒绝创建' : `已取消 ${def.serverName}`,
          status: 'done',
          startedAt: stepStart,
          endedAt: Date.now(),
        });
        pushTrace('tool_result', isCreationConfirm ? `用户拒绝创建 ${def.toolName}` : `用户取消 ${def.toolName}`);
        apiMessages.push({
          role: 'tool',
          tool_call_id: callId,
          content: isCreationConfirm
            ? '用户已在审批卡片中拒绝本次创建操作，未执行创建。请尊重用户选择，友好简短回应，切勿重复调用该工具。'
            : '用户已取消本次操作，请不要再重复调用，友好告知用户即可。',
        });
        continue;
      }

      const toolRes = isBuiltin
        ? await executeBuiltinTool(def, effectiveArgs, builtinToolCtx || { connectors: [] })
        : await callMcpTool(def, effectiveArgs);

      let resultText = toolRes.text;
      if (!toolRes.ok) {
        const isVerifyFail = resultText.includes('PLUGIN_VERIFY_FAILED');
        if (isVerifyFail) {
          autoRepairs += 1;
          pushTrace('verify_fail', `插件沙箱自检未通过，已打回自修`, resultText.slice(0, 200));
        } else {
          pushTrace('tool_result', `工具返回错误：${def.toolName}`, resultText.slice(0, 180));
        }
        const sig = `${def.toolName}:${JSON.stringify(args).slice(0, 120)}`;
        const count = (failureCounts.get(sig) || 0) + 1;
        failureCounts.set(sig, count);
        if (count >= 2) {
          pushTrace('loop_guard', `检测到重复失败调用：${def.toolName}`, `count=${count}`);
          resultText += '\n[Loop Guard] 检测到完全相同的失败调用已重复出现，请务必换一种实现方式或先排查根因，不要原样重试。';
        }
      } else {
        if (def.toolName === 'zest_plugin_plan') {
          pushTrace('plan', `完成插件架构规划`, String(args.name || args.id || ''));
        } else if (def.toolName === 'zest_plugin_save' || def.toolName === 'zest_plugin_patch') {
          pushTrace('verify_pass', `插件通过沙箱自检并保存`, String(args.id || ''));
        } else {
          pushTrace('tool_result', `工具成功：${def.toolName}`, resultText.slice(0, 120));
        }
      }

      callbacks.onStep?.({
        id: stepId,
        kind: 'tool',
        label: toolRes.ok
          ? isBuiltin ? liveLabel.replace(/^正在/, '已完成：') : `${def.serverName} 返回结果`
          : resultText.includes('PLUGIN_VERIFY_FAILED')
            ? '沙箱自检发现问题，正在让模型自修'
            : `${def.serverName} 执行未通过`,
        detail: def.toolName,
        status: 'done',
        startedAt: stepStart,
        endedAt: Date.now(),
      });
      apiMessages.push({ role: 'tool', tool_call_id: callId, content: resultText });
    }
  }

  flushSplitter();
  finalizeTrace(true, '达到最大工具调用轮次');
  callbacks.onDone();
}
