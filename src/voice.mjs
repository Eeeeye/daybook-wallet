import cues from "./narration.json";

const get = (id) => document.getElementById(id);
const picture = get("picture");
const startButton = get("record-voice");
const cancelButton = get("discard-voice");
const language = get("voice-language");
const status = get("voice-status");
const titles = [
  "两笔相似的来款",
  "核对两张回执",
  "查找同一个付款人",
  "查明款项用途",
  "解释一笔真实兑换",
  "用 ENS 名称找到 Daybook",
];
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
  const c = cues[index],
    en = language.value === "en";
  get("cue-time").textContent = clock(c.start) + " – " + clock(c.end);
  get("cue-title").textContent = en ? c.title : titles[index];
  get("cue-words").lang = language.value;
  get("cue-words").textContent = c[language.value];
  get("cue-next").textContent = cues[index + 1]
    ? "下一段 · " + (en ? cues[index + 1].title : titles[index + 1])
    : "这一段结束后，画面将自动停止。";
}
function renderScript() {
  get("script-list").replaceChildren(
    ...cues.map((c) => {
      const item = document.createElement("li");
      const stamp = document.createElement("strong");
      stamp.textContent = clock(c.start) + "　";
      const words = document.createElement("span");
      words.lang = language.value;
      words.textContent = c[language.value];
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
    status.textContent = "录制被中断。可以从头再录一次。";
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
      ? "有几段几乎没有检测到声音。请先试听，检查麦克风后可重新录制。"
      : "画面和人声已合并。请试听开头和结尾，再下载保存。";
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
  status.textContent = "请允许使用麦克风，随后会倒数三秒。";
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
        cancel("麦克风已断开。重新连接后再录一次。");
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
        cancel("浏览器录制中断。请重新录制，或下载画面后单独录音。");
    };
    session.recorder.onstop = () => complete(session);
    for (const seconds of [3, 2, 1]) {
      if (active !== session) return;
      status.textContent =
        seconds +
        " 秒后开始 · " +
        (language.value === "en" ? cues[0].title : titles[0]);
      await new Promise((r) => setTimeout(r, 1000));
    }
    if (active !== session) return;
    session.recorder.start(1000);
    await picture.play();
    if (active === session)
      status.textContent = "正在录制 · 请保持这个页面在前台，跟随右侧提词。";
  } catch (error) {
    if (active === session)
      cancel(
        error.name === "NotAllowedError"
          ? "麦克风权限尚未开启。允许此网站使用麦克风后可以重试。"
          : "未能开始录音。请检查麦克风，或下载画面并单独提供真人音轨。",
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
  status.textContent = "正在缓冲，录音已暂停。";
  s.stall = setTimeout(() => {
    if (active === s) cancel("画面加载中断。网络恢复后可以再录。");
  }, 30000);
});
picture.addEventListener("playing", () => {
  if (active?.recorder?.state !== "paused") return;
  clearTimeout(active.stall);
  active.recorder.resume();
  status.textContent = "正在录制 · 画面已恢复。";
});
picture.addEventListener("timeupdate", () => updateCue());
picture.addEventListener("loadeddata", () => {
  controls();
  if (!active && !savedURL && mime)
    status.textContent =
      "可以先播放画面练习，准备好再点录音。从头开始，共 2 分 43 秒。";
});
picture.addEventListener("error", () => {
  cancel("加载画面失败。请刷新后重试。");
  status.textContent = "加载画面失败。可用下方链接下载无声画面。";
});
startButton.addEventListener("click", record);
cancelButton.addEventListener("click", () =>
  cancel("已取消本次录制。可以重新开始。"),
);
language.addEventListener("change", renderScript);
document.addEventListener("visibilitychange", () => {
  if (active && document.hidden)
    cancel("切换页面时录制已停止。请保持页面在前台再录一次。");
});
window.addEventListener("pagehide", () => cancel(""));
renderScript();
controls();
if (!mime)
  status.textContent =
    "当前浏览器无法同时录制画面和麦克风。请用桌面版 Chrome 打开，或下载画面并单独提供真人音轨。";
else if (!startButton.disabled)
  status.textContent = "可以先播放画面练习，准备好再点录音。";
