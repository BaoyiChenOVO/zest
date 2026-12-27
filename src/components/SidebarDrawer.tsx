import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  ChevronDown,
  LayoutGrid,
  MessageCircle,
  Newspaper,
  Plug,
  RefreshCw,
  Settings,
  SquareCheck,
  SquarePen,
  Wallet,
  X,
} from 'lucide-react';
import type { InstalledPlugin, SideChatThread, TabId } from '../types/cca';
import { prefersReducedMotion, useAnimatedPresence } from '../hooks/useAnimatedPresence';

interface SidebarDrawerProps {
  open: boolean;
  onClose: () => void;
  tab: TabId;
  activeSideChatId: string | null;
  openPluginId: string | null;
  activeModelLabel: string;
  pendingApprovalsCount: number;
  hasUpdate: boolean;
  clawPlugins: InstalledPlugin[];
  syncingPlugins: boolean;
  sideChats: SideChatThread[];
  streamingSideChatIds?: string[];
  onSelectTab: (tab: TabId) => void;
  onOpenModelPicker: () => void;
  onOpenConnectors: () => void;
  onOpenSettings: () => void;
  onSyncPlugins: () => void;
  onOpenPlugin: (plugin: InstalledPlugin) => void;
  onNewSideChat: () => void;
  onSelectSideChat: (id: string) => void;
  onDeleteSideChat: (id: string) => void;
}

