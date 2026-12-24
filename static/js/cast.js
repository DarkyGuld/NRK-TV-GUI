/* ==========================================================================
   NRK Nedlaster – Google Cast-bro
   Tynn, trygg wrapper rundt Cast Sender SDK / Cast Framework.
   Modulen har ingen eksterne avhengigheter og tåler at Cast ikke finnes,
   at SDK-et ikke lastes (offline) eller at API-ene mangler.
   ========================================================================== */

const CAST_SDK_URL = 'https://www.gstatic.com/cv/js/sender/v1/cast_sender.js?loadCastFramework=1';
const CAST_SDK_LOAD_TIMEOUT_MS = 8000;
const CAST_SDK_POLL_MS = 200;
const CAST_MEDIA_NAMESPACE = 'urn:x-cast:com.google.cast.media';
const CAST_PLAYLIST_TIMEOUT_MS = 3000;
const CAST_PLAYLIST_MAX_CHARS = 200000;
const FINISHED_ID_LIMIT = 24;

const REMOTE_EVENT_NAMES = [
  'IS_CONNECTED_CHANGED',
  'IS_ALIVE_CHANGED',
  'IS_MEDIA_LOADED_CHANGED',
  'IS_PAUSED_CHANGED',
  'PLAYER_STATE_CHANGED',
  'CURRENT_TIME_CHANGED',
  'DURATION_CHANGED',
  'VOLUME_LEVEL_CHANGED',
  'IS_MUTED_CHANGED',
  'VIDEO_INFO_CHANGED',
  'MEDIA_INFO_CHANGED',
];

let sdkPromise = null;
let sdkApiCallbackInstalled = false;
let activeSdkCheck = null;
let setupStarted = false;
let setupDone = false;
let sdkRetryBound = false;
let sdkRetryAttempts = 0;

let castContext = null;
let remotePlayer = null;
let remoteController = null;
let currentMedia = null;
let mediaUpdateFn = null;
let contextEventsBound = false;
let remoteEventsBound = false;

let onChangeCb = null;
let onEndedCb = null;

let loadInFlight = 0;
let stopping = false;
let stopResetTimer = null;
let lastFinishedMediaSessionId = null;
const suppressedFinishedIds = new Set();

let rateRequestId = 0;

// ------------------------------------------------------------------------
// Små, feilsikre oppslag
// ------------------------------------------------------------------------

function toFinite(value) {
  if (value === null || value === undefined || value === '') return null;
  const number = Number(value);
  return Number.isFinite(number) ? number : null;
}

function toText(value) {
  if (typeof value === 'string') return value;
  if (value === null || value === undefined) return '';
  try {
    return String(value);
  } catch {
    return '';
  }
}

function getCastFramework() {
  try {
    const castGlobal = globalThis.cast;
    return castGlobal && castGlobal.framework ? castGlobal.framework : null;
  } catch {
    return null;
  }
}

function getChromeCast() {
  try {
    const chromeGlobal = globalThis.chrome;
    return chromeGlobal && chromeGlobal.cast ? chromeGlobal.cast : null;
  } catch {
    return null;
  }
}

function frameworkReady() {
  try {
    const framework = getCastFramework();
    const chromeCast = getChromeCast();
    return !!(framework && framework.CastContext && chromeCast && chromeCast.media);
  } catch {
    return false;
  }
}

function getCastContext() {
  if (castContext) return castContext;
  try {
    const framework = getCastFramework();
    const instance = framework && framework.CastContext && typeof framework.CastContext.getInstance === 'function'
      ? framework.CastContext.getInstance()
      : null;
    if (instance) castContext = instance;
    return instance || null;
  } catch {
    return null;
  }
}

function getCurrentSession() {
  try {
    const context = getCastContext();
    if (!context || typeof context.getCurrentSession !== 'function') return null;
    return context.getCurrentSession() || null;
  } catch {
    return null;
  }
}

function getRawSessionMedia(session) {
  try {
    if (!session || typeof session.getSessionObj !== 'function') return null;
    const raw = session.getSessionObj();
    const list = raw && Array.isArray(raw.media) ? raw.media : null;
    return list && list.length ? list[list.length - 1] : null;
  } catch {
    return null;
  }
}

function getCurrentMedia(session) {
  const activeSession = session || getCurrentSession();
  if (!activeSession) return null;
  try {
    if (typeof activeSession.getMediaSession === 'function') {
      const media = activeSession.getMediaSession();
      if (media) return media;
    }
  } catch {
    // prøv reserveveien under
  }
  return getRawSessionMedia(activeSession);
}

function emitChange() {
  if (typeof onChangeCb !== 'function') return;
  try {
    onChangeCb(getCastSnapshot());
  } catch {
    // UI-feil skal aldri velte cast-modulen
  }
}

