import { useCallback, useEffect, useRef } from 'react';

// src/karaoke/finish/scrollReveal.ts
// 完成页的滚动条只在滚动时露出：在捕获阶段听 scroll（scroll 不冒泡，捕获能拿到），
// 给滚动的容器挂 .is-scrolling，停手一会再摘掉。样式侧见 finish.css 的滚动条一节。
// 类直接写在 React 的节点上，靠的是那几个容器的 className 是常量串、重渲染不会改写它；
// 以后谁把 .is-scrolling 也写进 JSX，这里挂上去的类就会被冲掉。

/** 松手后滚动条还留多久。滑块是伪元素，没法过渡，到点就消失。 */
const IDLE_MS = 700;

/** 刚做过程序化滚动时，这一小段里的 scroll 事件不算「用户在滚」。 */
const PROGRAMMATIC_MS = 200;

/** 返回一个标记：调用它之后的滚动（例如跟随当前句的 scrollIntoView）不点亮滚动条。 */
export const useScrollReveal = (): (() => void) => {
    const programmaticAt = useRef(0);

    useEffect(() => {
        const timers = new Map<Element, number>();
        const hide = (element: Element) => {
            element.classList.remove('is-scrolling');
            timers.delete(element);
        };
        const onScroll = (event: Event) => {
            if (performance.now() - programmaticAt.current < PROGRAMMATIC_MS) return;
            const element = event.target;
            // 只认完成页里的容器，页面上别处的滚动不牵动它。
            if (!(element instanceof HTMLElement) || !element.closest('.kfinish')) return;
            if (element.scrollWidth <= element.clientWidth && element.scrollHeight <= element.clientHeight) return;
            element.classList.add('is-scrolling');
            const pending = timers.get(element);
            if (pending !== undefined) window.clearTimeout(pending);
            timers.set(element, window.setTimeout(() => hide(element), IDLE_MS));
        };
        document.addEventListener('scroll', onScroll, { capture: true, passive: true });
        return () => {
            document.removeEventListener('scroll', onScroll, true);
            for (const [element, timer] of [...timers]) {
                window.clearTimeout(timer);
                element.classList.remove('is-scrolling');
            }
            timers.clear();
        };
    }, []);

    return useCallback(() => { programmaticAt.current = performance.now(); }, []);
};
