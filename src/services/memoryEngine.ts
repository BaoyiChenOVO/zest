import { ccaBridge, isNativeAndroid } from '../bridge/ccaBridge';
import type {
  ChatMessage,
  LocalMemoryStore,
  MemoryCategory,
  MemoryEpisodeSummary,
  MemoryFactItem,
} from '../types/cca';

export const MEMORY_STORAGE_KEY = 'xcc.memory.v1';
const MAX_FACTS = 120;
const MAX_EPISODES = 60;
const MAX_NATIVE_FACTS = 2000;
const MAX_NATIVE_EPISODES = 500;
const MAX_PROMPT_CHARS = 2600;

export const MEMORY_CATEGORY_LABELS: Record<MemoryCategory, string> = {
  preference: '口味与偏好',
  profile: '个人资料',
  address: '常用地址',
  schedule: '作息与习惯',
  relation: '家人朋友',
  habit: '长期目标',
  other: '其他记忆',
};

const DEFAULT_SOUL_PERSONA = '温暖、松弛、口语化的随身伙伴「Zest」，像靠谱老朋友一样先照顾情绪和实用结果。';

export function createEmptyMemoryStore(): LocalMemoryStore {
  return {
    version: 1,
    userProfile: '',
    soulPersona: DEFAULT_SOUL_PERSONA,
    facts: [],
    episodes: [],
    updatedAt: Date.now(),
  };
}

export function loadMemoryStore(): LocalMemoryStore {
  try {
    const raw = localStorage.getItem(MEMORY_STORAGE_KEY);
    if (!raw) return createEmptyMemoryStore();
    const parsed = JSON.parse(raw) as Partial<LocalMemoryStore>;
    const rawSoul = typeof parsed.soulPersona === 'string' ? parsed.soulPersona : DEFAULT_SOUL_PERSONA;
    const soulPersona = /「小脆橙」|「星柚」/.test(rawSoul) ? DEFAULT_SOUL_PERSONA : rawSoul;
    return {
      version: 1,
      userProfile: typeof parsed.userProfile === 'string' ? parsed.userProfile : '',
      soulPersona,
      facts: Array.isArray(parsed.facts) ? parsed.facts.slice(0, MAX_FACTS) : [],
      episodes: Array.isArray(parsed.episodes) ? parsed.episodes.slice(0, MAX_EPISODES) : [],
      updatedAt: typeof parsed.updatedAt === 'number' ? parsed.updatedAt : Date.now(),
    };
  } catch {
    return createEmptyMemoryStore();
  }
}

export function saveMemoryStore(store: LocalMemoryStore): LocalMemoryStore {
  const next: LocalMemoryStore = {
    ...store,
    facts: store.facts.slice(0, MAX_FACTS),
    episodes: store.episodes.slice(0, MAX_EPISODES),
    updatedAt: Date.now(),
  };
  try {
    localStorage.setItem(MEMORY_STORAGE_KEY, JSON.stringify(next));
  } catch {
    // Drop oldest non-pinned episodes if quota exceeded
    const trimmed = { ...next, episodes: next.episodes.slice(0, 20) };
    try { localStorage.setItem(MEMORY_STORAGE_KEY, JSON.stringify(trimmed)); } catch {}
  }
  return next;
}

function normalizeFactText(text: string): string {
  return String(text || '').replace(/\s+/g, ' ').trim().slice(0, 160);
}

function tokenizeChinese(text: string): Set<string> {
  const cleaned = String(text || '').toLowerCase().replace(/[^\u4e00-\u9fa5a-z0-9]/g, ' ');
  const tokens = new Set<string>();
  for (const seg of cleaned.split(/\s+/)) {
    if (!seg) continue;
    if (/^[a-z0-9]+$/.test(seg)) {
      if (seg.length >= 2) tokens.add(seg);
      continue;
    }
    if (seg.length === 1) {
      tokens.add(seg);
    } else {
      for (let i = 0; i < seg.length - 1; i++) {
        tokens.add(seg.slice(i, i + 2));
      }
    }
  }
  return tokens;
}

function jaccardScore(a: Set<string>, b: Set<string>): number {
  if (a.size === 0 || b.size === 0) return 0;
  let inter = 0;
  for (const t of a) {
    if (b.has(t)) inter++;
  }
  return inter / (a.size + b.size - inter);
}