// ------------------------------------------------------------------------
// SDK-lasting (deles med Video.js-utvidelsen via eksakt script-src)
// ------------------------------------------------------------------------

function ensureCastApiCallback() {
  if (sdkApiCallbackInstalled) return;
  sdkApiCallbackInstalled = true;
  try {
    const previous = typeof globalThis.__onGCastApiAvailable === 'function'
      ? globalThis.__onGCastApiAvailable
      : null;
    const callback = (isAvailable, error) => {
      try {
        if (typeof previous === 'function' && previous !== callback) previous(isAvailable, error);
      } catch {
        // ignorer feil i andres callback
      }
      if (typeof activeSdkCheck === 'function') {
        try {
          activeSdkCheck();
        } catch {
          // ignorer
        }
      }
    };
    globalThis.__onGCastApiAvailable = callback;
  } catch {
    // ignorer
  }
}

function loadCastSdk() {
  if (frameworkReady()) return Promise.resolve(true);
  if (sdkPromise) return sdkPromise;

  sdkPromise = new Promise((resolve) => {
    if (frameworkReady()) {
      resolve(true);
      return;
    }

    let settled = false;
    let pollTimer = null;
    let timeoutTimer = null;

    const finish = (ok) => {
      if (settled) return;
      settled = true;
      if (pollTimer) {
        clearInterval(pollTimer);
        pollTimer = null;
      }
      if (timeoutTimer) {
        clearTimeout(timeoutTimer);
        timeoutTimer = null;
      }
      if (activeSdkCheck === check) activeSdkCheck = null;
      resolve(!!ok);
    };

    const check = () => {
      if (frameworkReady()) finish(true);
    };

    activeSdkCheck = check;
    ensureCastApiCallback();

    pollTimer = setInterval(check, CAST_SDK_POLL_MS);
    timeoutTimer = setTimeout(() => finish(frameworkReady()), CAST_SDK_LOAD_TIMEOUT_MS);

    try {
      if (typeof document === 'undefined') {
        finish(false);
        return;
      }

      let existing = null;
      const scripts = document.scripts ? Array.from(document.scripts) : [];
      for (const node of scripts) {
        if (node && typeof node.getAttribute === 'function' && node.getAttribute('src') === CAST_SDK_URL) {
          existing = node;
          break;
        }
      }

      if (!existing) {
        const script = document.createElement('script');
        script.src = CAST_SDK_URL;
        script.async = true;
        script.addEventListener('load', check);
        script.addEventListener('error', () => {
          // Fjern feilet script slik at både vi og Video.js-utvidelsen kan prøve igjen senere.
          try {
            script.remove();
          } catch {
            // ignorer
          }
          finish(false);
        });
        const parent = document.head || document.documentElement;
        if (!parent) {
          finish(false);
          return;
        }
        parent.appendChild(script);
      } else {
        existing.addEventListener('load', check);
        existing.addEventListener('error', () => finish(false));
      }
    } catch {
      finish(false);
    }
  });

  return sdkPromise;
}

function scheduleSdkRetry() {
  if (sdkRetryBound || setupDone) return;
  sdkRetryBound = true;

  const retry = () => {
    if (setupDone || setupStarted) return;
    if (frameworkReady()) {
      ensureSetup();
      return;
    }
    if (sdkRetryAttempts >= 2) return;
    if (typeof navigator !== 'undefined' && navigator.onLine === false) return;
    sdkRetryAttempts += 1;
    ensureSetup();
  };

  try {
    if (typeof window !== 'undefined') window.addEventListener('online', retry);
  } catch {
    // ignorer
  }
  try {
    if (typeof document !== 'undefined') {
      document.addEventListener('visibilitychange', () => {
        if (!document.hidden) retry();
      });
      // Video.js-utvidelsen kan laste SDK-et senere (f.eks. når spilleren åpnes).
      document.addEventListener('pointerdown', retry, { capture: true, passive: true });
    }
  } catch {
    // ignorer
  }
}

function ensureSetup() {
  if (setupDone || setupStarted) return;
  setupStarted = true;
  setupCast().catch(() => {
    // stille feil
  }).finally(() => {
    if (!setupDone) setupStarted = false;
  });
}

// ------------------------------------------------------------------------
// RemotePlayer / medielyttere
// ------------------------------------------------------------------------

function detachMediaListener() {
  if (currentMedia && mediaUpdateFn) {
    try {
      if (typeof currentMedia.removeUpdateListener === 'function') {
        currentMedia.removeUpdateListener(mediaUpdateFn);
      }
    } catch {
      // ignorer
    }
  }
  mediaUpdateFn = null;
}

function attachMediaListener(media) {
  if (!media || typeof media.addUpdateListener !== 'function') return;
  mediaUpdateFn = () => handleMediaUpdate();
  try {
    media.addUpdateListener(mediaUpdateFn);
  } catch {
    mediaUpdateFn = null;
  }
}

