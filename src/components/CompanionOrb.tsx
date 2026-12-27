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
    id: 'citrus',
    label: '元气脆橙',
    desc: '经典阳光橘，甜脆元气',
    dot: 'radial-gradient(circle at 35% 30%, #ffd07f 0%, #ff9633 42%, #f97316 80%, #ea580c 100%)',
  },
  {
    id: 'yuzu',
    label: '清甜柚子',
    desc: '暖黄蜂蜜柚，温柔明亮',
    dot: 'radial-gradient(circle at 35% 30%, #fef08a 0%, #facc15 48%, #f59e0b 90%)',
  },
  {
    id: 'blood',
    label: '晚霞血橙',
    desc: '蜜桃红霞橘，甜美治愈',
    dot: 'radial-gradient(circle at 35% 30%, #fed7aa 0%, #fb7185 52%, #e11d48 92%)',
  },
  {
    id: 'mint',
    label: '青柠薄荷',
    desc: '清爽青桔绿，醒神解压',
    dot: 'radial-gradient(circle at 35% 30%, #d9f99d 0%, #4ade80 50%, #16a34a 92%)',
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

function getFruitPalette(skin: OrbSkinId) {
  switch (skin) {
    case 'yuzu':
      return { hi: '#FEF9C3', mid: '#FACC15', main: '#F59E0B', deep: '#D97706', leaf: '#22C55E', leafHi: '#86EFAC', eye: '#422006' };
    case 'blood':
      return { hi: '#FFE4E6', mid: '#FB7185', main: '#F43F5E', deep: '#BE123C', leaf: '#16A34A', leafHi: '#4ADE80', eye: '#4C0519' };
    case 'mint':
      return { hi: '#ECFCCB', mid: '#4ADE80', main: '#22C55E', deep: '#15803D', leaf: '#10B981', leafHi: '#6EE7B7', eye: '#052E16' };
    default:
      return { hi: '#FFD07F', mid: '#FF9633', main: '#F97316', deep: '#EA580C', leaf: '#16A34A', leafHi: '#4ADE80', eye: '#3B1D0E' };
  }
}

export const CompanionOrb: React.FC<CompanionOrbProps> = ({
  size = 'sm',
  mood = 'idle',
  skin = 'citrus',
  showFace = true,
  calm = false,
  interactive = false,
  onPoke,
  ariaLabel = '小脆橙吉祥物',
  className = '',
}) => {
  const pal = getFruitPalette(skin);
  const gradId = `xcc-orange-${skin}-${size}`;
  const leafId = `xcc-leaf-${skin}-${size}`;

  const svg = (
    <svg
      className="w-full h-full overflow-visible block"
      viewBox="0 0 120 120"
      fill="none"
      aria-hidden="true"
    >
      <defs>
        <radialGradient id={gradId} cx="36%" cy="30%" r="72%">
          <stop offset="0%" stopColor={pal.hi} />
          <stop offset="40%" stopColor={pal.mid} />
          <stop offset="80%" stopColor={pal.main} />
          <stop offset="100%" stopColor={pal.deep} />
        </radialGradient>
        <linearGradient id={leafId} x1="60" y1="14" x2="90" y2="34" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor={pal.leafHi} />
          <stop offset="100%" stopColor={pal.leaf} />
        </linearGradient>
      </defs>

      {/* Soft ground shadow on larger sizes */}
      {(size === 'hero' || size === 'md') && (
        <ellipse cx="60" cy="108" rx="30" ry="5.5" fill={pal.deep} opacity="0.16" />
      )}

      {/* Bouncy stem & green leaves */}
      <g className={!calm ? 'xcc-leaf-group' : undefined} style={{ transformOrigin: '60px 30px' }}>
        <path d="M59 32 C58 24 56 18 53 15" stroke="#78350F" strokeWidth="4.2" strokeLinecap="round" />
        <path d="M60 30 C62 17 77 12 89 17 C86 30 74 35 60 30 Z" fill={`url(#${leafId})`} />
        <path d="M64 28 C71 23 78 20 84 18" stroke="#DCFCE7" strokeWidth="1.6" strokeLinecap="round" opacity="0.72" />
        <path d="M56 30 C51 22 44 20 38 23 C41 31 48 34 56 30 Z" fill={pal.leaf} opacity="0.92" />
      </g>

      {/* Plump orange body */}
      <ellipse cx="60" cy="66" rx="41" ry="38" fill={`url(#${gradId})`} />

      {/* Glossy highlight */}
      <ellipse cx="44" cy="46" rx="13" ry="7" transform="rotate(-24 44 46)" fill="#FFFBEB" opacity="0.54" />
      <circle cx="34" cy="56" r="2.8" fill="#FFFBEB" opacity="0.45" />

      {/* Subtle citrus pores */}
      <circle cx="84" cy="50" r="1.5" fill={pal.deep} opacity="0.18" />
      <circle cx="90" cy="60" r="1.2" fill={pal.deep} opacity="0.16" />
      <circle cx="35" cy="80" r="1.5" fill={pal.deep} opacity="0.16" />

      {/* Cute face */}
      {showFace && (
        <g>
          {/* Rosy cheeks */}
          <ellipse cx="37" cy="74" rx="7.8" ry="4.8" fill="#FF6B6B" opacity="0.34" />
          <ellipse cx="83" cy="74" rx="7.8" ry="4.8" fill="#FF6B6B" opacity="0.34" />

          {mood === 'happy' ? (
            <>
              <path d="M40 65 C43 58 49 58 52 65" stroke={pal.eye} strokeWidth="3.8" strokeLinecap="round" />
              <path d="M68 65 C71 58 77 58 80 65" stroke={pal.eye} strokeWidth="3.8" strokeLinecap="round" />
              <path d="M53 75 C56.5 80 63.5 80 67 75" stroke={pal.eye} strokeWidth="3.2" strokeLinecap="round" />
            </>
          ) : mood === 'error' ? (
            <>
              <path d="M40 61 L50 66" stroke={pal.eye} strokeWidth="3.5" strokeLinecap="round" />
              <path d="M80 61 L70 66" stroke={pal.eye} strokeWidth="3.5" strokeLinecap="round" />
              <path d="M54 78 C57.5 74 62.5 74 66 78" stroke={pal.eye} strokeWidth="3" strokeLinecap="round" />
            </>
          ) : mood === 'speaking' ? (
            <>
              <circle cx="46" cy="64" r="5.6" fill={pal.eye} />
              <circle cx="74" cy="64" r="5.6" fill={pal.eye} />
              <circle cx="44" cy="62" r="2" fill="#FFFFFF" />
              <circle cx="72" cy="62" r="2" fill="#FFFFFF" />
              <ellipse cx="60" cy="76" rx="4.2" ry="3.2" fill={pal.eye} className="cca-orb-mouth-talk" />
            </>
          ) : mood === 'thinking' || mood === 'working' ? (
            <g className="cca-orb-eyes-scan">
              <circle cx="46" cy="63" r="5.4" fill={pal.eye} />
              <circle cx="74" cy="63" r="5.4" fill={pal.eye} />
              <circle cx="44.2" cy="61" r="1.9" fill="#FFFFFF" />
              <circle cx="72.2" cy="61" r="1.9" fill="#FFFFFF" />
              <path d="M55 75.5 L65 75.5" stroke={pal.eye} strokeWidth="3" strokeLinecap="round" />
            </g>
          ) : (
            <g className={!calm ? 'cca-orb-eyes-blink' : undefined}>
              <circle cx="46" cy="65" r="5.8" fill={pal.eye} />
              <circle cx="74" cy="65" r="5.8" fill={pal.eye} />
              <circle cx="43.8" cy="62.5" r="2.1" fill="#FFFFFF" />
              <circle cx="71.8" cy="62.5" r="2.1" fill="#FFFFFF" />
              <circle cx="48.2" cy="67.2" r="1.1" fill="#FFFFFF" opacity="0.85" />
              <circle cx="76.2" cy="67.2" r="1.1" fill="#FFFFFF" opacity="0.85" />
              <path d="M54 75.5 C57 80 63 80 66 75.5" stroke={pal.eye} strokeWidth="3.2" strokeLinecap="round" />
            </g>
          )}
        </g>
      )}
    </svg>
  );

  const sizePx =
    size === 'hero' ? 104 : size === 'md' ? 56 : size === 'sm' ? 36 : 24;

  const content = (
    <span
      className={`xcc-orange-mascot relative inline-flex items-center justify-center shrink-0 ${className}`.trim()}
      data-mood={mood}
      data-calm={calm ? 'true' : undefined}
      style={{ width: sizePx, height: sizePx }}
    >
      {!calm && (mood === 'thinking' || mood === 'working') && (
        <span className="cca-orb-orbit" aria-hidden="true">
          <span className="cca-orb-orbit-dot" style={{ background: pal.main }} />
        </span>
      )}
      {!calm && mood === 'happy' && (
        <span className="cca-orb-sparkles" aria-hidden="true">
          <span className="s1" />
          <span className="s2" />
          <span className="s3" />
        </span>
      )}
      {svg}
    </span>
  );

  if (interactive && onPoke) {
    return (
      <button
        type="button"
        onClick={onPoke}
        aria-label={ariaLabel}
        className="bg-transparent border-0 p-0 cursor-pointer active:scale-90 transition-transform"
      >
        {content}
      </button>
    );
  }

  return content;
};
