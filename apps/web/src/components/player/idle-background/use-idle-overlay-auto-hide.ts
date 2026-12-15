import { useEffect, useState } from 'react';

export const IDLE_OVERLAY_AUTO_HIDE_MS = 5 * 60 * 1000;
const LOCAL_INPUT = ['keydown', 'pointerdown', 'pointermove', 'touchstart', 'wheel'];
const GESTURE_EVENTS = ['mousedown', 'mouseup', 'click', 'touchend'];
const GESTURE_WINDOW_MS = 800;

function swallow(event: Event) {
    event.preventDefault();
    event.stopPropagation();
    event.stopImmediatePropagation();
}

export function useIdleOverlayAutoHide(
    enabled: boolean,
    timeoutMs = IDLE_OVERLAY_AUTO_HIDE_MS,
): { hidden: boolean } {
    const [hidden, setHidden] = useState(false);

    useEffect(() => {
        setHidden(false);
        if (!enabled) return;

        let isHidden = false;
        let timer: ReturnType<typeof setTimeout>;
        let swallowUntil = 0;
        const restartTimer = () => {
            clearTimeout(timer);
            timer = setTimeout(() => {
                isHidden = true;
                setHidden(true);
            }, timeoutMs);
        };
        const reveal = () => {
            if (isHidden) {
                isHidden = false;
                setHidden(false);
            }
            restartTimer();
        };
        const onInput = (event: Event) => {
            const { type } = event;
            if (type === 'pointerdown') swallowUntil = 0;
            if (isHidden) {
                if (type === 'pointerdown' || type === 'touchstart') {
                    swallowUntil = Date.now() + GESTURE_WINDOW_MS;
                    swallow(event);
                } else if (type === 'keydown') {
                    swallow(event);
                }
            }
            reveal();
        };
        const onGesture = (event: Event) => {
            if (Date.now() >= swallowUntil) return;
            if (event.type === 'click') swallowUntil = 0;
            swallow(event);
        };
        const onVisibility = () => {
            if (document.visibilityState === 'visible') reveal();
        };

        const capture = { capture: true, passive: false };
        for (const type of LOCAL_INPUT) window.addEventListener(type, onInput, capture);
        for (const type of GESTURE_EVENTS) window.addEventListener(type, onGesture, capture);
        document.addEventListener('visibilitychange', onVisibility);
        restartTimer();

        return () => {
            clearTimeout(timer);
            for (const type of LOCAL_INPUT) window.removeEventListener(type, onInput, capture);
            for (const type of GESTURE_EVENTS) window.removeEventListener(type, onGesture, capture);
            document.removeEventListener('visibilitychange', onVisibility);
        };
    }, [enabled, timeoutMs]);

    return { hidden: enabled && hidden };
}
