// sources/lxmusic/main/mediaType.ts
// 签发音频地址前的探测判定：一个回答头说的是不是能交给 <audio> 的媒体。
// 取不到的歌有的平台回一张网页（200 text/html），只看状态码会把它当成音频签出去，
// 播放器拿到就是 MEDIA_ERR_SRC_NOT_SUPPORTED。单独成模块，main 入口仍只有一个 default 导出
// （打包要求 main entry 只能 default），测试也能直接引它而不碰 main 入口。

export const isAudioMediaType = (contentType: string): boolean => {
    const type = (contentType ?? '').split(';')[0].trim().toLowerCase();
    return type === '' || type.startsWith('audio/') || type.startsWith('video/')
        || type === 'application/octet-stream' || type === 'application/ogg';
};