export function upsertMemoryFact(
  store: LocalMemoryStore,
  input: {
    content: string;
    category?: MemoryCategory;
    key?: string;
    pinned?: boolean;
    source?: 'chat' | 'manual';
  }
): { store: LocalMemoryStore; fact: MemoryFactItem; updated: boolean } {
  const content = normalizeFactText(input.content);
  if (!content) {
    throw new Error('记忆内容不能为空');
  }
  const category: MemoryCategory = input.category && input.category in MEMORY_CATEGORY_LABELS
    ? input.category
    : 'other';
  const key = input.key ? input.key.trim().toLowerCase().slice(0, 32) : '';
  const now = Date.now();
  const inTokens = tokenizeChinese(content);

  let matchIdx = -1;
  if (key) {
    matchIdx = store.facts.findIndex((f) => f.key && f.key.toLowerCase() === key);
  }
  if (matchIdx === -1) {
    matchIdx = store.facts.findIndex((f) => {
      if (f.content === content) return true;
      return jaccardScore(tokenizeChinese(f.content), inTokens) >= 0.68;
    });
  }

  if (matchIdx >= 0) {
    const existing = store.facts[matchIdx];
    const updatedFact: MemoryFactItem = {
      ...existing,
      content,
      category: input.category || existing.category,
      key: key || existing.key,
      pinned: input.pinned ?? existing.pinned,
      updatedAt: now,
    };
    const nextFacts = [...store.facts];
    nextFacts[matchIdx] = updatedFact;
    return {
      store: { ...store, facts: nextFacts, updatedAt: now },
      fact: updatedFact,
      updated: true,
    };
  }

  const fact: MemoryFactItem = {
    id: `mem-${now}-${Math.random().toString(36).slice(2, 6)}`,
    category,
    key: key || undefined,
    content,
    pinned: Boolean(input.pinned),
    source: input.source || 'chat',
    createdAt: now,
    updatedAt: now,
  };
  return {
    store: {
      ...store,
      facts: [fact, ...store.facts].slice(0, MAX_FACTS),
      updatedAt: now,
    },
    fact,
    updated: false,
  };
}

export function forgetMemoryFact(
  store: LocalMemoryStore,
  query: string,
  id?: string
): { store: LocalMemoryStore; removedCount: number } {
  const before = store.facts.length;
  let nextFacts = store.facts;
  if (id) {
    nextFacts = store.facts.filter((f) => f.id !== id);
  } else {
    const q = String(query || '').trim().toLowerCase();
    if (!q) return { store, removedCount: 0 };
    const qTokens = tokenizeChinese(q);
    nextFacts = store.facts.filter((f) => {
      const lower = f.content.toLowerCase();
      if (lower.includes(q) || (f.key && f.key.toLowerCase().includes(q))) return false;
      return jaccardScore(tokenizeChinese(f.content), qTokens) < 0.55;
    });
  }
  return {
    store: { ...store, facts: nextFacts, updatedAt: Date.now() },
    removedCount: before - nextFacts.length,
  };
}

export function togglePinMemoryFact(store: LocalMemoryStore, id: string): LocalMemoryStore {
  return {
    ...store,
    facts: store.facts.map((f) => (f.id === id ? { ...f, pinned: !f.pinned, updatedAt: Date.now() } : f)),
    updatedAt: Date.now(),
  };
}

