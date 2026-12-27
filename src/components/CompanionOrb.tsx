import React from 'react';
import type { CompanionMood, OrbSkinId } from '../types/cca';

export interface OrbSkinMeta {
  id: OrbSkinId;
  label: string;
  desc: string;
  dot: string;
}

export const ORB_SKINS: OrbSkinMeta[] = [
  {
    id: 'azure',
    label: '星蓝灵球',
    desc: '通透天空蓝，轻盈温和',
    dot: 'linear-gradient(135deg, #93c5fd 0%, #2563eb 70%, #4338ca 100%)',
  },
  {
    id: 'deepy',
    label: '深海鲸影',
    desc: '静谧星海蓝，沉稳深邃',
    dot: 'linear-gradient(135deg, #67e8f9 0%, #1d4ed8 55%, #312e81 100%)',
  },
  {
    id: 'peach',
    label: '暖桃晨光',
    desc: '柔暖霞光橘，元气治愈',
    dot: 'linear-gradient(135deg, #fde68a 0%, #fb7185 58%, #e11d48 100%)',
  },
  {
    id: 'mint',
    label: '薄荷森灵',
    desc: '清爽青柠绿，放松清爽',
    dot: 'linear-gradient(135deg, #a7f3d0 0%, #10b981 58%, #0f766e 100%)',
  },
];

interface CompanionOrbProps {
  size?: 'xs' | 'sm' | 'md' | 'hero';
  mood?: CompanionMood;
  skin?: OrbSkinId;
  showFace?: boolean;
  calm?: boolean;
  interactive?: boolean;
  onPoke?: () => void;
  ariaLabel?: string;
  className?: string;
}

export const CompanionOrb: React.FC<CompanionOrbProps> = ({
  size = 'sm',
  mood = 'idle',
  skin = 'azure',
  showFace = true,
  calm = false,
  interactive = false,
  onPoke,
  ariaLabel = 'Zest 灵动陪伴球',
  className = '',
}) => {
  const face = showFace ? (
    <svg
      className="cca-orb-face"
      viewBox="0 0 40 40"
      fill="none"
      aria-hidden="true"
    >
      {mood === 'happy' ? (
        <>
          <path
            d="M11.5 21.5C12.8 18.2 16.2 18.2 17.5 21.5"
            stroke="rgba(255,255,255,0.96)"
            strokeWidth="2.8"
            strokeLinecap="round"
          />
          <path
            d="M22.5 21.5C23.8 18.2 27.2 18.2 28.5 21.5"
            stroke="rgba(255,255,255,0.96)"
            strokeWidth="2.8"
            strokeLinecap="round"
          />
          <circle cx="10.2" cy="25.2" r="2.1" fill="rgba(255,255,255,0.34)" />
          <circle cx="29.8" cy="25.2" r="2.1" fill="rgba(255,255,255,0.34)" />
        </>
      ) : mood === 'error' ? (
        <>
          <path
            d="M12 18.5L17.2 21.2"
            stroke="rgba(255,255,255,0.95)"
            strokeWidth="2.6"
            strokeLinecap="round"
          />
          <path
            d="M28 18.5L22.8 21.2"
            stroke="rgba(255,255,255,0.95)"
            strokeWidth="2.6"
            strokeLinecap="round"
          />
          <path
            d="M16.5 26.8C18.2 25 21.8 25 23.5 26.8"
            stroke="rgba(255,255,255,0.82)"
            strokeWidth="2.2"
            strokeLinecap="round"
          />
        </>
      ) : mood === 'speaking' ? (
        <g className="cca-orb-eyes-group">
          <rect x="12.2" y="16.2" width="4.2" height="6.8" rx="2.1" fill="rgba(255,255,255,0.96)" />
          <rect x="23.6" y="16.2" width="4.2" height="6.8" rx="2.1" fill="rgba(255,255,255,0.96)" />
          <rect x="17.8" y="25" width="4.4" height="3.2" rx="1.6" fill="rgba(255,255,255,0.88)" className="cca-orb-mouth-talk" />
        </g>
      ) : mood === 'thinking' ? (
        <g className="cca-orb-eyes-scan">
          <rect x="11.6" y="16.4" width="4.3" height="6.2" rx="2.15" fill="rgba(255,255,255,0.96)" />
          <rect x="23.6" y="16.4" width="4.3" height="6.2" rx="2.15" fill="rgba(255,255,255,0.96)" />
        </g>
      ) : mood === 'listening' ? (
        <g className="cca-orb-eyes-listen">
          <rect x="13" y="17.5" width="4.2" height="6.6" rx="2.1" fill="rgba(255,255,255,0.96)" />
          <rect x="24.2" y="17.5" width="4.2" height="6.6" rx="2.1" fill="rgba(255,255,255,0.96)" />
        </g>
      ) : mood === 'working' ? (
        <g className="cca-orb-eyes-blink">
          <rect x="12.4" y="17.2" width="4.2" height="5.6" rx="2.1" fill="rgba(255,255,255,0.95)" />
          <rect x="23.4" y="17.2" width="4.2" height="5.6" rx="2.1" fill="rgba(255,255,255,0.95)" />
        </g>
      ) : (
        <g className={calm ? '' : 'cca-orb-eyes-blink'}>
          <rect x="12.2" y="16.8" width="4.2" height="6.6" rx="2.1" fill="rgba(255,255,255,0.95)" />
          <rect x="23.6" y="16.8" width="4.2" height="6.6" rx="2.1" fill="rgba(255,255,255,0.95)" />
        </g>
      )}
    </svg>
  ) : null;

  const content = (
    <>
      {!calm && (mood === 'thinking' || mood === 'working') && (
        <span className="cca-orb-orbit" aria-hidden="true">
          <span className="cca-orb-orbit-dot" />
        </span>
      )}
      {!calm && mood === 'speaking' && (
        <span className="cca-orb-ripple" aria-hidden="true" />
      )}
      {!calm && mood === 'happy' && (
        <span className="cca-orb-sparkles" aria-hidden="true">
          <span className="s1" />
          <span className="s2" />
          <span className="s3" />
        </span>
      )}
      <span className="cca-orb-core" aria-hidden="true">
        {!calm && <span className="cca-orb-aurora" />}
        <span className="cca-orb-sheen" />
        {face}
      </span>
    </>
  );

  const classes = `cca-orb ${className}`.trim();

  if (interactive && onPoke) {
    return (
      <button
        type="button"
        onClick={onPoke}
        aria-label={ariaLabel}
        className={`${classes} cca-orb-btn`}
        data-size={size}
        data-mood={mood}
        data-skin={skin}
        data-calm={calm ? 'true' : undefined}
      >
        {content}
      </button>
    );
  }

  return (
    <span
      className={classes}
      data-size={size}
      data-mood={mood}
      data-skin={skin}
      data-calm={calm ? 'true' : undefined}
      aria-hidden="true"
    >
      {content}
    </span>
  );
};
