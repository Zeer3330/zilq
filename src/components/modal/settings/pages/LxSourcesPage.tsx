import React, { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link2, Loader2, PlugZap, RefreshCw, Trash2, Upload } from 'lucide-react';
import { Button, Group, Row, Select, Toggle, option, type SettingsGroupDef, type SettingsOptionDef } from '../kit';
import { SourceStateDots } from './sources/SourceStateDots';
import {
    useLxSourcesSettings,
    type LxProbeReport,
    type LxScript,
    type LxScriptState,
} from './lxSources/useLxSourcesSettings';

// src/components/modal/settings/pages/LxSourcesPage.tsx
// 「设置 → 洛雪自定义音源管理」（桌面端）：导入洛雪源脚本（选文件 / 从链接 + GitHub 镜像），把每条脚本按
// 启用 / 只用于匹配 / 停用 管理，一键实测每个脚本对每家平台的取链延迟，按延迟挑出各平台的优选脚本。
// 全部动作经 useLxSourcesSettings 打进洛雪模组；这一页只画界面。

const IMPORT: SettingsGroupDef = { id: 'lxImport', titleKey: 'lxSourcesSettings.groupImport', electronOnly: true };
const LIST: SettingsGroupDef = { id: 'lxList', titleKey: 'lxSourcesSettings.groupList', electronOnly: true };
const PROBE: SettingsGroupDef = { id: 'lxProbe', titleKey: 'lxSourcesSettings.groupProbe', electronOnly: true };
const BUNDLE: SettingsGroupDef = { id: 'lxBundle', titleKey: 'lxSourcesSettings.groupBundle', electronOnly: true };

const O = {
    fromUrl: option(IMPORT, 'lxFromUrl', 'lxSourcesSettings.fromUrl'),
    fromFile: option(IMPORT, 'lxFromFile', 'lxSourcesSettings.fromFile'),
    mirror: option(IMPORT, 'lxMirror', 'lxSourcesSettings.mirror'),
    states: option(LIST, 'lxStates', 'lxSourcesSettings.states'),
    probe: option(PROBE, 'lxProbeButton', 'lxSourcesSettings.probe'),
    bundle: option(BUNDLE, 'lxBundleButton', 'lxSourcesSettings.bundleButton'),
};

export const OPTIONS: SettingsOptionDef[] = Object.values(O);

/** 洛雪平台键 → 界面上的平台名。四家之外原样显示（脚本以后加平台也不会变成空白）。 */
const PLATFORM_LABEL: Readonly<Record<string, string>> = {
    wy: '网易云', tx: 'QQ 音乐', kg: '酷狗', kw: '酷我',
};

/** 该脚本在一家平台上声明了哪些能力（inited 的 actions），用于行内标记。 */
const capabilityText = (t: (key: string, options?: Record<string, unknown>) => string, script: LxScript): string => {
    if (script.platforms.length === 0) return t('lxSourcesSettings.noCapability');
    const actions = new Set<string>();
    for (const platform of script.platforms) {
        for (const action of script.sources[platform]?.actions ?? []) actions.add(action);
    }
    const parts: string[] = [];
    if (actions.has('search')) parts.push(t('lxSourcesSettings.capSearch'));
    if (actions.has('musicUrl')) parts.push(t('lxSourcesSettings.capUrl'));
    if (actions.has('lyric')) parts.push(t('lxSourcesSettings.capLyric'));
    return parts.length > 0 ? parts.join(' · ') : t('lxSourcesSettings.noCapability');
};

const ProbeLatency: React.FC<{ slot: LxProbeSlot; label: string; t: (key: string, options?: Record<string, unknown>) => string }> = ({ slot, label, t }) => {
    const text = slot.byId.pending
        ? '…'
        : slot.timeout
            ? t('lxSourcesSettings.probeTimeout')
            : slot.byId.ok && slot.ms !== null
                ? t('lxSourcesSettings.probeLatency', { ms: slot.ms })
                : t('lxSourcesSettings.probeNoAddress');
    return (
        <span
            className="inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-[11px] bg-[var(--st-fill2)] text-[var(--st-t2)]"
            title={`${label}${slot.byId.note ? ` · ${slot.byId.note}` : ''}`}
        >
            {text}
            {slot.pool && <span className="text-[color:var(--st-accent)]" title={t('lxSourcesSettings.probePool')}>★</span>}
        </span>
    );
};

