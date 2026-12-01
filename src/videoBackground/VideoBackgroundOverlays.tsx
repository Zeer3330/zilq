import React from 'react';
import FloatingVideoWindow from './FloatingVideoWindow';
import MvCandidatePicker from './MvCandidatePicker';
import MvLoginPanel from './MvLoginPanel';

// src/videoBackground/VideoBackgroundOverlays.tsx
// 视频背景在应用级浮层上的三件东西：小窗（常驻）、挑片面板、扫码登录。AppShell 里挂一次，
// 播放页、资料库、K 歌页都能看到；它们自己按设置与状态决定画不画。

const VideoBackgroundOverlays: React.FC = () => (
    <>
        <FloatingVideoWindow />
        <MvCandidatePicker />
        <MvLoginPanel />
    </>
);

export default VideoBackgroundOverlays;
