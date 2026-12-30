/* Face-assisted attendance on a registered store device. */
(() => {
  const MODEL = 'face-api-0.22.2-recognition-v1';
  let api, identify, credentials, onStart, saveFace, registrationDone, stream, generation = 0, attempt = null, pendingStart = null, firstStart = null, visit = 0, loading;
  const scanMs = 20000;
  const modelMs = 30000;
  let attemptStarted = 0;
  const el = id => document.getElementById(id);
  const say = text => { el('face-message').textContent = text; };
  function stop() {
    generation++;
    if (stream) stream.getTracks().forEach(track => track.stop());
    stream = null;
    el('face-video').srcObject = null;
    el('face-video').hidden = true;
    el('face-resume').hidden = true;
    el('face-resume').onclick = null;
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
        script.onload = resolve;
        script.onerror = () => { script.remove(); reject(Error('model_unavailable')); };
        document.head.appendChild(script);
      });
      // Avoid first-run WebGL shader compilation on touch Apple devices, including desktop-mode iPadOS.
      const appleMobile = /iPad|iPhone|iPod/.test(navigator.userAgent) ||
        (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
      if (appleMobile) await faceapi.tf.setBackend('cpu');
      await Promise.all([
        faceapi.nets.tinyFaceDetector.loadFromUri('/vendor/face-api/models'),
        faceapi.nets.faceLandmark68TinyNet.loadFromUri('/vendor/face-api/models'),
        faceapi.nets.faceRecognitionNet.loadFromUri('/vendor/face-api/models'),
      ]);
    })().catch(error => { loading = null; throw error; });
    return loading;
  }
  async function openCamera(g) {
    if (!navigator.mediaDevices?.getUserMedia) throw Error('capture_unsupported');
    const constraints = { audio: false, video: { facingMode: { ideal: 'user' } } };
    async function request() {
      try {
        return await navigator.mediaDevices.getUserMedia(constraints);
      } catch (error) {
        const temporary = ['AbortError','NotReadableError','TrackStartError'].includes(error.name);
        const unsupported = error.name === 'OverconstrainedError';
        if (!temporary && !unsupported) throw error;
        await new Promise(resolve => setTimeout(resolve, 400));
        if (g !== generation) throw Error('cancelled');
        return navigator.mediaDevices.getUserMedia(unsupported ? {audio:false, video:true} : constraints);
      }
    }
    const capture = request().then(value => {
      if (g !== generation) {
        value.getTracks().forEach(track => track.stop());
        throw Error('cancelled');
      }
      stream = value;
      return value;
    });
    return deadline(capture, 25000, 'capture_timeout');
  }
  function hasFrame(video) {
    return video.readyState >= 2 && video.videoWidth > 0 && video.videoHeight > 0 && !video.paused;
  }
  async function camera(g) {
    const capture = await openCamera(g);
    if (g !== generation) throw Error('cancelled');
    const video = el('face-video'), resume = el('face-resume');
    video.muted = video.defaultMuted = video.playsInline = true;
    video.hidden = false;
    video.srcObject = capture;
    say('カメラを開きました。映像が出るまでお待ちください。');
    let needsTap = false, playbackError;
    function play() {
      // A tap must call play() directly, on the video that already owns this stream.
      video.play()?.catch(error => {
        if (g !== generation) return;
        if (error.name === 'NotAllowedError' || error.name === 'AbortError') needsTap = true;
        else playbackError = error;
      });
    }
    resume.onclick = play;
    play();
    const startTime = Date.now();
    while (g === generation) {
      if (playbackError) throw Error('preview_failed');
      const track = capture.getVideoTracks?.()[0];
      if (track?.readyState === 'ended') throw Error('track_ended');
      if (hasFrame(video) && !track?.muted) {
        resume.hidden = true;
        resume.onclick = null;
        return;
      }
      const elapsed = Date.now() - startTime;
      if ((needsTap || elapsed >= 1500) && resume.hidden) {
        resume.hidden = false;
        say('映像が出ていないときは「カメラ映像を開始」を押してください。');
      }
      if (elapsed >= 30000) throw Error('preview_timeout');
      await new Promise(resolve => setTimeout(resolve, 100));
    }
    throw Error('cancelled');
  }
  async function prepare(g) {
    say('カメラを開いています。許可が表示されたら「許可」を押してください。');
    await camera(g);
    if (g !== generation) throw Error('cancelled');
    say('カメラが起動しました。顔認証を準備しています。初回は少し時間がかかります。');
    await deadline(models().catch(() => { throw Error('model_unavailable'); }), modelMs, 'model_unavailable');
  }
  async function sample(g) {
    const video = el('face-video');
    const frame = document.createElement('canvas');
    const until = Date.now() + scanMs;
    let sawFrame = false;
    while (g === generation && Date.now() < until) {
      if (hasFrame(video)) {
        // Freeze one unmirrored frame: detection, landmarks and descriptor must see the same face.
        const scale = Math.min(1, 480 / Math.max(video.videoWidth, video.videoHeight));
        frame.width = Math.max(1, Math.round(video.videoWidth * scale));
        frame.height = Math.max(1, Math.round(video.videoHeight * scale));
        frame.getContext('2d').drawImage(video, 0, 0, frame.width, frame.height);
        sawFrame = true;
        const result = await deadline(faceapi.detectAllFaces(frame,
          new faceapi.TinyFaceDetectorOptions({ inputSize: 224, scoreThreshold: 0.6 }))
          .withFaceLandmarks(true).withFaceDescriptors(), Math.max(1, until - Date.now()), 'timeout');
        if (g !== generation) throw Error('cancelled');
        if (result.length > 1) throw Error('multiple_faces');
        if (result.length === 1) return Array.from(result[0].descriptor);
      }
      await new Promise(resolve => setTimeout(resolve, 120));
    }
    throw Error(sawFrame ? 'timeout' : 'no_video_frame');
  }
  function cameraHelp(error) {
    if (['NotReadableError','TrackStartError','AbortError'].includes(error?.name) || error?.message === 'track_ended') return 'カメラから映像を取得できません。他のカメラアプリを閉じてから、もう一度お試しください。';
    if (error?.name === 'NotFoundError') return '使用できるカメラが見つかりません。iPadのカメラアプリで前面カメラを確認してください。';
    if (error?.message === 'capture_timeout') return 'カメラの起動待ちが時間切れになりました。カメラの使用許可を確認して、もう一度お試しください。';
    if (error?.message === 'preview_timeout' || error?.message === 'preview_failed') return 'カメラの映像を再生できませんでした。他のカメラ画面を閉じて、もう一度お試しください。';
    if (['NotAllowedError','SecurityError'].includes(error?.name)) return 'カメラの使用を許可してから、もう一度お試しください。';
    if (!navigator.mediaDevices?.getUserMedia) return 'この画面ではカメラを使用できません。端末を登録したSafariで開いてください。';
    if (error?.message === 'model_unavailable') return '顔認証の準備ができませんでした。通信を確認して画面を再読み込みしてください。';
    if (error?.message === 'no_video_frame') return 'カメラの映像が動いていません。「顔を読み取る」からカメラを再起動してください。';
    if (error?.message === 'timeout') return '時間内に顔を読み取れませんでした。顔全体を明るく映して、もう一度お試しください。';
    if (error?.message === 'server_unavailable') return '店舗の打刻サーバーと通信できませんでした。接続を確認して、もう一度お試しください。';
    if (error?.status) return error.message;
    if (error?.message === 'multiple_faces') return '1人だけがカメラに映るようにしてください。';
    return '顔の読み取り処理を続けられませんでした。画面を開き直して、もう一度お試しください。';
  }
  async function fallback(reason = 'manual', error) {
    const id = attempt;
    stop();
    say((error ? cameraHelp(error) + ' ' : '') + '顔を確認できなくても、暗証番号を設定済みの方は名前とPINで打刻できます。');
    const stopped = generation;
    if (id) api('POST', { action: 'face_fallback', attempt_id: id, reason }).catch(() => {
      if (generation === stopped) say('名前とPINで打刻してください。顔確認の履歴は通信状況により未保存です。');
    });
  }
  function begin(currentVisit) {
    attemptStarted = Date.now();
    const request = api('POST', { action: 'face_begin' }).then(begun => {
      if (visit === currentVisit && pendingStart === request) attempt = begun.attempt_id;
      return begun;
    }).catch(error => { throw error.status ? error : Error('server_unavailable'); });
    pendingStart = request;
    if (!firstStart) firstStart = request.catch(() => null);
    return request;
  }
  async function start() {
    stop();
    const g = generation, currentVisit = visit;
    onStart?.();
    el('face-start').disabled = true;
    try {
      // Preserve the first server timestamp even when the worker immediately chooses PIN.
      const reception = (!pendingStart || attempt) ? begin(currentVisit) : pendingStart;
      await Promise.all([prepare(g), reception]);
      if (g !== generation) return;
      say('顔を読み取り中です。正面を向いて、名前が出るまでお待ちください。');
      const descriptor = await sample(g);
      if (g !== generation) return;
      say('読み取りました。店舗の登録情報と照合しています。');
      // Server matches expire after 60s. Slow first-time setup must not submit an expired attempt.
      if (Date.now() - attemptStarted >= 45000) await begin(currentVisit);
      if (g !== generation) return;
      const result = await api('POST', { action: 'face_identify', attempt_id: attempt, model: MODEL, descriptor })
        .catch(error => { throw error.status ? error : Error('server_unavailable'); });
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
    try {
      await prepare(g);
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
