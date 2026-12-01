import React from 'react';
import { Check } from 'lucide-react';

// src/components/shared/SelectionCheckbox.tsx
// 列表里的勾选框：和页面上其它控件同一套取色（描边用文字色的低透明度，选中时反色填充），
// 不用浏览器原生方框——原生控件在玻璃面板里颜色不受主题控制，看起来是另一个界面。
// 无标签（行内或表头），名字由调用方给 aria-label；键盘可按、读屏报角色与选中状态。

export const SelectionCheckbox: React.FC<{
    checked: boolean;
    onChange: (checked: boolean) => void;
    label: string;
    disabled?: boolean;
    className?: string;
}> = ({ checked, onChange, label, disabled = false, className = '' }) => (
    <button
        type="button"
        role="checkbox"
        aria-checked={checked}
        aria-label={label}
        disabled={disabled}
        onClick={event => {
            event.stopPropagation();
            onChange(!checked);
        }}
        className={`w-4 h-4 shrink-0 grid place-items-center rounded-[5px] border transition-colors ${disabled ? 'opacity-40 cursor-default' : 'cursor-pointer'} ${className}`}
        style={{
            borderColor: checked
                ? 'var(--text-primary)'
                : 'color-mix(in srgb, var(--text-primary) 28%, transparent)',
            backgroundColor: checked ? 'var(--text-primary)' : 'transparent',
            color: 'var(--bg-color)',
        }}
    >
        {checked && <Check size={11} strokeWidth={3.2} />}
    </button>
);

export default SelectionCheckbox;
