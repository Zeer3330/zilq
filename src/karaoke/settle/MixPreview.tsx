import React, { useEffect, useRef, useState } from 'react';
import { Pause, Play } from 'lucide-react';
import { useTranslation } from 'react-i18next';

// src/karaoke/settle/MixPreview.tsx
// 结算页的成品试听条：播放/暂停、进度与时长都自己画。原生 <audio controls> 与深色面板不合风格，
// 在结算页的 flex 列里还会被压成 0 高（用户看到的就是「没有成品预览」）；audio 元素只当播放引擎，自己隐藏。
// 换源意味着按新参数重混：元素按 src 重建，元数据一到就把「播到哪儿、在不在播」接回去，听感不断。

type Props = {
    src: string | null;
    durationSec: number;
    /** 正在按当前参数重混：试听条不打断播放，只把状态写清楚。 */
    rendering: boolean;
};

const clockOf = (sec: number): string => {
    if (!Number.isFinite(sec) || sec <= 0) return '0:00';
    const whole = Math.floor(sec);
    return `${Math.floor(whole / 60)}:${String(whole % 60).padStart(2, '0')}`;
};

const MixPreview: React.FC<Props> = ({ src, durationSec, rendering }) => {
    const { t } = useTranslation();
    const audioRef = useRef<HTMLAudioElement | null>(null);
    // 只有按钮改 playing：换源时浏览器自己触发的 pause 不能算「用户暂停」，否则重混后就悄悄停了。
    const resumeRef = useRef({ at: 0, playing: false, hadSrc: false });
    /** 新元素加载元数据时要接回去的位置与播放状态；在换源的那一帧记下。 */
    const pendingRef = useRef<{ at: number; play: boolean } | null>(null);
    const lastSrcRef = useRef<string | null>(null);
    const [playing, setPlaying] = useState(false);
    const [position, setPosition] = useState(0);
    const [length, setLength] = useState(durationSec);

    if (lastSrcRef.current !== src) {
        pendingRef.current = { at: resumeRef.current.at, play: resumeRef.current.playing || !resumeRef.current.hadSrc };
        lastSrcRef.current = src;
    }

    useEffect(() => () => { audioRef.current?.pause(); }, []);

    const toggle = () => {
        const audio = audioRef.current;
        if (!audio || !src) return;
        if (audio.paused) {
            resumeRef.current.playing = true;
            void audio.play().catch(() => undefined);
        } else {
            resumeRef.current.playing = false;
            audio.pause();
        }
    };

    const seek = (value: number) => {
        const audio = audioRef.current;
        if (!audio) return;
        const end = Number.isFinite(audio.duration) && audio.duration > 0 ? audio.duration : durationSec;
        audio.currentTime = Math.min(Math.max(0, value), Math.max(0, end - 0.02));
        resumeRef.current.at = audio.currentTime;
        setPosition(audio.currentTime);
    };

    /** 元数据到了才能定位；第一次出成品自动放一遍，之后接着用户刚才的状态。 */
    const handleMetadata = (audio: HTMLAudioElement) => {
        const lengthSec = Number.isFinite(audio.duration) && audio.duration > 0 ? audio.duration : durationSec;
        setLength(lengthSec);
        const pending = pendingRef.current;
        pendingRef.current = null;
        if (pending && pending.at > 0.05) {
            audio.currentTime = Math.min(pending.at, Math.max(0, lengthSec - 0.05));
            setPosition(audio.currentTime);
            resumeRef.current.at = audio.currentTime;
        }
        resumeRef.current.hadSrc = true;
        if (pending?.play) {
            resumeRef.current.playing = true;
            void audio.play().catch(() => undefined);
        }
    };

    const status = !src
        ? t('karaoke.previewPending')
        : rendering ? t('karaoke.previewRendering') : t('karaoke.previewHint');

    return (
        <section className="kstage-settle-card kstage-preview-card">
            <div className="kstage-settle-head-row">
                <span className="ctitle">{t('karaoke.previewTitle')}</span>
                <span className="cnote">{status}</span>
            </div>
            <div className="kstage-preview">
                <button
                    className="kstage-preview-btn"
                    onClick={toggle}
                    disabled={!src}
                    aria-label={playing ? t('karaoke.previewPause') : t('karaoke.previewPlay')}
                >
                    {playing ? <Pause size={13} /> : <Play size={13} />}
                </button>
                <span className="mono">{clockOf(position)}</span>
                <input
                    className="kstage-slider kstage-preview-seek"
                    type="range"
                    min={0}
                    max={Math.max(0.1, length)}
                    step={0.05}
                    value={Math.min(position, length)}
                    disabled={!src}
                    onChange={event => seek(Number(event.target.value))}
                    aria-label={t('karaoke.previewSeek')}
                />
                <span className="mono">{clockOf(length)}</span>
            </div>
            <audio
                key={src ?? 'empty'}
                ref={audioRef}
                className="kstage-preview-audio"
                src={src ?? undefined}
                preload="auto"
                onPlay={() => {
                    resumeRef.current.playing = true;
                    setPlaying(true);
                }}
                onPause={() => setPlaying(false)}
                onTimeUpdate={(event) => {
                    const audio = event.currentTarget;
                    resumeRef.current.at = audio.currentTime;
                    setPosition(audio.currentTime);
                }}
                onLoadedMetadata={event => handleMetadata(event.currentTarget)}
            />
        </section>
    );
};

export default MixPreview;