function syncCurrentMedia() {
  const session = getCurrentSession();
  const media = session ? getCurrentMedia(session) : null;
  if (media !== currentMedia) {
    detachMediaListener();
    currentMedia = media || null;
    attachMediaListener(currentMedia);
  }
}

function handleMediaUpdate() {
  try {
    syncCurrentMedia();
    checkForFinished();
  } catch {
    // ignorer
  }
  emitChange();
}

function handleRemotePlayerUpdate() {
  try {
    syncCurrentMedia();
    checkForFinished();
  } catch {
    // ignorer
  }
  emitChange();
}

function getFinishedInfo(session, media) {
  try {
    const chromeCast = getChromeCast();
    const mediaEnums = chromeCast && chromeCast.media ? chromeCast.media : {};
    const idleState = toText(mediaEnums.PlayerState && mediaEnums.PlayerState.IDLE) || 'IDLE';
    const finishedReason = toText(mediaEnums.IdleReason && mediaEnums.IdleReason.FINISHED) || 'FINISHED';

    let playerState = '';
    let idleReason = '';
    let key = null;

    if (media) {
      if (media.playerState != null) playerState = toText(media.playerState);
      if (media.idleReason != null) idleReason = toText(media.idleReason);
      if (media.mediaSessionId != null) key = media.mediaSessionId;
    }

    if (remotePlayer) {
      if (!playerState && remotePlayer.playerState != null) playerState = toText(remotePlayer.playerState);
    }

    if (!playerState || !idleReason || key == null) {
      const rawLast = getRawSessionMedia(session);
      if (rawLast) {
        if (!playerState && rawLast.playerState != null) playerState = toText(rawLast.playerState);
        if (!idleReason && rawLast.idleReason != null) idleReason = toText(rawLast.idleReason);
        if (key == null && rawLast.mediaSessionId != null) key = rawLast.mediaSessionId;
      }
    }

    if (key == null && media && media.contentId) key = `content:${toText(media.contentId)}`;

    const finished = playerState === idleState && idleReason === finishedReason;
    return { finished, key: key == null ? null : key };
  } catch {
    return { finished: false, key: null };
  }
}

function markCurrentIfAlreadyFinished() {
  try {
    const session = getCurrentSession();
    if (!session) return;
    const media = getCurrentMedia(session);
    const info = getFinishedInfo(session, media);
    if (info.finished && info.key != null) lastFinishedMediaSessionId = info.key;
  } catch {
    // ignorer
  }
}

function checkForFinished() {
  if (typeof onEndedCb !== 'function') return;
  if (loadInFlight > 0 || stopping) return;
  const session = getCurrentSession();
  if (!session) return;
  const media = getCurrentMedia(session);
  const info = getFinishedInfo(session, media);
  if (!info.finished || info.key == null) return;
  if (suppressedFinishedIds.has(info.key)) return;
  if (lastFinishedMediaSessionId != null && lastFinishedMediaSessionId === info.key) return;
  lastFinishedMediaSessionId = info.key;
  try {
    onEndedCb();
  } catch {
    // ignorer
  }
}

function suppressFinishedId(id) {
  if (id == null) return;
  suppressedFinishedIds.add(id);
  while (suppressedFinishedIds.size > FINISHED_ID_LIMIT) {
    const first = suppressedFinishedIds.values().next().value;
    suppressedFinishedIds.delete(first);
  }
}

function clearStopTimer() {
  if (stopResetTimer) {
    clearTimeout(stopResetTimer);
    stopResetTimer = null;
  }
}

function resetCastSession() {
  detachMediaListener();
  currentMedia = null;
  lastFinishedMediaSessionId = null;
  suppressedFinishedIds.clear();
  stopping = false;
  loadInFlight = 0;
  clearStopTimer();
}

// ------------------------------------------------------------------------
// CastContext-hendelser
// ------------------------------------------------------------------------

function onSessionStateChanged(event) {
  try {
    const framework = getCastFramework();
    const states = framework && framework.SessionState ? framework.SessionState : {};
    const state = event ? event.sessionState : null;

    if (state === states.SESSION_STARTED || state === states.SESSION_RESUMED) {
      stopping = false;
      clearStopTimer();
      loadInFlight = 0;
      lastFinishedMediaSessionId = null;
      suppressedFinishedIds.clear();
      syncCurrentMedia();
      markCurrentIfAlreadyFinished();
      emitChange();
    } else if (state === states.SESSION_ENDED) {
      resetCastSession();
      emitChange();
    } else {
      if (state === states.SESSION_START_FAILED || (states.SESSION_ENDING && state === states.SESSION_ENDING)) {
        emitChange();
      } else {
        syncCurrentMedia();
        emitChange();
      }
    }
  } catch {
    emitChange();
  }
}

