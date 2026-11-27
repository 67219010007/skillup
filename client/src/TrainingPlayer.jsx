import React, { useEffect, useRef, useState } from "react";
import { Play, Pause, Volume2, VolumeX, Maximize, Minimize, Lock } from "lucide-react";

// Training video player.
// - Plays YouTube links (IFrame API, native controls hidden) and direct video files (<video>).
// - Learners cannot skip ahead: the playhead may never pass the furthest point actually watched.
//   Seeking backwards inside the watched part is allowed. Playback speed is fixed at 1x.
// - Progress is reported every few seconds, on pause, on leaving the page and when the clip ends,
//   so returning later resumes from the same spot.

const SKIP_TOLERANCE = 2;   // seconds of slack before a jump counts as skipping
const SAVE_EVERY_MS = 5000;

export const formatTime = seconds => {
  const s = Math.max(0, Math.floor(seconds || 0));
  const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), sec = s % 60;
  return `${h ? `${h}:${String(m).padStart(2, "0")}` : m}:${String(sec).padStart(2, "0")}`;
};

export function youtubeId(url) {
  try {
    const u = new URL(url);
    const host = u.hostname.replace(/^(www|m)\./, "");
    if (host === "youtu.be") { const id = u.pathname.slice(1).split("/")[0]; return /^[\w-]{11}$/.test(id) ? id : null; }
    if (host === "youtube.com" || host === "youtube-nocookie.com") {
      const v = u.searchParams.get("v");
      if (v && /^[\w-]{11}$/.test(v)) return v;
      const m = u.pathname.match(/\/(embed|shorts|live|v)\/([\w-]{11})/);
      return m ? m[2] : null;
    }
  } catch {}
  return null;
}

let youtubeApiPromise = null;
function loadYouTubeApi() {
  if (window.YT?.Player) return Promise.resolve(window.YT);
  if (!youtubeApiPromise) {
    youtubeApiPromise = new Promise((resolve, reject) => {
      const previous = window.onYouTubeIframeAPIReady;
      window.onYouTubeIframeAPIReady = () => { previous?.(); resolve(window.YT); };
      const script = document.createElement("script");
      script.src = "https://www.youtube.com/iframe_api";
      script.async = true;
      script.onerror = () => { youtubeApiPromise = null; reject(new Error("YouTube API failed to load")); };
      document.head.appendChild(script);
    });
  }
  return youtubeApiPromise;
}