type LxProbeSlot = LxProbeReport['scripts'][number]['platforms'][string];

/** 探测结果：每个脚本、每家平台的取链延迟；★ 表示进了该平台的优选池。 */
const ProbeResult: React.FC<{ report: LxProbeReport; t: (key: string, options?: Record<string, unknown>) => string }> = ({ report, t }) => (
    <div className="flex flex-col gap-2">
        {report.scripts.map((script) => {
            const platforms = Object.entries(script.platforms);
            return (
                <div key={script.id} className="rounded-lg bg-[var(--st-fill)] p-2.5">
                    <div className="mb-1.5 flex items-center gap-2 text-[13px] font-medium">
                        <span className="truncate">{script.name}</span>
                        <span className="text-[11px] font-normal text-[var(--st-t3)]">{t(`lxSourcesSettings.state_${script.state}`)}</span>
                    </div>
                    {platforms.length === 0 && <div className="text-[12px] text-[var(--st-t3)]">{t('lxSourcesSettings.noCapability')}</div>}
                    <div className="flex flex-wrap gap-x-4 gap-y-1.5">
                        {platforms.map(([platform, result]) => (
                            <div key={platform} className="flex items-center gap-1.5">
                                <span className="min-w-[3.5em] text-[12px] text-[var(--st-t2)]">{PLATFORM_LABEL[platform] ?? platform}</span>
                                <ProbeLatency slot={result} label={t('lxSourcesSettings.capUrl')} t={t} />
                            </div>
                        ))}
                    </div>
                </div>
            );
        })}
    </div>
);