function onCastStateChanged() {
  emitChange();
}

async function setupCast() {
  if (setupDone) return;
  const ok = await loadCastSdk();
  if (!ok) {
    sdkPromise = null;
    scheduleSdkRetry();
    return;
  }
  if (setupDone) return;

  try {
    const framework = getCastFramework();
    const chromeCast = getChromeCast();
    if (!framework || !chromeCast || !chromeCast.media) {
      sdkPromise = null;
      scheduleSdkRetry();
      return;
    }

    let context = null;
    try {
      context = framework.CastContext.getInstance();
    } catch {
      context = null;
    }
    if (!context) {
      sdkPromise = null;
      scheduleSdkRetry();
      return;
    }
    castContext = context;

    try {
      const AutoJoinPolicy = chromeCast.AutoJoinPolicy || {};
      context.setOptions({
        receiverApplicationId: chromeCast.media.DEFAULT_MEDIA_RECEIVER_APP_ID,
        autoJoinPolicy: AutoJoinPolicy.ORIGIN_SCOPED ?? 'origin_scoped',
        androidReceiverCompatible: false,
        language: 'en-US',
        resumeSavedSession: true,
      });
    } catch {
      // setOptions kan kaste hvis utvidelsen alt har konfigurert CastContext
    }

    let player = null;
    let controller = null;
    try {
      player = typeof framework.RemotePlayer === 'function' ? new framework.RemotePlayer() : null;
      controller = player && typeof framework.RemotePlayerController === 'function'
        ? new framework.RemotePlayerController(player)
        : null;
    } catch {
      player = null;
      controller = null;
    }
    remotePlayer = player;
    remoteController = controller;

    if (!contextEventsBound) {
      try {
        const contextEventTypes = framework.CastContextEventType || {};
        if (contextEventTypes.SESSION_STATE_CHANGED != null && typeof context.addEventListener === 'function') {
          context.addEventListener(contextEventTypes.SESSION_STATE_CHANGED, onSessionStateChanged);
        }
        if (contextEventTypes.CAST_STATE_CHANGED != null && typeof context.addEventListener === 'function') {
          context.addEventListener(contextEventTypes.CAST_STATE_CHANGED, onCastStateChanged);
        }
        contextEventsBound = true;
      } catch {
        // ignorer
      }
    }

    if (!remoteEventsBound && remoteController && typeof remoteController.addEventListener === 'function') {
      const eventTypes = framework.RemotePlayerEventType || {};
      for (const name of REMOTE_EVENT_NAMES) {
        const eventType = eventTypes[name];
        if (eventType == null) continue;
        try {
          remoteController.addEventListener(eventType, handleRemotePlayerUpdate);
        } catch {
          // ignorer enkelthendelse
        }
      }
      remoteEventsBound = true;
    }

    setupDone = true;
    syncCurrentMedia();
    if (getCurrentSession()) markCurrentIfAlreadyFinished();
    emitChange();
  } catch {
    sdkPromise = null;
    scheduleSdkRetry();
  }
}

// ------------------------------------------------------------------------
// Offentlig API: init og snapshot
// ------------------------------------------------------------------------

export function initCast({ onChange, onEnded } = {}) {
  if (typeof onChange === 'function') onChangeCb = onChange;
  if (typeof onEnded === 'function') onEndedCb = onEnded;
  ensureSetup();
  if (setupDone) emitChange();
}

