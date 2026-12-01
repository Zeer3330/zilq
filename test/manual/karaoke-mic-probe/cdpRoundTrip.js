// 在 CDP 页面里求值的表达式：用真实麦克风 + 默认输出做一次声学环回，量出耳返往返。
// 用法：node launcher/cdp.mjs eval "$(cat test/manual/karaoke-mic-probe/cdpRoundTrip.js)"
// 只发 1.6 秒低音量短促 click，找不到回声就报 no-echo，不当成 0 ms。
(async () => {
  const RATE = 48000;
  const LEAD = 0.25;
  const DURATION = 1.9;
  const CLICKS = [0.3, 0.5, 0.7, 0.9, 1.1, 1.3, 1.5];
  const stream = await navigator.mediaDevices.getUserMedia({
    audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false },
  });
  const track = stream.getAudioTracks()[0];
  const settings = track.getSettings();
  const capabilities = track.getCapabilities?.() ?? {};
  const ctx = new AudioContext({ latencyHint: 'interactive', sampleRate: RATE });
  const src = ctx.createMediaStreamSource(stream);
  const recorder = ctx.createScriptProcessor(2048, 1, 1);
  const sink = ctx.createGain();
  sink.gain.value = 0;
  src.connect(recorder);
  recorder.connect(sink);
  sink.connect(ctx.destination);

  const chunks = [];
  let recStart = -1;
  recorder.onaudioprocess = (event) => {
    if (recStart < 0) recStart = ctx.currentTime;
    chunks.push(new Float32Array(event.inputBuffer.getChannelData(0)));
  };

  const clickLen = Math.round(RATE * 0.004);
  const template = new Float32Array(clickLen);
  for (let i = 0; i < clickLen; i += 1) {
    const w = 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / (clickLen - 1));
    template[i] = w * Math.sin((2 * Math.PI * 1000 * i) / RATE);
  }
  const ref = new Float32Array(Math.ceil(DURATION * RATE));
  const t0 = ctx.currentTime + LEAD;
  for (const at of CLICKS) {
    const offset = Math.round((at + LEAD) * RATE);
    for (let i = 0; i < clickLen && offset + i < ref.length; i += 1) ref[offset + i] = template[i];
  }
  const buffer = ctx.createBuffer(1, ref.length, RATE);
  buffer.copyToChannel(ref, 0);
  const player = ctx.createBufferSource();
  player.buffer = buffer;
  const outGain = ctx.createGain();
  outGain.gain.value = 0.22;
  player.connect(outGain);
  outGain.connect(ctx.destination);
  player.start(t0);

  await new Promise(resolve => setTimeout(resolve, DURATION * 1000));
  player.stop();
  recorder.onaudioprocess = null;
  src.disconnect();
  recorder.disconnect();
  sink.disconnect();
  stream.getTracks().forEach(t => t.stop());
  const baseLatency = ctx.baseLatency;
  const outputLatency = ctx.outputLatency;
  await ctx.close();

  const length = chunks.reduce((n, c) => n + c.length, 0);
  const mic = new Float32Array(length);
  let at = 0;
  for (const chunk of chunks) { mic.set(chunk, at); at += chunk.length; }
  let energy = 0;
  for (const v of mic) energy += v * v;
  const rms = Math.sqrt(energy / Math.max(1, length));

  // 只搜 0–350 ms：比这更晚的一定不是耳返，而是房间反射或人的说话声。
  const maxLag = Math.round(RATE * 0.35);
  let best = { lag: -1, score: 0 };
  const refEnergy = CLICKS.length * template.reduce((s, v) => s + v * v, 0);
  for (let lag = 0; lag < maxLag; lag += 1) {
    let dot = 0;
    // 稀疏采点：每个 click 4 ms，只需在 click 窗口里算。
    for (const c of CLICKS) {
      const start = Math.round((c + LEAD) * RATE);
      for (let i = 0; i < clickLen; i += 1) {
        const j = start + i + lag;
        if (j < mic.length) dot += mic[j] * template[i];
      }
    }
    if (dot > best.score) best = { lag, score: dot };
  }
  const correlation = refEnergy > 0 ? best.score / refEnergy : 0;
  const echoMs = best.lag >= 0 ? best.lag / RATE * 1000 - LEAD * 1000 : null;
  return {
    context: { sampleRate: RATE, baseLatencyMs: baseLatency * 1000, outputLatencyMs: outputLatency * 1000 },
    capture: {
      label: track.label,
      sampleRate: settings.sampleRate,
      channelCount: settings.channelCount,
      latencyMs: (capabilities.latency?.min ?? null) !== null ? capabilities.latency.min * 1000 : null,
    },
    recording: { samples: length, seconds: length / RATE, rms, firstChunkAtSec: recStart },
    echo: { found: correlation > 0.08 && rms > 1e-4, correlation, rawLagMs: best.lag / RATE * 1000, roundTripMs: echoMs },
  };
})()