const LxSourcesPage: React.FC = () => {
    const { t } = useTranslation();
    const {
        state, loading, busy, message, probe,
        importFromUrl, importFromFile, importFromBundle, bundles, setScriptState, removeScript, selectScript, probeAll,
    } = useLxSourcesSettings();
    const [address, setAddress] = useState('');
    const [mirror, setMirror] = useState(false);
    const [bundleId, setBundleId] = useState('pdone');
    const [bundleUrl, setBundleUrl] = useState('');

    const importBusy = busy === 'import-url';
    const probeBusy = busy === 'probe';
    const bundleBusy = busy === 'bundle';

    return (
        <>
            <Group def={IMPORT} foot={t('lxSourcesSettings.importFoot')}>
                <Row
                    option={O.fromUrl}
                    hint={t('lxSourcesSettings.fromUrlHint')}
                    note={t('lxSourcesSettings.fromUrlNote')}
                >
                    <input
                        type="url"
                        value={address}
                        onChange={event => setAddress(event.target.value)}
                        placeholder={t('lxSourcesSettings.urlPlaceholder')}
                        disabled={importBusy}
                        spellCheck={false}
                        aria-label={t('lxSourcesSettings.fromUrl')}
                        className="min-w-0 flex-1 rounded-md border border-[var(--st-line)] bg-[var(--st-surface)] px-2.5 py-1.5 text-[13px] outline-none focus:border-[var(--st-accent)]"
                    />
                    <Button
                        icon={importBusy ? Loader2 : Link2}
                        tip={t('lxSourcesSettings.fromUrl')}
                        disabled={importBusy || address.trim() === ''}
                        onClick={() => void importFromUrl(address.trim(), mirror)}
                    >
                        {t('lxSourcesSettings.importButton')}
                    </Button>
                </Row>
                <Row option={O.mirror} hint={t('lxSourcesSettings.mirrorHint')}>
                    <Toggle checked={mirror} onChange={setMirror} disabled={importBusy} />
                </Row>
                <Row option={O.fromFile} hint={t('lxSourcesSettings.fromFileHint')}>
                    <Button icon={Upload} disabled={busy === 'import-file'} onClick={() => void importFromFile()}>
                        {t('lxSourcesSettings.fromFileButton')}
                    </Button>
                </Row>
                {message && <Row notice={message.text} />}
            </Group>

            <Group def={LIST} foot={t('lxSourcesSettings.listFoot')}>
                {loading && <Row label={t('lxSourcesSettings.loading')} />}
                {!loading && state?.scripts.length === 0 && <Row label={t('lxSourcesSettings.empty')} />}
                {state?.scripts.map((script) => {
                    const scriptBusy = busy === `state:${script.id}` || busy === `remove:${script.id}` || busy === `select:${script.id}`;
                    return (
                        <Row
                            key={script.id}
                            label={(
                                <span className="inline-flex min-w-0 items-center gap-2" data-lx-script-row={script.id}>
                                    <PlugZap size={16} className="shrink-0 text-[var(--st-accent)]" aria-hidden />
                                    <span className="truncate">{script.name}</span>
                                    {script.version && <span className="shrink-0 text-[11px] text-[var(--st-t3)]">{script.version}</span>}
                                </span>
                            )}
                            hint={[
                                script.author,
                                script.platforms.map(p => PLATFORM_LABEL[p] ?? p).join(' / '),
                                capabilityText(t, script),
                            ].filter(Boolean).join(' · ')}
                            note={script.fileName ? `${script.fileName}` : undefined}
                        >
                            <Button
                                variant="quiet"
                                icon={Trash2}
                                tip={t('lxSourcesSettings.removeTip', { name: script.name })}
                                disabled={scriptBusy}
                                onClick={() => void removeScript(script.id, script.name)}
                            />
                            <SourceStateDots
                                value={script.state}
                                canMatchOnly
                                matchOnlyKnown
                                disabled={scriptBusy}
                                onChange={(next: LxScriptState) => void setScriptState(script.id, next)}
                            />
                        </Row>
                    );
                })}
                {state && state.scripts.length > 1 && (
                    <Row label={t('lxSourcesSettings.primary')} hint={t('lxSourcesSettings.primaryHint')}>
                        <select
                            value={state.activeId ?? ''}
                            disabled={busy !== null}
                            onChange={event => void selectScript(event.target.value)}
                            aria-label={t('lxSourcesSettings.primary')}
                            className="rounded-md border border-[var(--st-line)] bg-[var(--st-surface)] px-2 py-1 text-[13px] outline-none"
                        >
                            {state.scripts.map(script => <option key={script.id} value={script.id}>{script.name}</option>)}
                        </select>
                    </Row>
                )}
            </Group>

            <Group def={BUNDLE} foot={t('lxSourcesSettings.bundleFooter')}>
                <Row option={O.bundle} hint={t('lxSourcesSettings.bundleHint')} note={t('lxSourcesSettings.bundleNote')}>
                    <Select
                        value={bundleId}
                        options={[
                            { value: 'custom', label: t('lxSourcesSettings.bundleCustom') },
                            ...bundles.map(bundle => ({ value: bundle.id, label: bundle.label })),
                        ]}
                        onChange={setBundleId}
                        name={t('lxSourcesSettings.bundleSelect')}
                        disabled={bundleBusy}
                    />
                    {bundleId === 'custom' && (
                        <input
                            type="url"
                            value={bundleUrl}
                            onChange={event => setBundleUrl(event.target.value)}
                            placeholder={t('lxSourcesSettings.bundlePlaceholder')}
                            aria-label={t('lxSourcesSettings.bundleUrl')}
                            className="min-w-0 flex-1 rounded-md border border-[var(--st-line)] bg-[var(--st-surface)] px-2.5 py-1.5 text-[13px] outline-none focus:border-[var(--st-accent)]"
                        />
                    )}
                    <Button
                        icon={bundleBusy ? Loader2 : RefreshCw}
                        disabled={bundleBusy}
                        onClick={() => void importFromBundle(bundleId === 'custom' ? bundleUrl.trim() : (bundles.find(b => b.id === bundleId)?.url ?? ''), mirror)}
                    >
                        {t('lxSourcesSettings.bundleGo')}
                    </Button>
                </Row>
            </Group>

            <Group def={PROBE} foot={t('lxSourcesSettings.probeFoot')}>
                <Row
                    option={O.probe}
                    hint={t('lxSourcesSettings.probeHint')}
                    note={t('lxSourcesSettings.probeNote')}
                >
                    <Button
                        icon={probeBusy ? Loader2 : RefreshCw}
                        disabled={probeBusy || !state?.scripts.length}
                        onClick={() => void probeAll()}
                    >
                        {t('lxSourcesSettings.probeButton')}
                    </Button>
                </Row>
                {probe && <ProbeResult report={probe} t={t} />}
                {probe && (
                    <Row label={t('lxSourcesSettings.probedAt', { time: new Date(probe.probedAt).toLocaleTimeString() })} />
                )}
            </Group>
        </>
    );
};

export default LxSourcesPage;