export function getCastSnapshot() {
  const fallback = {
    active: false,
    sessionId: null,
    deviceName: 'TV',
    title: '',
    subtitle: '',
    poster: '',
    playerState: null,
    isPaused: false,
    isMediaLoaded: false,
    canPause: false,
    canSeek: false,
    canControlVolume: false,
    currentTime: 0,
    duration: null,
    live: false,
    volumeLevel: 1,
    isMuted: false,
    playbackRate: 1,
    textTracks: [],
    activeTrackIds: [],
    mediaSessionId: null,
  };

  try {
    const session = getCurrentSession();
    if (!session) return fallback;

    const chromeCast = getChromeCast();
    const media = getCurrentMedia(session) || currentMedia;
    const remote = remotePlayer;

    let sessionId = null;
    try {
      sessionId = typeof session.getSessionId === 'function' ? session.getSessionId() : null;
    } catch {
      sessionId = null;
    }
    if (sessionId == null) {
      try {
        sessionId = session.sessionId != null ? session.sessionId : null;
      } catch {
        sessionId = null;
      }
    }

    let device = null;
    try {
      device = typeof session.getCastDevice === 'function' ? session.getCastDevice() : null;
    } catch {
      device = null;
    }
    const deviceName = toText(device && device.friendlyName).trim()
      || toText(device && device.displayName).trim()
      || toText(device && device.modelName).trim()
      || 'TV';

    let mediaInfo = null;
    try {
      mediaInfo = (media && media.mediaInfo) || (remote && remote.mediaInfo) || null;
    } catch {
      mediaInfo = null;
    }

    let metadata = null;
    try {
      metadata = (media && media.metadata) || (mediaInfo && mediaInfo.metadata) || null;
    } catch {
      metadata = null;
    }

    const title = toText(remote && remote.title).trim()
      || toText(metadata && metadata.title).trim()
      || toText(media && media.title).trim();

    let poster = toText(remote && remote.poster).trim() || toText(remote && remote.imageUrl).trim();
    if (!poster) {
      try {
        const images = metadata && metadata.images;
        if (Array.isArray(images)) {
          for (const image of images) {
            const url = toText(image && (image.url || image)).trim();
            if (url) {
              poster = url;
              break;
            }
          }
        }
      } catch {
        poster = '';
      }
    }

    const subtitle = toText(metadata && metadata.subtitle).trim()
      || toText(metadata && metadata.studio).trim()
      || toText(remote && remote.subtitle).trim();

    const playerStateRaw = toText(remote && remote.playerState) || toText(media && media.playerState);
    const playerState = playerStateRaw ? playerStateRaw : null;

    let isPaused = false;
    if (remote && typeof remote.isPaused === 'boolean') {
      isPaused = remote.isPaused;
    } else if (media && chromeCast && chromeCast.media && chromeCast.media.PlayerState) {
      isPaused = media.playerState === chromeCast.media.PlayerState.PAUSED;
    }

    let isMediaLoaded = false;
    if (remote && typeof remote.isMediaLoaded === 'boolean') isMediaLoaded = remote.isMediaLoaded;
    else if (media) isMediaLoaded = true;

    const canPause = !!(remote && remote.canPause === true);
    const canSeek = !!(remote && remote.canSeek === true);
    const canControlVolume = !!(remote && remote.canControlVolume === true);

    let currentTime = toFinite(remote && remote.currentTime);
    if (currentTime === null) currentTime = toFinite(media && media.currentTime);
    if (currentTime === null || currentTime < 0) currentTime = 0;

    let duration = toFinite(remote && remote.duration);
    if (duration === null) duration = toFinite(media && media.duration);
    if (duration === null || duration < 0) duration = null;

    let streamType = null;
    try {
      streamType = (mediaInfo && mediaInfo.streamType) || (media && media.streamType) || null;
    } catch {
      streamType = null;
    }
    const liveValue = toText(chromeCast && chromeCast.media && chromeCast.media.StreamType
      ? chromeCast.media.StreamType.LIVE
      : 'LIVE') || 'LIVE';
    const live = streamType != null && (streamType === liveValue || toText(streamType).toUpperCase() === 'LIVE');

    let volumeLevel = toFinite(remote && remote.volumeLevel);
    if (volumeLevel === null) volumeLevel = toFinite(media && media.volumeLevel);
    if (volumeLevel === null) volumeLevel = 1;
    volumeLevel = Math.min(1, Math.max(0, volumeLevel));

    const isMuted = !!(remote && remote.isMuted === true);

    let playbackRate = toFinite(media && media.playbackRate);
    if (playbackRate === null) playbackRate = toFinite(remote && remote.playbackRate);
    if (playbackRate === null || playbackRate <= 0) playbackRate = 1;

    const activeTrackIds = [];
    try {
      const ids = media && Array.isArray(media.activeTrackIds) ? media.activeTrackIds : [];
      for (const id of ids) {
        if (id != null) activeTrackIds.push(id);
      }
    } catch {
      // ignorer
    }

    const textTracks = [];
    try {
      const tracks = media && Array.isArray(media.tracks) ? media.tracks : [];
      const textType = chromeCast && chromeCast.media && chromeCast.media.TrackType
        ? chromeCast.media.TrackType.TEXT
        : 'TEXT';
      for (const track of tracks) {
        if (!track) continue;
        const type = track.type != null ? track.type : '';
        if (type !== textType && toText(type).toUpperCase() !== 'TEXT') continue;
        if (track.trackId == null) continue;
        const id = track.trackId;
        textTracks.push({
          id,
          label: toText(track.name || track.label).trim() || toText(track.language).trim() || 'Tekst',
          language: toText(track.language).trim(),
          active: activeTrackIds.some((activeId) => activeId === id),
        });
      }
    } catch {
      // ignorer
    }

    let mediaSessionId = null;
    try {
      if (media && media.mediaSessionId != null) mediaSessionId = media.mediaSessionId;
      else {
        const rawLast = getRawSessionMedia(session);
        if (rawLast && rawLast.mediaSessionId != null) mediaSessionId = rawLast.mediaSessionId;
      }
    } catch {
      mediaSessionId = null;
    }

    return {
      active: true,
      sessionId: sessionId == null ? null : sessionId,
      deviceName,
      title,
      subtitle,
      poster,
      playerState,
      isPaused,
      isMediaLoaded,
      canPause,
      canSeek,
      canControlVolume,
      currentTime,
      duration,
      live,
      volumeLevel,
      isMuted,
      playbackRate,
      textTracks,
      activeTrackIds,
      mediaSessionId,
    };
  } catch {
    return fallback;
  }
}

