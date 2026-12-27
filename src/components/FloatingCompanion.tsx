import React, { useEffect, useState } from 'react';
import { ChevronRight } from 'lucide-react';
import type { CompanionMood, OrbSkinId } from '../types/cca';
import { CompanionOrb } from './CompanionOrb';

interface FloatingCompanionProps {
  visible: boolean;
  mood: CompanionMood;
  skin: OrbSkinId;
  showFace: boolean;
  label: string;
  onPress: () => void;
}

export const FloatingCompanion: React.FC<FloatingCompanionProps> = ({
  visible,
  mood,
  skin,
  showFace,
  label,
  onPress,
}) => {
  const [collapsed, setCollapsed] = useState(false);

  // Re-expand briefly when becoming active again
  useEffect(() => {
    if (visible) setCollapsed(false);
  }, [visible, mood]);

  if (!visible) return null;

  return (
    <div
      className="cca-floating-companion"
      data-collapsed={collapsed ? 'true' : 'false'}
    >
      {collapsed ? (
        <button
          type="button"
          aria-label={`展开陪伴状态：${label}`}
          className="cca-floating-companion-edge"
          onClick={() => setCollapsed(false)}
        >
          <CompanionOrb size="sm" mood={mood} skin={skin} showFace={showFace} />
        </button>
      ) : (
        <div className="cca-floating-companion-pill">
          <button
            type="button"
            className="flex items-center gap-1.5 bg-transparent border-0 p-0 text-left min-w-0 flex-1 text-[var(--text)]"
            onClick={onPress}
          >
            <CompanionOrb size="xs" mood={mood} skin={skin} showFace={showFace} />
            <span className="text-[12.5px] font-medium truncate pr-0.5">{label}</span>
          </button>
          <button
            type="button"
            aria-label="收起到边缘"
            className="w-5 h-5 rounded-full bg-transparent hover:bg-[var(--surface-elevated)] border-0 p-0 flex items-center justify-center text-[var(--text-faint)] shrink-0"
            onClick={(e) => {
              e.stopPropagation();
              setCollapsed(true);
            }}
          >
            <ChevronRight size={13} />
          </button>
        </div>
      )}
    </div>
  );
};