export function summarizeConversationLocally(messages: ChatMessage[]): MemoryEpisodeSummary | null {
  const userMsgs = messages.filter((m) => m.role === 'user' && m.content.trim().length >= 2);
  if (userMsgs.length < 2) return null;
  const assistantMsgs = messages.filter((m) => m.role === 'assistant' && m.content.trim().length >= 2);

  const firstTopic = userMsgs[0].content.replace(/\s+/g, ' ').trim().slice(0, 26);
  const userSnippets = userMsgs
    .slice(0, 4)
    .map((m) => m.content.replace(/\s+/g, ' ').trim().slice(0, 44));
  const lastReply = assistantMsgs.length > 0
    ? assistantMsgs[assistantMsgs.length - 1].content.replace(/\s+/g, ' ').trim().slice(0, 56)
    : '';
  const summary = [
    `聊了：${userSnippets.join('；')}`,
    lastReply ? `结论：${lastReply}` : '',
  ].filter(Boolean).join('。').slice(0, 220);

  const kwSet = tokenizeChinese(`${userSnippets.join(' ')} ${lastReply}`);
  return {
    id: `ep-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
    title: firstTopic,
    summary,
    keywords: Array.from(kwSet).slice(0, 24),
    messageCount: messages.length,
    createdAt: Date.now(),
  };
}

export function appendEpisodeSummary(store: LocalMemoryStore, ep: MemoryEpisodeSummary): LocalMemoryStore {
  const existing = store.episodes.findIndex((e) => e.title === ep.title && Date.now() - e.createdAt < 30 * 60_000);
  const next = [...store.episodes];
  if (existing >= 0) {
    next[existing] = ep;
  } else {
    next.unshift(ep);
  }
  return {
    ...store,
    episodes: next.slice(0, MAX_EPISODES),
    updatedAt: Date.now(),
  };
}

export function recallRelevantEpisodes(
  store: LocalMemoryStore,
  query: string,
  limit = 3
): MemoryEpisodeSummary[] {
  if (!query.trim() || store.episodes.length === 0) return [];
  const qTokens = tokenizeChinese(query);
  if (qTokens.size === 0) return [];

  return store.episodes
    .map((ep) => {
      const epTokens = new Set<string>([
        ...ep.keywords,
        ...Array.from(tokenizeChinese(`${ep.title} ${ep.summary}`)),
      ]);
      let hits = 0;
      for (const t of qTokens) {
        if (epTokens.has(t)) hits++;
      }
      return { ep, score: hits / Math.sqrt(Math.max(1, qTokens.size)) };
    })
    .filter((x) => x.score >= 0.45)
    .sort((a, b) => b.score - a.score || b.ep.createdAt - a.ep.createdAt)
    .slice(0, limit)
    .map((x) => x.ep);
}

export function buildMemoryPromptSection(store: LocalMemoryStore, userQuery = ''): string {
  const chunks: string[] = [];
  let used = 0;
  const pushBounded = (line: string) => {
    if (!line || used + line.length > MAX_PROMPT_CHARS) return false;
    chunks.push(line);
    used += line.length + 1;
    return true;
  };

  if (store.userProfile.trim()) {
    pushBounded(`【关于用户的档案】\n${store.userProfile.trim().slice(0, 600)}`);
  }

  if (store.facts.length > 0) {
    const sorted = [...store.facts].sort((a, b) => {
      if (Boolean(a.pinned) !== Boolean(b.pinned)) return a.pinned ? -1 : 1;
      return b.updatedAt - a.updatedAt;
    });
    const factLines: string[] = [];
    for (const f of sorted) {
      const tag = MEMORY_CATEGORY_LABELS[f.category] || '记忆';
      const line = `- ${f.pinned ? '★' : ''}[${tag}] ${f.content}`;
      if (used + line.length + 18 > MAX_PROMPT_CHARS) break;
      factLines.push(line);
      used += line.length + 1;
    }
    if (factLines.length > 0) {
      chunks.push(`【Zest 记住的长期事实】\n${factLines.join('\n')}`);
    }
  }

  const recalled = recallRelevantEpisodes(store, userQuery, 3);
  if (recalled.length > 0) {
    const epLines = recalled.map((ep) => {
      const d = new Date(ep.createdAt).toLocaleDateString('zh-CN', { month: 'numeric', day: 'numeric' });
      return `- [${d}] ${ep.title}：${ep.summary.slice(0, 120)}`;
    });
    pushBounded(`【相关过往回忆】\n${epLines.join('\n')}`);
  }

  return chunks.join('\n\n');
}

export function exportMemoryBackup(store: LocalMemoryStore): string {
  return JSON.stringify(
    {
      app: 'xiaocuicheng',
      exportedAt: new Date().toISOString(),
      memory: store,
    },
    null,
    2
  );
}

export function importMemoryBackup(rawJson: string): LocalMemoryStore {
  const parsed = JSON.parse(rawJson);
  const src = parsed?.memory && typeof parsed.memory === 'object' ? parsed.memory : parsed;
  if (!src || typeof src !== 'object') {
    throw new Error('备份文件格式无效');
  }
  return {
    version: 1,
    userProfile: typeof src.userProfile === 'string' ? src.userProfile : '',
    soulPersona: typeof src.soulPersona === 'string' ? src.soulPersona : createEmptyMemoryStore().soulPersona,
    facts: Array.isArray(src.facts) ? src.facts.slice(0, isNativeAndroid ? MAX_NATIVE_FACTS : MAX_FACTS) : [],
    episodes: Array.isArray(src.episodes) ? src.episodes.slice(0, isNativeAndroid ? MAX_NATIVE_EPISODES : MAX_EPISODES) : [],
    updatedAt: Date.now(),
  };
}

// ------------------------------------------------------------------
// Native SQLite + FTS5 Hydration & Sync (Phase 1)
// ------------------------------------------------------------------

let cachedFtsMode = 'web-localStorage';

export function getMemoryFtsMode(): string {
  return cachedFtsMode;
}

export async function hydrateMemoryFromNative(): Promise<{ store: LocalMemoryStore; ftsMode: string; migrated: boolean }> {
  const local = loadMemoryStore();
  if (!isNativeAndroid) {
    return { store: local, ftsMode: 'web-localStorage', migrated: false };
  }
  try {
    const dbStore = await ccaBridge.dbGetMemoryStore();
    cachedFtsMode = dbStore.ftsMode || 'fts5';
    const dbEmpty = (!dbStore.facts || dbStore.facts.length === 0) && (!dbStore.episodes || dbStore.episodes.length === 0);
    const localHasData = local.facts.length > 0 || local.episodes.length > 0 || Boolean(local.userProfile.trim());

    if (dbEmpty && localHasData && !dbStore.migratedV1) {
      await ccaBridge.dbImportMemoryStore({ store: local, replaceAll: false });
      return { store: local, ftsMode: cachedFtsMode, migrated: true };
    }

    const merged: LocalMemoryStore = {
      version: 1,
      userProfile: typeof dbStore.userProfile === 'string' && dbStore.userProfile ? dbStore.userProfile : local.userProfile,
      soulPersona: typeof dbStore.soulPersona === 'string' && dbStore.soulPersona ? dbStore.soulPersona : local.soulPersona,
      facts: Array.isArray(dbStore.facts) ? dbStore.facts.slice(0, MAX_NATIVE_FACTS) : [],
      episodes: Array.isArray(dbStore.episodes) ? dbStore.episodes.slice(0, MAX_NATIVE_EPISODES) : [],
      updatedAt: dbStore.updatedAt || Date.now(),
    };
    saveMemoryStore(merged);
    return { store: merged, ftsMode: cachedFtsMode, migrated: false };
  } catch {
    return { store: local, ftsMode: 'fallback-localStorage', migrated: false };
  }
}

export function syncMemoryFactToNative(fact: MemoryFactItem): void {
  if (!isNativeAndroid) return;
  ccaBridge.dbUpsertMemoryFact({ fact }).catch(() => {});
}

export function deleteMemoryFactFromNative(query: string, id?: string): void {
  if (!isNativeAndroid) return;
  ccaBridge.dbDeleteMemoryFact({ id, query }).catch(() => {});
}

export function syncEpisodeToNative(episode: MemoryEpisodeSummary): void {
  if (!isNativeAndroid) return;
  ccaBridge.dbAppendEpisode({ episode }).catch(() => {});
}

export function syncMemoryMetaToNative(meta: { userProfile?: string; soulPersona?: string }): void {
  if (!isNativeAndroid) return;
  ccaBridge.dbSaveMemoryMeta({ ...meta, markMigrated: true }).catch(() => {});
}

export function syncFullMemoryToNative(store: LocalMemoryStore, replaceAll = false): void {
  if (!isNativeAndroid) return;
  ccaBridge.dbImportMemoryStore({ store, replaceAll }).catch(() => {});
}

export async function searchMemoryHybrid(
  store: LocalMemoryStore,
  query: string,
  limit = 6
): Promise<{ facts: MemoryFactItem[]; episodes: MemoryEpisodeSummary[]; ftsMode: string }> {
  const q = String(query || '').trim();
  if (!q) return { facts: [], episodes: [], ftsMode: cachedFtsMode };
  if (isNativeAndroid) {
    try {
      const res = await ccaBridge.dbSearchMemory({ query: q, limit });
      cachedFtsMode = res.ftsMode || cachedFtsMode;
      if ((res.facts && res.facts.length > 0) || (res.episodes && res.episodes.length > 0)) {
        return {
          facts: res.facts || [],
          episodes: res.episodes || [],
          ftsMode: cachedFtsMode,
        };
      }
    } catch {}
  }
  const episodes = recallRelevantEpisodes(store, q, limit);
  const qTokens = tokenizeChinese(q);
  const facts = store.facts
    .filter((f) => {
      if (f.content.toLowerCase().includes(q.toLowerCase())) return true;
      const ft = tokenizeChinese(f.content);
      for (const t of qTokens) {
        if (ft.has(t)) return true;
      }
      return false;
    })
    .slice(0, limit);
  return { facts, episodes, ftsMode: cachedFtsMode };
}
