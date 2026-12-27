import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  ChevronUp,
  Disc3,
  ExternalLink,
  Pause,
  Play,
  SkipBack,
  SkipForward,
} from 'lucide-react';
import { ccaBridge } from '../bridge/ccaBridge';
import type { NowPlayingInfo } from '../types/cca';

interface MusicOrbBarProps {
  enabled: boolean;
  onOpenNotificationSettings?: () => void;
  onAskAboutSong?: (songPrompt: string) => void;
  onToast: (msg: string) => void;
}

export const MusicOrbBar: React.FC<MusicOrbBarProps> = ({
  enabled,
  onOpenNotificationSettings,
  onAskAboutSong,
  onToast,
}) => {
  const [expanded, setExpanded] = useState(false);
  const [info, setInfo] = useState<NowPlayingInfo>({
    ok: true,
    hasSession: false,
    playing: false,
  });
  const [busy, setBusy] = useState(false);
  const idleCollapseTimerRef = useRef<number | null>(null);
  const autoExpandedRef = useRef(false);
  const barRef = useRef<HTMLDivElement | null>(null);

  // Dismiss expanded music bar when tapping blank space outside
  useEffect(() => {
    if (!expanded) return;
    const onPointerDown = (e: PointerEvent) => {
      if (barRef.current && !barRef.current.contains(e.target as Node)) {
        setExpanded(false);
      }
    };
    document.addEventListener('pointerdown', onPointerDown);
    return () => document.removeEventListener('pointerdown', onPointerDown);
  }, [expanded]);

  const refresh = useCallback(async () => {
    if (!enabled) return;
    try {
      const next = await ccaBridge.getNowPlaying();
      setInfo(next);
      // Gently hint expand once when NetEase starts playing
      if (next.ok && next.playing && next.title && !autoExpandedRef.current) {
        autoExpandedRef.current = true;
      }
      if (!next.playing) {
        autoExpandedRef.current = false;
      }
    } catch {}
  }, [enabled]);

  useEffect(() => {
    if (!enabled) return;
    void refresh();
    const intervalMs = expanded || info.playing ? 5000 : 18000;
    const id = window.setInterval(() => {
      if (document.visibilityState === 'visible') {
        void refresh();
      }
    }, intervalMs);
    const onVis = () => {
      if (document.visibilityState === 'visible') {
        void refresh();
      }
    };
    document.addEventListener('visibilitychange', onVis);
    return () => {
      window.clearInterval(id);
      document.removeEventListener('visibilitychange', onVis);
    };
  }, [enabled, expanded, info.playing, refresh]);

  // Auto-collapse back to small orb when expanded and idle (not playing) for 15s
  useEffect(() => {
    if (idleCollapseTimerRef.current !== null) {
      window.clearTimeout(idleCollapseTimerRef.current);
      idleCollapseTimerRef.current = null;
    }
    if (expanded && !info.playing) {
      idleCollapseTimerRef.current = window.setTimeout(() => {
        setExpanded(false);
      }, 15000);
    }
    return () => {
      if (idleCollapseTimerRef.current !== null) {
        window.clearTimeout(idleCollapseTimerRef.current);
      }
    };
  }, [expanded, info.playing]);

  if (!enabled) return null;

  const isPlaying = Boolean(info.ok && info.playing);
  const hasTrack = Boolean(info.ok && info.title);

  const handleControl = async (action: 'play' | 'pause' | 'toggle' | 'next' | 'previous') => {
    if (busy) return;
    if (info.needsNotificationListener) {
      onOpenNotificationSettings?.();
      onToast('请先开启「通知访问」权限');
      return;
    }
    if (!info.hasSession) {
      const res = await ccaBridge.openDeepLink({
        url: 'orpheus://',
        fallbackUrl: 'https://music.163.com',
      });
      if (!res.opened) onToast('未找到网易云音乐');
      return;
    }
    setBusy(true);
    try {
      const res = await ccaBridge.controlMedia({ action });
      if (!res.ok) {
        if (res.needsNotificationListener) {
          onOpenNotificationSettings?.();
        }
        onToast(res.error || '暂时无法控制播放');
      } else {
        window.setTimeout(() => { void refresh(); }, 350);
      }
    } finally {
      window.setTimeout(() => setBusy(false), 260);
    }
  };

  const handleOpenApp = async () => {
    const res = await ccaBridge.openDeepLink({
      url: 'orpheus://',
      fallbackUrl: 'https://music.163.com',
    });
    if (!res.opened) onToast('未找到网易云音乐');
  };

  if (!expanded) {
    return (
      <div className="flex justify-end px-0.5 pb-1.5 shrink-0">
        <button
          type="button"
          onClick={() => {
            setExpanded(true);
            void refresh();
          }}
          aria-label={isPlaying ? `展开播放器：${info.title || '网易云音乐'}` : '展开网易云音乐播放器'}
          className={`cca-music-orb ${isPlaying ? 'is-playing' : ''}`}
          title={hasTrack ? `${info.title}${info.artist ? ` - ${info.artist}` : ''}` : '网易云音乐'}
        >
          <Disc3
            size={18}
            className={isPlaying ? 'cca-vinyl-spin text-white' : 'text-[var(--text-muted)]'}
          />
          {isPlaying && <span className="cca-music-orb-dot" aria-hidden="true" />}
        </button>
      </div>
    );
  }

  return (
    <div ref={barRef} className="pb-2 shrink-0 cca-music-bar-enter">
      <div className="cca-music-bar">
        <button
          type="button"
          onClick={handleOpenApp}
          className={`cca-music-disc ${isPlaying ? 'is-playing' : ''}`}
          aria-label="打开网易云音乐"
          title="打开网易云音乐"
        >
          <Disc3 size={17} className={isPlaying ? 'cca-vinyl-spin text-white' : 'text-white'} />
        </button>

        <button
          type="button"
          className="min-w-0 flex-1 text-left bg-transparent border-0 p-0"
          onClick={() => {
            if (info.needsNotificationListener) {
              onOpenNotificationSettings?.();
              return;
            }
            if (hasTrack && onAskAboutSong) {
              onAskAboutSong(
                `我现在正在听「${info.title}」${info.artist ? `（${info.artist}）` : ''}，帮我简单聊聊这首歌或者推荐几首类似风格的吧～`
              );
              return;
            }
            void handleOpenApp();
          }}
        >
          <div className="text-[13px] font-semibold text-[var(--text)] truncate leading-tight">
            {info.needsNotificationListener
              ? '点此开启通知访问'
              : hasTrack
                ? info.title
                : '网易云音乐'}
          </div>
          <div className="text-[11px] text-[var(--text-muted)] truncate leading-tight mt-0.5">
            {info.needsNotificationListener
              ? '授权后可实时显示歌曲与切歌'
              : hasTrack
                ? [info.artist, info.appName].filter(Boolean).join(' · ')
                : '未在播放 · 点击打开客户端'}
          </div>
        </button>

        <div className="flex items-center gap-0.5 shrink-0">
          {info.needsNotificationListener ? (
            <button
              type="button"
              className="cca-music-ctrl"
              onClick={handleOpenApp}
              aria-label="打开网易云音乐"
            >
              <ExternalLink size={14} />
            </button>
          ) : (
            <>
              <button
                type="button"
                className="cca-music-ctrl"
                onClick={() => handleControl('previous')}
                aria-label="上一首"
                disabled={busy}
              >
                <SkipBack size={14} />
              </button>
              <button
                type="button"
                className="cca-music-ctrl is-primary"
                onClick={() => handleControl('toggle')}
                aria-label={isPlaying ? '暂停' : '播放'}
                disabled={busy}
              >
                {isPlaying ? <Pause size={14} /> : <Play size={14} className="translate-x-[0.5px]" />}
              </button>
              <button
                type="button"
                className="cca-music-ctrl"
                onClick={() => handleControl('next')}
                aria-label="下一首"
                disabled={busy}
              >
                <SkipForward size={14} />
              </button>
            </>
          )}
          <button
            type="button"
            className="cca-music-ctrl"
            onClick={() => setExpanded(false)}
            aria-label="收起为小球"
            title="收起为小球"
          >
            <ChevronUp size={15} />
          </button>
        </div>
      </div>
    </div>
  );
};
