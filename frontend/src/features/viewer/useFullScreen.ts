import { useCallback, useEffect, useState } from 'react';

/**
 * The viewer fills the window, and the browser goes full screen when it allows it. The whole page
 * goes full screen rather than one element, so dialogs and menus stay visible on top.
 */
export function useFullScreen(): [boolean, () => void] {
  const [on, setOn] = useState(false);

  useEffect(() => {
    if (!on) return;
    const changed = () => {
      if (!document.fullscreenElement) setOn(false);
    };
    const key = (e: KeyboardEvent) => {
      // Esc closes an open dialog first; the browser handles it when it is really full screen.
      if (e.key === 'Escape' && !e.defaultPrevented && !document.querySelector('[role="dialog"]')) {
        setOn(false);
      }
    };
    document.addEventListener('fullscreenchange', changed);
    window.addEventListener('keydown', key);
    return () => {
      document.removeEventListener('fullscreenchange', changed);
      window.removeEventListener('keydown', key);
      if (document.fullscreenElement) void document.exitFullscreen();
    };
  }, [on]);

  const toggle = useCallback(() => {
    setOn((was) => !was);
    if (!on) void document.documentElement.requestFullscreen?.().catch(() => undefined);
  }, [on]);
  return [on, toggle];
}
