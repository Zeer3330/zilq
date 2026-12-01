// src/karaoke/settle/alignNotice.ts
// 自动对齐的结果提示：成功给出整曲偏移与调整句数；失败只报失败，不改任何参数。
export type AlignNotice = { kind: 'applied'; ms: number; lines: number } | { kind: 'failed' };
