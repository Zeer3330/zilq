import React, { useEffect, useRef, useState } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import { ArrowDownUp, Check } from 'lucide-react';
import { useTranslation } from 'react-i18next';

// src/components/shared/SortIconMenu.tsx
// 图标形态的排序控件：一颗排序图标按钮，点开后列出排序方式，当前项高亮。
// 和 CustomSelect 的下拉框是两种东西——这里给工具栏那种"只想占一个图标位"的场景用。

export type SortIconOption = {
    value: string;
    label: string;
};

const SortIconMenu: React.FC<{
    value: string;
    onChange: (value: string) => void;
    options: SortIconOption[];
    ariaLabel?: string;
    /** 有筛选态时给图标上色，提示当前不是默认排序。 */
    isActive?: boolean;
}> = ({ value, onChange, options, ariaLabel, isActive = false }) => {
    const { t } = useTranslation();
    const [isOpen, setIsOpen] = useState(false);
    const containerRef = useRef<HTMLDivElement>(null);
    const buttonRef = useRef<HTMLButtonElement>(null);
    const label = ariaLabel ?? t('localMusic.panelSort');

    useEffect(() => {
        if (!isOpen) return;
        const closeOnOutsideClick = (event: MouseEvent) => {
            if (!containerRef.current?.contains(event.target as Node)) setIsOpen(false);
        };
        document.addEventListener('mousedown', closeOnOutsideClick);
        return () => document.removeEventListener('mousedown', closeOnOutsideClick);
    }, [isOpen]);

    return (
        <div
            ref={containerRef}
            className="relative shrink-0"
            data-sort-icon-menu
            onKeyDown={(event) => {
                if (event.key !== 'Escape' || !isOpen) return;
                event.stopPropagation();
                setIsOpen(false);
                buttonRef.current?.focus();
            }}
        >
            <button
                ref={buttonRef}
                type="button"
                onClick={() => setIsOpen(current => !current)}
                aria-label={label}
                aria-haspopup="menu"
                aria-expanded={isOpen}
                title={label}
                className={`h-8 w-8 flex items-center justify-center rounded-full transition-colors ${
                    isOpen ? 'bg-black/10 dark:bg-white/15' : 'hover:bg-black/10 dark:hover:bg-white/10'
                }`}
                style={{ color: isActive ? 'var(--text-primary)' : 'var(--text-secondary)' }}
            >
                <ArrowDownUp size={16} />
            </button>

            <AnimatePresence>
                {isOpen && (
                    <motion.div
                        initial={{ opacity: 0, y: -6, scale: 0.96 }}
                        animate={{ opacity: 1, y: 0, scale: 1 }}
                        exit={{ opacity: 0, y: -6, scale: 0.96 }}
                        transition={{ duration: 0.16, ease: 'easeOut' }}
                        role="menu"
                        className="absolute right-0 top-10 z-[90] w-40 rounded-2xl border p-1.5 shadow-xl backdrop-blur-2xl theme-glass-panel"
                    >
                        {options.map(option => {
                            const active = option.value === value;
                            return (
                                <button
                                    key={option.value}
                                    type="button"
                                    role="menuitemradio"
                                    aria-checked={active}
                                    onClick={() => { onChange(option.value); setIsOpen(false); }}
                                    className={`relative flex w-full items-center rounded-xl px-3 py-2 text-left text-xs transition-colors ${
                                        active ? 'font-semibold' : 'hover:bg-black/5 dark:hover:bg-white/5'
                                    }`}
                                    style={active ? {
                                        color: 'var(--accent-color, #4a9eff)',
                                        backgroundColor: 'color-mix(in srgb, var(--text-primary) 8%, transparent)',
                                    } : { color: 'var(--text-primary)' }}
                                >
                                    <span className="min-w-0 flex-1 truncate">{option.label}</span>
                                    {active && <Check size={14} className="ml-1 opacity-80" />}
                                </button>
                            );
                        })}
                    </motion.div>
                )}
            </AnimatePresence>
        </div>
    );
};

export default SortIconMenu;
