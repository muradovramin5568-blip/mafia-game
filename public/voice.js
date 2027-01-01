'use strict';
// Səsli danışıq: WebRTC (cihazdan cihaza). Kimin kimi eşidəcəyini server müəyyən edir.
const Voice = (() => {
  let stream = null;
  let muted = false;
  let joining = false;
  const peers = new Map(); // playerId → { pc, cid, sender, audio, link, queue }
  const meters = new Map(); // playerId → { analyser, source, data }
  let ears = null;

  // Səsin gücünü ölçür: kim danışırsa, personajı canlanır
  function listen(id, media) {
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return;
    ears ??= new AC();
    ears.resume().catch(() => {});
    meters.get(id)?.source.disconnect();
    const source = ears.createMediaStreamSource(media);
    const analyser = ears.createAnalyser();
    analyser.fftSize = 512;
    source.connect(analyser);
    meters.set(id, { analyser, source, data: new Uint8Array(analyser.fftSize) });
  }
  function unlisten(id) {
    meters.get(id)?.source.disconnect();
    meters.delete(id);
  }
  setInterval(() => {
    if (!stream || !state) return;
    for (const [id, m] of meters) {
      const mine = id === state.me.id;
      // Özünüz: mikrofon bağlıdırsa və ya başqaları var, amma sizi eşitmirsə, göstərilmir
      const unheard = state.voice?.members.length > 1 && !state.voice.links.some((l) => l.send);
      if (mine ? muted || unheard : peers.get(id)?.audio.muted) continue;
      m.analyser.getByteTimeDomainData(m.data);
      let sum = 0;
      for (const v of m.data) sum += ((v - 128) / 128) ** 2;
      if (Math.sqrt(sum / m.data.length) > 0.04) talking(id, 350);
    }
  }, 100);

  const track = () => stream?.getAudioTracks()[0] ?? null;
  const signal = (to, data) => socket.emit('voice.signal', { to, data });

  function close(id) {
    const peer = peers.get(id);
    if (!peer) return;
    peers.delete(id);
    unlisten(id);
    peer.pc.close();
    peer.audio.remove();
  }

  function apply(peer) {
    if (peer.sender) peer.sender.replaceTrack(peer.link.send && !muted ? track() : null).catch(() => {});
    peer.audio.muted = !peer.link.hear;
  }

  function create(id, cid) {
    close(id);
    const pc = new RTCPeerConnection({ iceServers: config.iceServers ?? [{ urls: 'stun:stun.l.google.com:19302' }] });
    const audio = document.createElement('audio');
    audio.autoplay = true;
    audio.dataset.peer = id;
    document.body.append(audio);
    const peer = { pc, cid, sender: null, audio, link: state?.voice?.links.find((l) => l.id === id) ?? { send: false, hear: false }, queue: [] };
    peers.set(id, peer);
    pc.onicecandidate = (e) => { if (e.candidate) signal(id, { cid, candidate: e.candidate.toJSON() }); };
    pc.ontrack = (e) => {
      audio.srcObject = new MediaStream([e.track]);
      audio.play().catch(() => {});
      listen(id, audio.srcObject);
    };
    pc.onconnectionstatechange = () => {
      if (pc.connectionState === 'failed' && peers.get(id) === peer) { close(id); setTimeout(sync, 2000); }
    };
    return peer;
  }

  // Təklifi yalnız bir tərəf göndərir ki, toqquşma olmasın
  async function offer(id) {
    const peer = create(id, Math.random().toString(36).slice(2));
    const transceiver = peer.pc.addTransceiver('audio', { direction: 'sendrecv' });
    peer.sender = transceiver.sender;
    apply(peer);
    await peer.pc.setLocalDescription();
    signal(id, { cid: peer.cid, sdp: peer.pc.localDescription.toJSON() });
  }

  socket.on('voice.signal', async ({ from, data }) => {
    if (!stream) return;
    try {
      let peer = peers.get(from);
      if (data.sdp?.type === 'offer') {
        peer = create(from, data.cid);
        await peer.pc.setRemoteDescription(data.sdp);
        const transceiver = peer.pc.getTransceivers()[0];
        transceiver.direction = 'sendrecv';
        peer.sender = transceiver.sender;
        apply(peer);
        await peer.pc.setLocalDescription();
        signal(from, { cid: data.cid, sdp: peer.pc.localDescription.toJSON() });
      } else if (!peer || peer.cid !== data.cid) {
        return;
      } else if (data.sdp) {
        await peer.pc.setRemoteDescription(data.sdp);
      } else if (data.candidate) {
        if (peer.pc.remoteDescription) await peer.pc.addIceCandidate(data.candidate);
        else peer.queue.push(data.candidate);
        return;
      }
      for (const c of peer.queue.splice(0)) await peer.pc.addIceCandidate(c);
    } catch (e) {
      console.warn('voice', e.message);
    }
  });

  // Serverin icazə siyahısına uyğun bağlantıları qurur / bağlayır
  function sync() {
    const view = state?.voice;
    if (!stream) return;
    if (!view || !state) { stop(false); return; }
    if (!view.on) {
      // Yenidən qoşulandan sonra serverə bir daha bildirilir
      if (!joining) { joining = true; socket.emit('voice.join', {}, () => { joining = false; }); }
      return;
    }
    const wanted = new Map(view.links.map((l) => [l.id, l]));
    for (const id of [...peers.keys()]) if (!wanted.has(id)) close(id);
    for (const [id, link] of wanted) {
      const peer = peers.get(id);
      if (peer) { peer.link = link; apply(peer); } else if (state.me.id < id) offer(id).catch((e) => console.warn('voice', e.message));
    }
  }

  async function join() {
    if (stream) return;
    try {
      stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true } });
    } catch {
      toast(t('voice.noMic'));
      return;
    }
    muted = false;
    Sound.duck(true);
    listen(state.me.id, stream);
    send('voice.join', {}, (res) => { if (!res.ok) stop(false); });
  }

  function stop(tell = true) {
    for (const id of [...peers.keys()]) close(id);
    for (const id of [...meters.keys()]) unlisten(id);
    stream?.getTracks().forEach((x) => x.stop());
    stream = null;
    Sound.duck(false);
    if (tell && state) send('voice.leave');
    render();
  }

  function render() {
    const box = $('voiceBar');
    const view = state?.voice;
    box.classList.toggle('hidden', !view);
    if (!view) { if (stream) stop(false); return; }
    sync();
    if (!stream) {
      box.replaceChildren(button(t('voice.join'), 'primary small', join), el('div', 'muted', t('voice.warn')));
      return;
    }
    const heard = view.links.filter((l) => l.send).length;
    box.replaceChildren(
      button(t(muted ? 'voice.unmute' : 'voice.mute'), `small${muted ? ' ghost' : ''}`, () => { muted = !muted; peers.forEach(apply); render(); }),
      button(t('voice.leave'), 'ghost small', () => stop()),
      el('span', 'muted', heard && !muted ? t('voice.can', { n: heard }) : t('voice.cannot')),
    );
  }

  return { render, stop, peers };
})();
