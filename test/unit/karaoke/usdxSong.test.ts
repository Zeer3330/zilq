import { describe, expect, it } from 'vitest';

import { parseUsdxSong } from '../../../src/karaoke/usdxSong';

const sample = `#TITLE:Test Song
#ARTIST:Someone
#BPM:120
#GAP:0
:0 8 -4 Hello
10 8 -6 ~
- 20 30
:20 8 -4 Next
24 8 -3 line
- 30 40
`;

describe('UltraStar 谱面解析', () => {
    it('把 BPM/GAP 和 1/4 拍时间换成秒', () => {
        const song = parseUsdxSong(sample);
        expect(song.title).toBe('Test Song');
        expect(song.artist).toBe('Someone');
        expect(song.lines).toHaveLength(2);
        // `~` 延续音节不生成新歌词字，只延长前一个字。
        expect(song.lines[0].words).toHaveLength(1);
        expect(song.lines[0].words[0]).toMatchObject({ text: 'Hello', startTime: 0 });
        expect(song.lines[0].words[0].endTime).toBeCloseTo(2.25);
        expect(song.lines[1].words[0].startTime).toBeCloseTo(2.5);
        expect(song.referenceNotes.map(note => note.midi)).toEqual([56, 54, 56, 57]);
    });

    it('GAP 是毫秒，会平移所有音符时间', () => {
        const song = parseUsdxSong(sample.replace('#GAP:0', '#GAP:500'));
        expect(song.referenceNotes[0].start).toBeCloseTo(0.5);
    });
});
