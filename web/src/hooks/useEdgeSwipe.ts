import { useEffect } from 'react';

/**
 * Native-feeling mobile edge-swipe gesture:
 * - Swipe right from the left edge (<= 28px) to open the sidebar drawer.
 * - Swipe left when the drawer is open to close it.
 * Uses passive touch listeners so vertical scrolling stays 60fps.
 */
export function useEdgeSwipe({
  enabled,
  isOpen,
  onOpen,
  onClose,
}: {
  enabled: boolean;
  isOpen: boolean;
  onOpen: () => void;
  onClose: () => void;
}) {
  useEffect(() => {
    if (!enabled) return;
    let startX = 0;
    let startY = 0;
    let tracking: 'open' | 'close' | null = null;

    const onTouchStart = (e: TouchEvent) => {
      if (e.touches.length !== 1) {
        tracking = null;
        return;
      }
      const t = e.touches[0];
      startX = t.clientX;
      startY = t.clientY;
      if (!isOpen && startX <= 28) {
        tracking = 'open';
      } else if (isOpen) {
        tracking = 'close';
      } else {
        tracking = null;
      }
    };

    const onTouchEnd = (e: TouchEvent) => {
      if (!tracking || e.changedTouches.length !== 1) {
        tracking = null;
        return;
      }
      const t = e.changedTouches[0];
      const dx = t.clientX - startX;
      const dy = Math.abs(t.clientY - startY);
      const mode = tracking;
      tracking = null;
      if (dy > 48 || Math.abs(dx) < 56 || Math.abs(dx) < dy * 1.3) return;
      if (mode === 'open' && dx >= 56) onOpen();
      if (mode === 'close' && dx <= -56) onClose();
    };

    window.addEventListener('touchstart', onTouchStart, { passive: true });
    window.addEventListener('touchend', onTouchEnd, { passive: true });
    return () => {
      window.removeEventListener('touchstart', onTouchStart);
      window.removeEventListener('touchend', onTouchEnd);
    };
  }, [enabled, isOpen, onOpen, onClose]);
}
