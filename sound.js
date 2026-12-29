const button = document.querySelector('#sound');
const label = button.querySelector('.label') || button;
let context;
let tracks;
let enabled = false;
let previous = 0;
let armed = true;
let impact;

async function loadTrack(name) {
  const response = await fetch('./audio/' + name + '.mp3');
  if (!response.ok) throw new Error(name);
  const buffer = await context.decodeAudioData(await response.arrayBuffer());
  const gain = context.createGain();
  gain.gain.value = 0;
  gain.connect(context.destination);
  return { buffer, gain };
}

function play(track, loop) {
  const source = context.createBufferSource();
  source.buffer = track.buffer;
  source.loop = loop;
  source.connect(track.gain);
  source.start();
  return source;
}

function mix(beat) {
  const ramp = (start, end) => Math.min(1, Math.max(0, (beat - start) / (end - start)));
  const levels = [
    0.72 * (1 - ramp(0.65, 1.9)),
    ramp(2.55, 3.95) * (0.55 - 0.42 * ramp(4, 5) - 0.06 * ramp(5, 6)),
    0.58 * ramp(4.25, 5) * (1 - ramp(5.2, 5.95)),
    0.32 * ramp(1.7, 2.1) * (1 - ramp(3, 3.65)),
  ];
  tracks.forEach(({ gain }, index) => {
    gain.gain.setTargetAtTime(levels[index], context.currentTime, 0.12);
  });
}

export function updateSound(beat) {
  if (beat < 1.4) armed = true;
  if (enabled && !document.hidden) {
    mix(beat);
    if (armed && previous < 2.23 && beat >= 2.23 && beat < 2.65) {
      impact?.stop();
      impact = play(tracks[3], false);
      armed = false;
    }
  }
  previous = beat;
}

button.addEventListener('click', async () => {
  button.disabled = true;
  try {
    context ??= new AudioContext();
    if (enabled) {
      impact?.stop();
      await context.suspend();
      enabled = false;
    } else {
      await context.resume();
      if (!tracks) {
        label.textContent = 'تحميل الصوت…';
        tracks = await Promise.all(['home', 'wind', 'camp', 'impact'].map(loadTrack));
        tracks.slice(0, 3).forEach(track => play(track, true));
      }
      mix(previous);
      enabled = true;
      if (document.hidden) await context.suspend();
    }
    label.textContent = enabled ? 'كتم الصوت' : 'تشغيل الصوت';
  } catch {
    enabled = false;
    label.textContent = 'إعادة المحاولة';
  } finally {
    button.setAttribute('aria-pressed', String(enabled));
    button.disabled = false;
  }
});

document.addEventListener('visibilitychange', () => {
  if (!enabled) return;
  if (document.hidden) {
    impact?.stop();
    context.suspend();
  } else {
    mix(previous);
    context.resume();
  }
});