// ------------------------------------------------------------------------
// Fjernkontroll
// ------------------------------------------------------------------------

export function playPauseCast() {
  try {
    if (!remotePlayer || !remoteController) return false;
    if (typeof remotePlayer.isMediaLoaded === 'boolean' && !remotePlayer.isMediaLoaded) return false;
    if (typeof remoteController.playOrPause === 'function') remoteController.playOrPause();
    return true;
  } catch {
    return false;
  }
}

export function seekCast(seconds) {
  try {
    const value = toFinite(seconds);
    if (value === null || !remotePlayer || !remoteController) return false;
    let target = Math.max(0, value);
    const duration = toFinite(remotePlayer.duration);
    if (duration !== null && duration > 0) target = Math.min(duration, target);
    remotePlayer.currentTime = target;
    if (typeof remoteController.seek === 'function') remoteController.seek();
    return true;
  } catch {
    return false;
  }
}

export function skipCast(deltaSeconds) {
  try {
    const delta = toFinite(deltaSeconds);
    if (delta === null || !remotePlayer) return false;
    const current = toFinite(remotePlayer.currentTime);
    const target = (current === null ? 0 : current) + delta;
    return seekCast(target);
  } catch {
    return false;
  }
}

export function setCastVolume(level) {
  try {
    const value = toFinite(level);
    if (value === null || !remotePlayer || !remoteController) return false;
    const clamped = Math.min(1, Math.max(0, value));
    remotePlayer.volumeLevel = clamped;
    if (typeof remoteController.setVolumeLevel === 'function') remoteController.setVolumeLevel();
    return true;
  } catch {
    return false;
  }
}

export function toggleCastMute() {
  try {
    if (!remotePlayer || !remoteController) return false;
    if (typeof remoteController.muteOrUnmute === 'function') {
      remoteController.muteOrUnmute();
      return true;
    }
    remotePlayer.isMuted = !remotePlayer.isMuted;
    if (typeof remoteController.setMuted === 'function') remoteController.setMuted(remotePlayer.isMuted);
    return true;
  } catch {
    return false;
  }
}

export function setCastRate(rate) {
  try {
    const value = toFinite(rate);
    if (value === null || value <= 0) return false;
    const session = getCurrentSession();
    if (!session || typeof session.sendMessage !== 'function') return false;
    const media = getCurrentMedia(session);
    const mediaSessionId = media && media.mediaSessionId != null ? media.mediaSessionId : null;
    if (mediaSessionId == null) return false;
    rateRequestId += 1;
    const sendResult = session.sendMessage(CAST_MEDIA_NAMESPACE, {
      type: 'SET_PLAYBACK_RATE',
      playbackRate: value,
      mediaSessionId,
      requestId: rateRequestId,
    });
    if (sendResult && typeof sendResult.catch === 'function') sendResult.catch(() => {});
    return true;
  } catch {
    return false;
  }
}

export function setCastTextTrack(trackId) {
  return new Promise((resolve, reject) => {
    try {
      const session = getCurrentSession();
      const media = session ? getCurrentMedia(session) : null;
      const chromeCast = getChromeCast();
      const mediaEnums = chromeCast && chromeCast.media ? chromeCast.media : null;
      if (!session || !media || !mediaEnums) {
        reject(new Error('Ingen aktiv cast-avspilling.'));
        return;
      }
      if (typeof media.editTracksInfo !== 'function' || typeof mediaEnums.EditTracksInfoRequest !== 'function') {
        reject(new Error('Kan ikke bytte tekstspor.'));
        return;
      }

      const textType = mediaEnums.TrackType && mediaEnums.TrackType.TEXT != null
        ? mediaEnums.TrackType.TEXT
        : 'TEXT';
      const textIds = new Set();
      const tracks = Array.isArray(media.tracks) ? media.tracks : [];
      for (const track of tracks) {
        if (!track) continue;
        const type = track.type != null ? track.type : '';
        if (type !== textType && toText(type).toUpperCase() !== 'TEXT') continue;
        if (track.trackId != null) textIds.add(track.trackId);
      }

      const currentIds = Array.isArray(media.activeTrackIds) ? media.activeTrackIds : [];
      const ids = currentIds.filter((id) => !textIds.has(id));

      if (trackId !== null && trackId !== undefined) {
        let target = trackId;
        if (typeof trackId === 'string' && trackId.trim() !== '' && Number.isFinite(Number(trackId))) {
          target = Number(trackId);
        }
        ids.push(target);
      }

      const request = new mediaEnums.EditTracksInfoRequest(ids);
      media.editTracksInfo(
        request,
        () => {
          try {
            syncCurrentMedia();
          } catch {
            // ignorer
          }
          emitChange();
          resolve(true);
        },
        (error) => {
          const message = typeof error === 'string'
            ? error
            : (error && (error.description || error.message)) || '';
          reject(new Error(message || 'Kunne ikke bytte tekstspor.'));
        },
      );
    } catch (error) {
      reject(error instanceof Error ? error : new Error('Kunne ikke bytte tekstspor.'));
    }
  });
}

