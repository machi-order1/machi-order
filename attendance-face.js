/* Face-assisted attendance on a registered store device. */
(() => {
  const MODEL = 'face-api-0.22.2-recognition-v1';
  let api, identify, credentials, onStart, saveFace, registrationDone, stream, generation = 0, attempt = null, pendingStart = null, firstStart = null, visit = 0, loading;
  const el = id => document.getElementById(id);
  const say = text => { el('face-message').textContent = text; };
  function stop() {
    generation++;
    if (stream) stream.getTracks().forEach(track => track.stop());
    stream = null;
    el('face-video').srcObject = null;
    el('face-video').hidden = true;
    el('face-start').disabled = false;
    el('face-enroll').disabled = false;
  }
  function deadline(promise, ms, message) {
    let timer;
    return Promise.race([promise, new Promise((_, reject) => {
      timer = setTimeout(() => reject(Error(message)), ms);
    })]).finally(() => clearTimeout(timer));
  }
  function models() {
    if (!loading) loading = (async () => {
      if (!window.faceapi) await new Promise((resolve, reject) => {
        const script = document.createElement('script');
        script.src = '/vendor/face-api/face-api.min.js';
        script.onload = resolve; script.onerror = reject;
        document.head.appendChild(script);
      });
      await Promise.all([
        faceapi.nets.tinyFaceDetector.loadFromUri('/vendor/face-api/models'),
        faceapi.nets.faceLandmark68TinyNet.loadFromUri('/vendor/face-api/models'),
        faceapi.nets.faceRecognitionNet.loadFromUri('/vendor/face-api/models'),
      ]);
    })().catch(error => { loading = null; throw error; });
    return loading;
  }
  async function camera(g) {
    if (!navigator.mediaDevices?.getUserMedia) throw Error('camera_unavailable');
    const requested = navigator.mediaDevices.getUserMedia({ audio: false, video: {
      facingMode: 'user', width: { ideal: 480 }, height: { ideal: 360 },
    }}).then(value => {
      if (g !== generation) { value.getTracks().forEach(t => t.stop()); throw Error('cancelled'); }
      stream = value;
      return value;
    });
    await deadline(requested, 10000, 'camera_unavailable');
    const video = el('face-video');
    video.srcObject = stream; video.hidden = false;
    await deadline(video.play(), 3000, 'camera_unavailable');
  }
  async function sample(g) {
    const until = Date.now() + 3000;
    while (g === generation && Date.now() < until) {
      const result = await deadline(faceapi.detectAllFaces(el('face-video'),
        new faceapi.TinyFaceDetectorOptions({ inputSize: 224, scoreThreshold: 0.6 }))
        .withFaceLandmarks(true).withFaceDescriptors(), Math.max(1, until - Date.now()), 'timeout');
      if (g !== generation) throw Error('cancelled');
      if (result.length > 1) throw Error('multiple_faces');
      if (result.length === 1) return Array.from(result[0].descriptor);
      await new Promise(resolve => setTimeout(resolve, 80));
    }
    throw Error('timeout');
  }
  function cameraHelp(error) {
    if (error?.name === 'NotAllowedError') return 'カメラの使用を許可してから、もう一度お試しください。';
    if (!navigator.mediaDevices?.getUserMedia) return 'この画面ではカメラを使用できません。端末を登録したSafariで開いてください。';
    if (error?.message === 'model_unavailable') return '顔認証の準備ができませんでした。通信を確認して再試行してください。';
    if (error?.message === 'multiple_faces') return '1人だけがカメラに映るようにしてください。';
    return 'カメラに顔全体が映る位置で、もう一度お試しください。';
  }
  async function fallback(reason = 'manual', error) {
    const id = attempt;
    stop();
    say((error ? cameraHelp(error) + ' ' : '') + '顔を確認できなくても、暗証番号を設定済みの方は名前とPINで打刻できます。');
    if (id) api('POST', { action: 'face_fallback', attempt_id: id, reason }).catch(() => {
      say('名前とPINで打刻してください。顔確認の履歴は通信状況により未保存です。');
    });
  }
  async function start() {
    stop();
    const g = generation, currentVisit = visit;
    onStart?.();
    el('face-start').disabled = true;
    say('準備しています。待たずに下の名前・PINでも打刻できます。');
    try {
      // Keep the first timestamp if this person chooses PIN while the response is in flight.
      if (!pendingStart || attempt) {
        pendingStart = api('POST', { action: 'face_begin' }).then(begun => {
          if (visit === currentVisit) attempt = begun.attempt_id;
          return begun;
        });
      }
      if (!firstStart) firstStart = pendingStart.catch(() => null);
      await Promise.all([camera(g), pendingStart, deadline(models(), 12000, 'model_unavailable')]);
      if (g !== generation) return;
      say('正面を向いてください。顔の確認は約3秒で切り替わります。');
      const descriptor = await sample(g);
      const result = await api('POST', { action: 'face_identify', attempt_id: attempt, model: MODEL, descriptor });
      if (g !== generation) return;
      stop();
      if (result.person) {
        say('名前を確認できました。画面の名前を確かめて打刻してください。');
        identify(result.person, attempt);
      } else say('名前を確認できませんでした。下から選んでPINで打刻してください。');
    } catch (error) {
      if (g !== generation) return;
      if (!attempt) pendingStart = null;
      await fallback(['timeout','multiple_faces','model_unavailable'].includes(error.message) ? error.message : 'camera_unavailable', error);
    }
  }
  async function enroll() {
    if (!el('face-consent').checked) {
      el('enroll-message').textContent = '登録内容を確認し、同意にチェックしてください。'; return;
    }
    const auth = credentials();
    if (!auth) return;
    stop(); const g = generation;
    el('face-panel').hidden = false;
    el('face-panel').classList.remove('hide');
    el('enroll-message').textContent = '';
    el('camera-title').textContent = '顔登録用カメラ';
    el('camera-guide').hidden = true;
    el('face-start').hidden = el('face-cancel').hidden = true;
    el('face-enroll').disabled = true;
    el('face-panel').scrollIntoView?.({ block: 'start' });
    say('カメラの使用を許可し、正面を向いてください。');
    try {
      await Promise.all([camera(g), deadline(models(), 12000, 'model_unavailable')]);
      const descriptors = [];
      for (let i = 0; i < 3; i++) {
        if (g !== generation) return;
        say(`正面を向いてください。顔登録 ${i + 1}/3`);
        descriptors.push(await sample(g));
        await new Promise(resolve => setTimeout(resolve, 300));
      }
      if (g !== generation) return;
      const result = await saveFace('face_enroll', { ...auth, consent: true, model: MODEL, descriptors });
      if (!result?.ok) throw Error('登録結果を確認できませんでした。');
      if (g !== generation) return;
      stop(); await registrationDone(true);
    } catch (error) {
      if (g !== generation) return;
      stop();
      const message = '登録できませんでした。' + (error.status ? error.message : cameraHelp(error));
      say(message); el('enroll-message').textContent = message;
    }
  }
  window.MachiFace = {
    init(options) {
      ({ api, identify, credentials, onStart, saveFace, registrationDone } = options);
      el('face-start').onclick = start;
      el('face-cancel').onclick = () => fallback();
      el('face-enroll').onclick = enroll;
      el('face-delete').onclick = async () => {
        const auth = credentials(); if (!auth) return;
        stop();
        if (!window.confirm('本人の顔登録を削除しますか？')) return;
        const g = generation;
        try {
          const result = await saveFace('face_delete', auth);
          if (g === generation && result.ok) await registrationDone(false);
        } catch (error) { if (g === generation) el('enroll-message').textContent = '削除できませんでした。' + error.message; }
      };
      document.addEventListener('visibilitychange', () => { if (document.hidden) stop(); });
      window.addEventListener('pagehide', stop);
    },
    reset() { visit++; stop(); attempt = null; pendingStart = null; firstStart = null; el('face-consent').checked = false; },
    choose() { stop(); },
    start,
    async firstAttempt() {
      return (await firstStart)?.attempt_id || attempt;
    },
    attemptId() { return attempt; },
  };
})();