export const SidebarDrawer: React.FC<SidebarDrawerProps> = ({
  open,
  onClose,
  tab,
  activeSideChatId,
  openPluginId,
  activeModelLabel,
  pendingApprovalsCount,
  hasUpdate,
  clawPlugins,
  syncingPlugins,
  sideChats,
  streamingSideChatIds = [],
  onSelectTab,
  onOpenModelPicker,
  onOpenConnectors,
  onOpenSettings,
  onSyncPlugins,
  onOpenPlugin,
  onNewSideChat,
  onSelectSideChat,
  onDeleteSideChat,
}) => {
  const [query, setQuery] = useState('');
  const { mounted, active } = useAnimatedPresence(open, 250);
  const [dragX, setDragX] = useState(0);
  const [dragging, setDragging] = useState(false);
  const panelRef = useRef<HTMLElement | null>(null);
  const dragRef = useRef<{
    active: boolean;
    decided: boolean;
    startX: number;
    startY: number;
    startTime: number;
    lastX: number;
  }>({
    active: false,
    decided: false,
    startX: 0,
    startY: 0,
    startTime: 0,
    lastX: 0,
  });

  useEffect(() => {
    setDragX(0);
    setDragging(false);
    dragRef.current.active = false;
    dragRef.current.decided = false;
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, onClose]);

  const q = query.trim().toLowerCase();

  const filteredPlugins = useMemo(() => {
    if (!q) return clawPlugins;
    return clawPlugins.filter(
      (p) =>
        p.name.toLowerCase().includes(q) ||
        (p.description || '').toLowerCase().includes(q)
    );
  }, [clawPlugins, q]);

  const filteredSideChats = useMemo(() => {
    if (!q) return sideChats;
    return sideChats.filter((c) => c.title.toLowerCase().includes(q));
  }, [sideChats, q]);

  if (!mounted) return null;

  const isMainChatActive = !openPluginId && tab === 'home' && !activeSideChatId;

  const handleTouchStart = (e: React.TouchEvent<HTMLElement>) => {
    if (prefersReducedMotion() || e.touches.length !== 1) return;
    const t = e.touches[0];
    dragRef.current = {
      active: true,
      decided: false,
      startX: t.clientX,
      startY: t.clientY,
      startTime: performance.now(),
      lastX: 0,
    };
  };

  const handleTouchMove = (e: React.TouchEvent<HTMLElement>) => {
    const st = dragRef.current;
    if (!st.active || e.touches.length !== 1) return;
    const t = e.touches[0];
    const dx = t.clientX - st.startX;
    const dy = t.clientY - st.startY;

    if (!st.decided) {
      if (Math.abs(dx) < 10 && Math.abs(dy) < 10) return;
      if (dx < 0 && Math.abs(dx) > Math.abs(dy) * 1.2) {
        st.decided = true;
        st.startX = t.clientX;
        st.startTime = performance.now();
        setDragging(true);
        return;
      }
      st.active = false;
      return;
    }

    const offset = Math.min(0, dx);
    st.lastX = offset;
    setDragX(offset);
  };

  const handleTouchEnd = () => {
    const st = dragRef.current;
    if (!st.active) return;
    const wasDragging = st.decided;
    const dx = st.lastX;
    const dt = Math.max(1, performance.now() - st.startTime);
    const velocity = dx / dt;
    const width = panelRef.current?.offsetWidth || 300;

    st.active = false;
    st.decided = false;
    st.lastX = 0;

    if (!wasDragging) return;

    setDragging(false);
    setDragX(0);

    if (-dx > width * 0.28 || velocity < -0.45) {
      onClose();
    }
  };

  const panelWidth = panelRef.current?.offsetWidth || 300;
  const backdropStyle: React.CSSProperties | undefined = dragging
    ? { opacity: Math.max(0, 1 + dragX / panelWidth) }
    : undefined;
  const panelStyle: React.CSSProperties | undefined = dragging
    ? { transform: `translate3d(${dragX}px, 0, 0)` }
    : undefined;

  return (
    <div
      className="cca-drawer-backdrop"
      role="dialog"
      aria-modal="true"
      aria-label="导航菜单"
      data-state={active ? 'open' : 'closed'}
      data-dragging={dragging ? 'true' : undefined}
      style={backdropStyle}
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <aside
        ref={panelRef}
        className="cca-drawer-panel"
        data-state={active ? 'open' : 'closed'}
        data-dragging={dragging ? 'true' : undefined}
        style={panelStyle}
        onClick={(e) => e.stopPropagation()}
        onTouchStart={handleTouchStart}
        onTouchMove={handleTouchMove}
        onTouchEnd={handleTouchEnd}
        onTouchCancel={handleTouchEnd}
      >
        {/* Header: Brand + Model Picker trigger */}
        <div className="px-4 pt-3 pb-3 flex items-center justify-between gap-2 shrink-0">
          <button
            type="button"
            className="flex items-center gap-1.5 bg-transparent border-0 p-0 text-left min-w-0"
            onClick={() => {
              onClose();
              onOpenModelPicker();
            }}
          >
            <span className="text-[22px] font-bold tracking-[-0.03em] text-[var(--text)]">
              Zest
            </span>
            <ChevronDown size={18} className="text-[var(--text)] mt-0.5 shrink-0" />
            <span className="t-meta truncate max-w-[116px] ml-1">{activeModelLabel}</span>
          </button>
        </div>

        {/* Scrollable nav sections */}
        <div className="flex-1 min-h-0 overflow-y-auto no-scrollbar pb-4">
          {/* 选项卡 */}
          <div className="cca-drawer-section mt-1">选项卡</div>
          <div className="flex flex-col">
            <button
              type="button"
              className="cca-drawer-row"
              data-active={isMainChatActive}
              onClick={() => {
                onSelectTab('home');
                onClose();
              }}
            >
              <MessageCircle size={19} strokeWidth={1.8} />
              <span>主聊天</span>
            </button>
            <button
              type="button"
              className="cca-drawer-row"
              data-active={!openPluginId && tab === 'feed'}
              onClick={() => {
                onSelectTab('feed');
                onClose();
              }}
            >
              <Newspaper size={19} strokeWidth={1.8} />
              <span>动态</span>
            </button>
            <button
              type="button"
              className="cca-drawer-row"
              data-active={!openPluginId && tab === 'tasks'}
              onClick={() => {
                onSelectTab('tasks');
                onClose();
              }}
            >
              <SquareCheck size={19} strokeWidth={1.8} />
              <span>目标</span>
            </button>
            <button
              type="button"
              className="cca-drawer-row"
              data-active={!openPluginId && tab === 'ledger'}
              onClick={() => {
                onSelectTab('ledger');
                onClose();
              }}
            >
              <Wallet size={19} strokeWidth={1.8} />
              <span>账本</span>
            </button>
            <button
              type="button"
              className="cca-drawer-row"
              data-active={!openPluginId && tab === 'approvals'}
              onClick={() => {
                onSelectTab('approvals');
                onClose();
              }}
            >
              <LayoutGrid size={19} strokeWidth={1.8} />
              <span className="flex-1">审批</span>
              {pendingApprovalsCount > 0 && (
                <span className="px-2 py-0.5 rounded-full bg-[var(--amber-soft)] text-[var(--amber)] text-[12px] font-semibold tabular">
                  {pendingApprovalsCount}
                </span>
              )}
            </button>
          </div>

          <div className="my-3 mx-4 border-t border-[var(--border)]" />

          {/* 更多 */}
          <div className="flex items-center justify-between pr-3">
            <div className="cca-drawer-section mb-0">更多</div>
            <button
              type="button"
              aria-label="刷新插件"
              disabled={syncingPlugins}
              className="cca-icon-btn w-7 h-7"
              onClick={(e) => {
                e.stopPropagation();
                onSyncPlugins();
              }}
            >
              <RefreshCw size={13} className={syncingPlugins ? 'animate-spin' : ''} />
            </button>
          </div>
          <div className="flex flex-col mt-1">
            {(!q || '连接器'.includes(q)) && (
              <button
                type="button"
                className="cca-drawer-row"
                onClick={() => {
                  onClose();
                  onOpenConnectors();
                }}
              >
                <Plug size={19} strokeWidth={1.8} />
                <span>连接器</span>
              </button>
            )}

            {filteredPlugins.map((plugin) => (
              <button
                key={plugin.id}
                type="button"
                className="cca-drawer-row"
                data-active={openPluginId === plugin.id}
                onClick={() => {
                  onOpenPlugin(plugin);
                  onClose();
                }}
              >
                <span className="cca-plugin-emoji" aria-hidden="true">
                  {plugin.icon || '✨'}
                </span>
                <span className="flex-1 truncate">{plugin.name}</span>
                {plugin.status === 'pending' && (
                  <span className="px-1.5 py-0.5 rounded-full bg-[var(--amber-soft)] text-[var(--amber)] text-[11px] font-medium shrink-0">
                    待审批
                  </span>
                )}
                {plugin.status === 'disabled' && (
                  <span className="text-[11px] text-[var(--text-faint)] shrink-0">已停用</span>
                )}
              </button>
            ))}

            {clawPlugins.length === 0 && !q && (
              <div className="px-[18px] py-2 text-[13px] text-[var(--text-faint)]">
                对话里让 Zest 帮你做个插件
              </div>
            )}
          </div>

          <div className="my-3 mx-4 border-t border-[var(--border)]" />

          {/* 旁聊 */}
          <div className="cca-drawer-section">旁聊</div>
          {filteredSideChats.length === 0 ? (
            <div className="px-[18px] py-1.5 text-[13px] text-[var(--text-muted)]">
              {q ? '没有匹配的旁聊' : '你发起的旁聊会显示在这里'}
            </div>
          ) : (
            <div className="flex flex-col">
              {filteredSideChats.map((chat) => {
                const isSideStreaming = streamingSideChatIds.includes(chat.id);
                return (
                  <div
                    key={chat.id}
                    className="flex items-center pr-2"
                    style={{
                      background:
                        !openPluginId && activeSideChatId === chat.id
                          ? 'var(--surface-elevated)'
                          : 'transparent',
                    }}
                  >
                    <button
                      type="button"
                      className="flex-1 min-w-0 px-[18px] py-2.5 bg-transparent border-0 text-left text-[14.5px] text-[var(--text)] flex items-center gap-2"
                      onClick={() => {
                        onSelectSideChat(chat.id);
                        onClose();
                      }}
                    >
                      <span className="truncate">{chat.title}</span>
                      {isSideStreaming && (
                        <span
                          className="w-1.5 h-1.5 rounded-full bg-[var(--accent)] cca-live-dot shrink-0"
                          aria-label="回复中"
                        />
                      )}
                    </button>
                    <button
                      type="button"
                      aria-label="删除旁聊"
                      className="cca-icon-btn w-7 h-7 shrink-0"
                      onClick={(e) => {
                        e.stopPropagation();
                        onDeleteSideChat(chat.id);
                      }}
                    >
                      <X size={14} />
                    </button>
                  </div>
                );
              })}
            </div>
          )}
        </div>

        {/* Bottom bar: Settings gear · Search pill · New side chat */}
        <div className="px-3.5 pt-2 flex items-center gap-2 shrink-0 border-t border-[var(--border)]">
          <button
            type="button"
            aria-label="设置"
            className="cca-circle-btn w-10 h-10"
            onClick={() => {
              onClose();
              onOpenSettings();
            }}
          >
            <Settings size={18} strokeWidth={1.8} />
            {hasUpdate && (
              <span
                className="w-2.5 h-2.5 rounded-full bg-[var(--amber)] border-2 border-[var(--surface)] absolute top-0.5 right-0.5"
                aria-label="有新版本"
              />
            )}
          </button>
          <input
            type="search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="搜索"
            className="cca-drawer-search"
          />
          <button
            type="button"
            aria-label="新建旁聊"
            className="cca-circle-btn w-10 h-10"
            onClick={() => {
              onNewSideChat();
              onClose();
            }}
          >
            <SquarePen size={17} strokeWidth={1.8} />
          </button>
        </div>
      </aside>
    </div>
  );
};