export default function TrainingPlayer({ src, startAt = 0, initialMax = 0, unlocked = false, onReport }) {
  const ytId = youtubeId(src);
  const resumeAt = Math.max(0, Math.min(startAt, initialMax));
  const wrapRef = useRef(null);
  const hostRef = useRef(null);
  const videoRef = useRef(null);
  const api = useRef(null);
  const maxRef = useRef(initialMax);
  const unlockedRef = useRef(unlocked);
  const playingRef = useRef(false);
  const lastSaveRef = useRef(0);
  const lastTickRef = useRef(0);
  const reportRef = useRef(onReport);
  reportRef.current = onReport;

  const [ready, setReady] = useState(false);
  const [playing, setPlaying] = useState(false);
  const [time, setTime] = useState(resumeAt);
  const [duration, setDuration] = useState(0);
  const [maxSeen, setMaxSeen] = useState(initialMax);
  const [muted, setMuted] = useState(false);
  const [fullscreen, setFullscreen] = useState(false);
  const [blocked, setBlocked] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => { unlockedRef.current = unlocked; }, [unlocked]);
  const markPlaying = value => { playingRef.current = value; setPlaying(value); };
  const flashBlocked = () => { setBlocked(true); clearTimeout(flashBlocked.t); flashBlocked.t = setTimeout(() => setBlocked(false), 2200); };

  function save(ended = false, keepalive = false) {
    const a = api.current;
    if (!a) return;
    const d = a.duration();
    if (!d) return;
    const position = ended ? d : Math.min(a.time(), maxRef.current + SKIP_TOLERANCE);
    lastSaveRef.current = Date.now();
    return reportRef.current?.({ position, duration: d, ended, keepalive })?.then(r => {
      // The server is the source of truth for how far the learner has really watched.
      if (r && !unlockedRef.current && r.max + 10 < maxRef.current) {
        maxRef.current = r.max; setMaxSeen(r.max);
        if (a.time() > r.max + SKIP_TOLERANCE) a.seek(r.max);
      }
    }).catch(() => {});
  }
  function handleEnded() {
    const a = api.current;
    if (!a) return;
    const d = a.duration();
    if (unlockedRef.current || maxRef.current >= d - 5) {
      maxRef.current = Math.max(maxRef.current, d); setMaxSeen(maxRef.current);
      save(true);
    } else {
      a.seek(maxRef.current); flashBlocked();
    }
  }

  // Save on leaving the page / switching tabs, and when this component unmounts.
  // Declared before the player effects so this cleanup runs while the player still exists.
  useEffect(() => {
    const onHide = () => { if (document.visibilityState === "hidden") save(false, true); };
    const onPageHide = () => save(false, true);
    document.addEventListener("visibilitychange", onHide);
    window.addEventListener("pagehide", onPageHide);
    return () => { document.removeEventListener("visibilitychange", onHide); window.removeEventListener("pagehide", onPageHide); save(false, true); };
  }, []);

  // YouTube player
  useEffect(() => {
    if (!ytId) return;
    let player, cancelled = false;
    const mount = document.createElement("div");
    hostRef.current.appendChild(mount);
    loadYouTubeApi().then(YT => {
      if (cancelled) return;
      player = new YT.Player(mount, {
        videoId: ytId, width: "100%", height: "100%",
        playerVars: { controls: 0, disablekb: 1, rel: 0, modestbranding: 1, playsinline: 1, fs: 0, iv_load_policy: 3, start: Math.floor(resumeAt) },
        events: {
          onReady: () => {
            api.current = {
              play: () => player.playVideo(), pause: () => player.pauseVideo(),
              time: () => player.getCurrentTime() || 0, duration: () => player.getDuration() || 0,
              seek: t => player.seekTo(t, true), setMuted: m => (m ? player.mute() : player.unMute()),
              fixRate: () => { if (player.getPlaybackRate && player.getPlaybackRate() !== 1) player.setPlaybackRate(1); }
            };
            setDuration(player.getDuration() || 0);
            setReady(true);
          },
          onStateChange: e => {
            if (e.data === YT.PlayerState.PLAYING) markPlaying(true);
            else if (e.data === YT.PlayerState.PAUSED) { markPlaying(false); save(); }
            else if (e.data === YT.PlayerState.ENDED) { markPlaying(false); handleEnded(); }
          },
          onError: () => setError("ไม่สามารถเล่นคลิปนี้ได้ (คลิปอาจเป็นแบบส่วนตัวหรือไม่อนุญาตให้ฝัง) กรุณาแจ้งผู้ดูแลระบบ")
        }
      });
    }).catch(() => setError("โหลดเครื่องเล่น YouTube ไม่สำเร็จ กรุณาตรวจสอบการเชื่อมต่ออินเทอร์เน็ต"));
    const host = hostRef.current;
    return () => { cancelled = true; try { player?.destroy(); } catch {} api.current = null; if (host) host.innerHTML = ""; };
  }, [ytId]);

  // Direct video file
  function onVideoLoaded() {
    const v = videoRef.current;
    api.current = {
      play: () => v.play().catch(() => {}), pause: () => v.pause(),
      time: () => v.currentTime || 0, duration: () => (Number.isFinite(v.duration) ? v.duration : 0),
      seek: t => { v.currentTime = t; }, setMuted: m => { v.muted = m; },
      fixRate: () => { if (v.playbackRate !== 1) v.playbackRate = 1; }
    };
    if (resumeAt > 0) v.currentTime = resumeAt;
    setDuration(api.current.duration());
    setReady(true);
  }
  function onVideoSeeking() {
    const v = videoRef.current;
    if (!unlockedRef.current && v.currentTime > maxRef.current + SKIP_TOLERANCE) { v.currentTime = maxRef.current; flashBlocked(); }
  }

  // Watchdog: tracks the furthest point watched and pulls the playhead back if it jumps ahead.
  // Allowed advance is based on wall-clock time, so throttled background tabs are not punished.
  useEffect(() => {
    if (!ready) return;
    lastTickRef.current = performance.now();
    const timer = setInterval(() => {
      const a = api.current;
      if (!a) return;
      a.fixRate();
      const now = performance.now();
      const elapsed = (now - lastTickRef.current) / 1000;
      lastTickRef.current = now;
      const t = a.time(), d = a.duration();
      if (!unlockedRef.current && t > maxRef.current + elapsed * 1.1 + SKIP_TOLERANCE) { a.seek(maxRef.current); flashBlocked(); return; }
      if (t > maxRef.current) { maxRef.current = t; setMaxSeen(t); }
      setTime(t);
      if (d) setDuration(d);
      if (playingRef.current && Date.now() - lastSaveRef.current > SAVE_EVERY_MS) save();
    }, 500);
    return () => clearInterval(timer);
  }, [ready]);

  useEffect(() => {
    const onChange = () => setFullscreen(document.fullscreenElement === wrapRef.current);
    document.addEventListener("fullscreenchange", onChange);
    return () => document.removeEventListener("fullscreenchange", onChange);
  }, []);

  const togglePlay = () => { const a = api.current; if (!a) return; playingRef.current ? a.pause() : a.play(); };
  const toggleMute = () => { const a = api.current; if (!a) return; a.setMuted(!muted); setMuted(!muted); };
  const toggleFullscreen = () => { if (document.fullscreenElement) document.exitFullscreen(); else wrapRef.current?.requestFullscreen?.(); };
  function seekFromBar(e) {
    const a = api.current;
    if (!a || !duration) return;
    const rect = e.currentTarget.getBoundingClientRect();
    const target = ((e.clientX - rect.left) / rect.width) * duration;
    if (!unlocked && target > maxRef.current) { a.seek(maxRef.current); flashBlocked(); return; }
    a.seek(Math.max(0, target)); setTime(target);
  }

  const watchedPct = duration ? Math.min(100, (Math.max(maxSeen, unlocked ? duration : 0) / duration) * 100) : 0;
  const playedPct = duration ? Math.min(100, (time / duration) * 100) : 0;
  return <div className={`tp${fullscreen ? " is-fullscreen" : ""}`} ref={wrapRef}>
    <div className="tp-stage">
      {ytId
        ? <div className="tp-host" ref={hostRef}/>
        : <video ref={videoRef} src={src} playsInline preload="metadata" controlsList="nodownload noplaybackrate" disablePictureInPicture
            onLoadedMetadata={onVideoLoaded} onPlay={() => markPlaying(true)} onPause={() => { markPlaying(false); save(); }}
            onEnded={() => { markPlaying(false); handleEnded(); }} onSeeking={onVideoSeeking}
            onError={() => setError("ไม่สามารถเปิดไฟล์วิดีโอนี้ได้ กรุณาแจ้งผู้ดูแลระบบ")} onContextMenu={e => e.preventDefault()}/>}
      {/* Click layer: keeps clicks away from the embedded player's own UI and toggles play/pause. */}
      <button type="button" className="tp-click" onClick={togglePlay} aria-label={playing ? "หยุดชั่วคราว" : "เล่น"} disabled={!ready}/>
      {ready && !playing && !error && <button type="button" className="tp-big-play" onClick={togglePlay} aria-label="เล่น"><Play size={34} fill="currentColor"/></button>}
      {!ready && !error && <div className="tp-loading">กำลังโหลดคลิป...</div>}
      {blocked && <div className="tp-toast"><Lock size={15}/> ไม่สามารถกรอข้ามส่วนที่ยังไม่ได้ดู</div>}
      {error && <div className="tp-error">{error}</div>}
    </div>
    <div className="tp-bar">
      <button type="button" onClick={togglePlay} disabled={!ready} aria-label={playing ? "หยุดชั่วคราว" : "เล่น"}>{playing ? <Pause size={18}/> : <Play size={18}/>}</button>
      <div className="tp-track" onClick={seekFromBar} title={unlocked ? "เลื่อนดูได้อิสระ" : "เลื่อนย้อนกลับได้เฉพาะส่วนที่ดูแล้ว"}>
        <span className="tp-watched" style={{ width: `${watchedPct}%` }}/>
        <span className="tp-played" style={{ width: `${playedPct}%` }}/>
        <span className="tp-knob" style={{ left: `${playedPct}%` }}/>
      </div>
      <span className="tp-time">{formatTime(time)} / {formatTime(duration)}</span>
      {!unlocked && <span className="tp-lock" title="ไม่สามารถกรอข้ามได้"><Lock size={14}/></span>}
      <button type="button" onClick={toggleMute} disabled={!ready} aria-label={muted ? "เปิดเสียง" : "ปิดเสียง"}>{muted ? <VolumeX size={18}/> : <Volume2 size={18}/>}</button>
      {document.fullscreenEnabled && <button type="button" onClick={toggleFullscreen} aria-label="เต็มจอ">{fullscreen ? <Minimize size={18}/> : <Maximize size={18}/>}</button>}
    </div>
  </div>;
}