function waitForCastSetup(timeoutMs = 5000) {
  if (setupDone) return Promise.resolve(true);
  if (!setupStarted) ensureSetup();
  return new Promise((resolve) => {
    const startedAt = Date.now();
    const timer = setInterval(() => {
      if (setupDone) {
        clearInterval(timer);
        resolve(true);
      } else if (Date.now() - startedAt >= timeoutMs) {
        clearInterval(timer);
        resolve(false);
      }
    }, 50);
  });
}

export async function requestCastSession() {
  try {
    const ok = await loadCastSdk();
    if (!ok) throw new Error('Cast er ikke tilgjengelig akkurat nå.');
    ensureSetup();
    const ready = await waitForCastSetup();
    if (!ready) throw new Error('Cast er ikke tilgjengelig akkurat nå.');
    const context = getCastContext();
    if (!context || typeof context.requestSession !== 'function') {
      throw new Error('Cast er ikke tilgjengelig i denne nettleseren.');
    }
    if (getCurrentSession()) return true;
    await context.requestSession();
    return true;
  } catch (error) {
    const code = error && (error.code != null ? error.code : error.message);
    if (error === 'cancel' || String(code || '').toLowerCase() === 'cancel') {
      const cancelled = new Error('cancel');
      cancelled.name = 'CastCancelledError';
      throw cancelled;
    }
    if (error instanceof Error && error.message) throw error;
    const message = typeof error === 'string' && error
      ? error
      : (error && (error.description || error.message)) || 'Kunne ikke starte Cast.';
    throw new Error(message);
  }
}

export function stopCast() {
  const context = getCastContext();
  const session = getCurrentSession();
  if (!context && !session) return false;

  stopping = true;
  clearStopTimer();
  stopResetTimer = setTimeout(() => {
    stopping = false;
    stopResetTimer = null;
  }, 5000);

  let ended = false;
  try {
    if (context && typeof context.endCurrentSession === 'function') {
      context.endCurrentSession(true);
      ended = true;
    }
  } catch {
    ended = false;
  }
  if (!ended && session) {
    try {
      if (typeof session.endSession === 'function') {
        session.endSession(true);
        ended = true;
      }
    } catch {
      ended = false;
    }
  }
  if (!ended) {
    stopping = false;
    clearStopTimer();
  }
  return ended;
}

// ------------------------------------------------------------------------
// Innlasting av neste medie (cast-kø)
// ------------------------------------------------------------------------

async function fetchPlaylistText(url) {
  let timer = null;
  let controller = null;
  try {
    if (typeof fetch !== 'function') return '';
    if (typeof AbortController === 'function') {
      controller = new AbortController();
      timer = setTimeout(() => {
        try {
          controller.abort();
        } catch {
          // ignorer
        }
      }, CAST_PLAYLIST_TIMEOUT_MS);
    }
    const response = await fetch(url, controller ? { signal: controller.signal } : undefined);
    if (!response || !response.ok) return '';
    const text = await response.text();
    if (typeof text !== 'string') return '';
    return text.length > CAST_PLAYLIST_MAX_CHARS ? text.slice(0, CAST_PLAYLIST_MAX_CHARS) : text;
  } catch {
    return '';
  } finally {
    if (timer) clearTimeout(timer);
  }
}

function findVariantPlaylistUrl(playlistText, baseUrl) {
  try {
    const lines = String(playlistText || '').split(/\r?\n/);
    for (let index = 0; index < lines.length; index += 1) {
      if (!lines[index].trim().startsWith('#EXT-X-STREAM-INF')) continue;
      for (let next = index + 1; next < lines.length; next += 1) {
        const line = lines[next].trim();
        if (!line) continue;
        if (line.startsWith('#')) continue;
        try {
          return new URL(line, baseUrl).href;
        } catch {
          return '';
        }
      }
    }
    return '';
  } catch {
    return '';
  }
}

