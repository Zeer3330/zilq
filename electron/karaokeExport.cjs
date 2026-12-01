'use strict';

const fs = require('fs');
const path = require('path');
const { resolveFfmpeg, TRANSCODE_RUNTIME_DIR } = require('./ffmpeg.cjs');
const { runProcess, validateArgs } = require('./transcode/runner.cjs');

// electron/karaokeExport.cjs
// K 歌成品的多格式导出：渲染层给 id + WAV 字节 + 格式，主进程写到固定的 take 目录并转码。
// 路径只由主进程拼（不接受调用方给的路径），渲染层拿到的是结果路径。
// 转码复用 ffmpeg-audio 运行时与 transcode/runner 的失败/超时/校验逻辑，不另起一套进程管理。

const AUDIO_FORMATS = Object.freeze({
    wav: null,
    flac: ['-c:a', 'flac', '-compression_level', '5', '-f', 'flac'],
    mp3: ['-c:a', 'libmp3lame', '-b:a', '192k', '-f', 'mp3'],
    m4a: ['-c:a', 'aac', '-b:a', '192k', '-f', 'ipod'],
});

const EXTENSION_OF = Object.freeze({ wav: 'wav', flac: 'flac', mp3: 'mp3', m4a: 'm4a' });

const encoderArgsOf = (inputPath, outputPath, format) => [
    '-hide_banner', '-nostdin', '-v', 'error', '-xerror', '-y',
    '-i', inputPath,
    '-map', '0:a:0', '-vn', '-sn', '-dn', '-map_metadata', '-1',
    '-ar', '44100', '-ac', '2',
    ...(AUDIO_FORMATS[format] ?? AUDIO_FORMATS.wav),
    outputPath,
];

const takeDirOf = (app, id) => path.join(app.getPath('userData'), 'karaoke', 'takes', id);

/**
 * 把一手 WAV 导出成指定格式。`vocal` 为真时导出玩家自己的干声（vocal.<ext>），否则导出成品（mix.<ext>）。
 * `format === 'wav'` 只写来源 WAV；其他格式先落同名 WAV 再转码，失败时抛出（渲染层据此提示，不改已有文件）。
 */
const exportTakeAudio = async ({ app, id, wav, format, vocal = false }) => {
    // wav 的编码参数是 null（直通），不能用真值判断支持与否。
    if (!Object.hasOwn(AUDIO_FORMATS, format)) throw new Error('Unsupported karaoke export format');
    const dir = takeDirOf(app, id);
    await fs.promises.mkdir(dir, { recursive: true });
    const name = vocal ? 'vocal' : 'mix';
    const wavPath = path.join(dir, `${name}.wav`);
    const buffer = Buffer.from(wav);
    await fs.promises.writeFile(wavPath, buffer);
    if (format === 'wav') return { filePath: wavPath, size: buffer.length };

    const outputPath = path.join(dir, `${name}.${EXTENSION_OF[format]}`);
    const resolved = await resolveFfmpeg({
        appGetAppPath: () => app.getAppPath(),
        packagedDirName: TRANSCODE_RUNTIME_DIR,
    });
    if (!resolved.available || !resolved.path) {
        const error = new Error('FFmpeg is not available for karaoke export');
        error.code = 'FFMPEG_MISSING';
        throw error;
    }
    await runProcess({ executable: resolved.path, args: encoderArgsOf(wavPath, outputPath, format) });
    const stat = await fs.promises.stat(outputPath);
    if (!stat.isFile() || stat.size < 128) {
        const error = new Error('FFmpeg produced an empty karaoke export');
        error.code = 'INVALID_OUTPUT';
        throw error;
    }
    // 校验产物能完整解码：编码器把末尾丢掉时，用户拿到的文件会在播放器里截断。
    await runProcess({ executable: resolved.path, args: validateArgs(outputPath) });
    console.info('[Karaoke] export', id, name, format, stat.size);
    return { filePath: outputPath, size: stat.size };
};

module.exports = { AUDIO_FORMATS, exportTakeAudio };
