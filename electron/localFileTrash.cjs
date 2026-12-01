// electron/localFileTrash.cjs
// 把本地乐库里下载入库的歌（filePath 是绝对路径、没有目录句柄）移到系统回收站。
// 导入歌走渲染层的 File System Access API（deleteLocalSongFile）；只有绝对路径这条走这里。
// 路径严格校验：必须是绝对路径、指向文件、且带音频扩展名，拒绝对目录/其它文件的删除。
// 回收站可恢复，不用 unlink。

const fsp = require('fs').promises;
const path = require('path');

const AUDIO_EXTENSIONS = new Set([
    '.mp3', '.flac', '.m4a', '.aac', '.ogg', '.opus', '.wav', '.wma', '.ape', '.mpc', '.aiff', '.alac',
]);

/** 只放行绝对路径 + 音频扩展名 + 已存在的普通文件。 */
const isTrashableAudioFile = async (filePath) => {
    if (typeof filePath !== 'string' || filePath.length === 0) return false;
    if (!path.isAbsolute(filePath)) return false;
    if (!AUDIO_EXTENSIONS.has(path.extname(filePath).toLowerCase())) return false;
    try {
        const stat = await fsp.stat(filePath);
        return stat.isFile();
    } catch {
        return false;
    }
};

/** 把单个音频文件移到回收站；路径校验由 isTrashableAudioFile 负责。 */
const trashLocalAudioFile = async (shell, filePath) => {
    if (!(await isTrashableAudioFile(filePath))) return { ok: false, reason: 'invalid-file' };
    try {
        await shell.trashItem(filePath);
        return { ok: true };
    } catch (error) {
        console.warn('[LocalFileTrash] could not move file to trash', error);
        return { ok: false, reason: 'trash-failed' };
    }
};

module.exports = { trashLocalAudioFile, isTrashableAudioFile };