async function applyHlsHints(mediaInfo, streamUrl, chromeCast) {
  try {
    if (!mediaInfo || !streamUrl || typeof fetch !== 'function') return;
    let text = await fetchPlaylistText(streamUrl);
    if (!text) return;

    if (text.includes('#EXT-X-STREAM-INF')) {
      const variantUrl = findVariantPlaylistUrl(text, streamUrl);
      if (variantUrl) {
        const variantText = await fetchPlaylistText(variantUrl);
        if (variantText) text = variantText;
      }
    }

    const isFmp4 = /\.m4s(?:[?#\s"']|$)/i.test(text)
      || /\.mp4(?:[?#\s"']|$)/i.test(text)
      || /\.m4a(?:[?#\s"']|$)/i.test(text)
      || /#ext-x-map/i.test(text);
    const isTs = /\.ts(?:[?#\s"']|$)/i.test(text);

    const mediaEnums = chromeCast && chromeCast.media ? chromeCast.media : null;
    if (!mediaEnums) return;
    const segmentFormats = mediaEnums.HlsSegmentFormat;
    const videoFormats = mediaEnums.HlsVideoSegmentFormat;

    if (isFmp4) {
      if (segmentFormats && segmentFormats.FMP4 != null) mediaInfo.hlsSegmentFormat = segmentFormats.FMP4;
      if (videoFormats && videoFormats.FMP4 != null) mediaInfo.hlsVideoSegmentFormat = videoFormats.FMP4;
    } else if (isTs) {
      if (segmentFormats && segmentFormats.TS != null) mediaInfo.hlsSegmentFormat = segmentFormats.TS;
      if (videoFormats && videoFormats.MPEG2_TS != null) mediaInfo.hlsVideoSegmentFormat = videoFormats.MPEG2_TS;
    }
  } catch {
    // HLS-hint er bare best-effort
  }
}

export async function loadCastItem(item) {
  const opts = item && typeof item === 'object' ? item : {};
  const streamUrl = toText(opts.streamUrl).trim();
  if (!streamUrl || !/^https?:\/\//i.test(streamUrl)) {
    throw new Error('Mangler avspillingslenke for casting.');
  }

  const chromeCast = getChromeCast();
  const session = getCurrentSession();
  if (!chromeCast || !chromeCast.media || !session || typeof session.loadMedia !== 'function') {
    throw new Error('Ingen aktiv cast-økt.');
  }

  const oldMedia = getCurrentMedia(session);
  const oldId = oldMedia && oldMedia.mediaSessionId != null ? oldMedia.mediaSessionId : null;
  suppressFinishedId(oldId);
  loadInFlight += 1;

  try {
    if (!chromeCast.media.MediaInfo) throw new Error('Cast-API mangler støtte for medieinnlasting.');

    const mediaInfo = new chromeCast.media.MediaInfo(streamUrl, 'application/x-mpegURL');

    try {
      const metadata = new chromeCast.media.GenericMediaMetadata();
      const title = toText(opts.title).trim();
      if (title) metadata.title = title;
      const poster = toText(opts.poster).trim();
      if (poster) {
        try {
          metadata.images = [new chromeCast.Image(poster)];
        } catch {
          metadata.images = [{ url: poster }];
        }
      }
      mediaInfo.metadata = metadata;
    } catch {
      // metadata er valgfritt
    }

    try {
      const streamTypes = chromeCast.media.StreamType || {};
      if (opts.live) mediaInfo.streamType = streamTypes.LIVE != null ? streamTypes.LIVE : 'LIVE';
      else mediaInfo.streamType = streamTypes.BUFFERED != null ? streamTypes.BUFFERED : 'BUFFERED';
    } catch {
      // streamType er valgfritt
    }

    await applyHlsHints(mediaInfo, streamUrl, chromeCast);

    if (!getCurrentSession()) throw new Error('Cast-økten ble avsluttet.');

    const request = new chromeCast.media.LoadRequest(mediaInfo);
    request.autoplay = true;

    await session.loadMedia(request);

    if (!getCurrentSession()) throw new Error('Cast-økten ble avsluttet.');

    syncCurrentMedia();
    const newMedia = getCurrentMedia(session);
    const newId = newMedia && newMedia.mediaSessionId != null ? newMedia.mediaSessionId : null;
    if (newId != null) {
      suppressedFinishedIds.delete(newId);
      if (lastFinishedMediaSessionId === newId) lastFinishedMediaSessionId = null;
    }
    // Gammelt avsluttet medie skal ikke utløse onEnded på nytt; nytt medie får sin egen sesjons-ID.
    lastFinishedMediaSessionId = null;

    return true;
  } catch (error) {
    if (error instanceof Error) throw error;
    const message = typeof error === 'string' && error.trim() ? error.trim() : 'Kunne ikke laste innholdet på TV-en.';
    throw new Error(message);
  } finally {
    loadInFlight = Math.max(0, loadInFlight - 1);
    emitChange();
  }
}
