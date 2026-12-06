import cues from "./narration.json";

const get = (id) => document.getElementById(id);
const picture = get("picture");
const startButton = get("record-voice");
const cancelButton = get("discard-voice");
const status = get("voice-status");
const clock = (s) =>
  Math.floor(s / 60) + ":" + String(Math.floor(s % 60)).padStart(2, "0");
const supported = Boolean(
  navigator.mediaDevices?.getUserMedia &&
    window.MediaRecorder &&
    HTMLCanvasElement.prototype.captureStream &&
    window.AudioContext,
);
const formats = [
  "video/mp4;codecs=avc1.42E01E,mp4a.40.2",
  "video/mp4",
  "video/webm;codecs=vp8,opus",
  "video/webm",
];
const mime =
  supported && formats.find((type) => MediaRecorder.isTypeSupported(type));
let active = null,
  savedURL = "",
  lastCue = -1;

function updateCue(force = false) {
  const time = picture.currentTime || 0;
  const index = Math.max(
    0,
    cues.findLastIndex((cue) => cue.start <= time),
  );
  if (!force && lastCue === index) return;
  lastCue = index;
  const c = cues[index];
  get("cue-time").textContent = clock(c.start) + " – " + clock(c.end);
  get("cue-title").textContent = c.title;
  get("cue-words").textContent = c.en;
  get("cue-next").textContent = cues[index + 1]
    ? "Up next · " + cues[index + 1].title
    : "The recording ends after this cue.";
}
function renderScript() {
  get("script-list").replaceChildren(
    ...cues.map((c) => {
      const item = document.createElement("li");
      const stamp = document.createElement("strong");
      stamp.textContent = clock(c.start) + "  ";
      const words = document.createElement("span");
      words.textContent = c.en;
      item.append(stamp, words);
      return item;
    }),
  );
  updateCue(true);
}
function controls() {
  const ready = picture.readyState >= HTMLMediaElement.HAVE_CURRENT_DATA;
  startButton.disabled = Boolean(active) || !mime || !ready;
  cancelButton.hidden = !active;
  picture.controls = !active;
}
function release(session) {
  cancelAnimationFrame(session.frame);
  clearTimeout(session.stall);
  for (const track of session.stream?.getTracks() || []) track.stop();
  for (const track of session.microphone?.getTracks() || []) track.stop();
  if (session.audio && session.audio.state !== "closed")
    session.audio.close().catch(() => {});
}
function cancel(message) {
  if (!active) return;
  const session = active;
  active = null;
  picture.pause();
  if (session.recorder && session.recorder.state !== "inactive")
    session.recorder.stop();
  release(session);
  status.textContent = message;
  controls();
}
function complete(session) {
  if (active !== session) return;
  active = null;
  release(session);
  controls();
  if (!session.finished || !session.parts.length) {
    status.textContent = "The recording was interrupted. Start a new take when you’re ready.";
    return;
  }
  const type = session.recorder.mimeType;
  const blob = new Blob(session.parts, { type });
  if (savedURL) URL.revokeObjectURL(savedURL);
  savedURL = URL.createObjectURL(blob);
  get("take-preview").src = savedURL;
  const save = get("save-take");
  save.href = savedURL;
  save.download = "Daybook-narrated." + (type.includes("mp4") ? "mp4" : "webm");
  get("voice-result").hidden = false;
  status.textContent =
    session.audible.size < 3
      ? "Little sound was detected. Listen to your take and check your microphone."
      : "Your take is ready. Play it back, then download the narrated video.";
}
async function record() {
  if (startButton.disabled || active) return;
  const session = { parts: [], audible: new Set(), finished: false };
  active = session;
  controls();
  picture.pause();
  picture.currentTime = 0;
  picture.playbackRate = 1;
  get("take-preview").pause();
  updateCue(true);
  status.textContent = "Allow microphone access to start the three-second countdown.";
  try {
    session.audio = new AudioContext();
    await session.audio.resume();
    const mic = await navigator.mediaDevices.getUserMedia({
      audio: { echoCancellation: true, noiseSuppression: true },
      video: false,
    });
    if (active !== session) {
      mic.getTracks().forEach((t) => t.stop());
      return;
    }
    session.microphone = mic;
    mic.getAudioTracks()[0].addEventListener("ended", () => {
      if (active === session && !session.finished)
        cancel("The microphone disconnected. Reconnect it and start a new take.");
    });
    const analyser = session.audio.createAnalyser();
    session.audio.createMediaStreamSource(mic).connect(analyser);
    analyser.fftSize = 512;
    const samples = new Float32Array(analyser.fftSize);
    const canvas = document.createElement("canvas");
    canvas.width = picture.videoWidth;
    canvas.height = picture.videoHeight;
    const ctx = canvas.getContext("2d", { alpha: false });
    const draw = () => {
      if (active !== session || session.finished) return;
      ctx.drawImage(picture, 0, 0, canvas.width, canvas.height);
      analyser.getFloatTimeDomainData(samples);
      if (
        session.recorder?.state === "recording" &&
        samples.some((v) => Math.abs(v) > 0.009)
      )
        session.audible.add(lastCue);
      session.frame = requestAnimationFrame(draw);
    };
    draw();
    session.stream = canvas.captureStream(25);
    session.stream.addTrack(mic.getAudioTracks()[0]);
    session.recorder = new MediaRecorder(session.stream, {
      mimeType: mime,
      videoBitsPerSecond: 2400000,
      audioBitsPerSecond: 128000,
    });
    session.recorder.ondataavailable = ({ data }) => {
      if (data.size) session.parts.push(data);
    };
    session.recorder.onerror = () => {
      if (active === session)
        cancel("The browser stopped recording. Try again or download the video and record separately.");
    };
    session.recorder.onstop = () => complete(session);
    for (const seconds of [3, 2, 1]) {
      if (active !== session) return;
      status.textContent = "Starting in " + seconds + " · " + cues[0].title;
      await new Promise((r) => setTimeout(r, 1000));
    }
    if (active !== session) return;
    session.recorder.start(1000);
    await picture.play();
    if (active === session)
      status.textContent = "Recording. Keep this tab open and follow the prompts.";
  } catch (error) {
    if (active === session)
      cancel(
        error.name === "NotAllowedError"
          ? "Allow microphone access in your browser, then try again."
          : "Recording could not start. Check your microphone or download the video and record separately.",
      );
  }
}
picture.addEventListener("ended", () => {
  if (!active?.recorder || active.recorder.state === "inactive") return;
  active.finished = true;
  active.recorder.stop();
});
picture.addEventListener("waiting", () => {
  if (active?.recorder?.state !== "recording") return;
  const s = active;
  s.recorder.pause();
  status.textContent = "The video is buffering. Recording is paused.";
  s.stall = setTimeout(() => {
    if (active === s) cancel("The video stopped loading. Try again when your connection recovers.");
  }, 30000);
});
picture.addEventListener("playing", () => {
  if (active?.recorder?.state !== "paused") return;
  clearTimeout(active.stall);
  active.recorder.resume();
  status.textContent = "The video is playing. Recording has resumed.";
});
picture.addEventListener("timeupdate", () => updateCue());
picture.addEventListener("loadeddata", () => {
  controls();
  if (!active && !savedURL && mime)
    status.textContent =
      "Ready to rehearse or record · " + clock(picture.duration);
});
picture.addEventListener("error", () => {
  cancel("The video could not load.");
  status.textContent = "The video could not load. Try refreshing or download the silent video.";
});
startButton.addEventListener("click", record);
cancelButton.addEventListener("click", () =>
  cancel("Take canceled. You can start again."),
);
document.addEventListener("visibilitychange", () => {
  if (active && document.hidden)
    cancel("Recording stopped when you left this tab. Keep it in the foreground for the next take.");
});
window.addEventListener("pagehide", () => cancel(""));
renderScript();
controls();
if (!mime)
  status.textContent =
    "This browser cannot record the video and microphone together. Use desktop Chrome or download the video and record separately.";
else if (!startButton.disabled)
  status.textContent = "Ready to rehearse or record · " + clock(picture.duration);
