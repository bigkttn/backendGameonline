import type {
  Room,
  RemoteParticipant,
  RemoteTrack,
  LocalTrackPublication,
} from "livekit-client";
import { api } from "./api";
import type { WsClient } from "./wsClient";

export interface ScreenShareTrackInfo {
  track: MediaStreamTrack;
  ownerUserId: string;
  ownerName: string;
  isLocal: boolean;
}

export interface RtcStateSnapshot {
  mode: "livekit" | "webrtc_p2p";
  micOn: boolean;
  screenSharing: boolean;
  roomId: string | null;
  connectedPeers: number;
}

interface RtcSignalPayload {
  kind: "offer" | "answer" | "ice" | "bye";
  sdp?: RTCSessionDescriptionInit;
  candidate?: RTCIceCandidateInit;
}

export interface RtcCallbacks {
  onStateChange(state: RtcStateSnapshot): void;
  onScreenTrackChange(info: ScreenShareTrackInfo | null): void;
  onNotice(message: string, tone?: "info" | "warning" | "error"): void;
}

const ICE_SERVERS: RTCIceServer[] = [
  { urls: "stun:stun.l.google.com:19302" },
  { urls: "stun:stun1.l.google.com:19302" },
];

export class RtcManager {
  private ws: WsClient;
  private callbacks: RtcCallbacks;
  private selfUserId = "";
  private selfDisplayName = "";
  private mode: "livekit" | "webrtc_p2p" = "webrtc_p2p";
  private initialized = false;

  private micOn = false;
  private screenSharing = false;
  private currentRoomId: string | null = null;
  private targetPeerIds = new Set<string>();
  private peerNames = new Map<string, string>();

  // LiveKit state
  private lkRoom: Room | null = null;
  private lkAudioElements = new Map<string, HTMLAudioElement>();

  // P2P WebRTC state
  private localMicStream: MediaStream | null = null;
  private localScreenStream: MediaStream | null = null;
  private peers = new Map<string, RTCPeerConnection>();
  private pendingIce = new Map<string, RTCIceCandidateInit[]>();
  private remoteAudioElements = new Map<string, HTMLAudioElement>();
  private activeRemoteScreen: ScreenShareTrackInfo | null = null;
  private lastEmittedStateKey = "";

  constructor(ws: WsClient, callbacks: RtcCallbacks) {
    this.ws = ws;
    this.callbacks = callbacks;
  }

  async init(selfUserId: string, selfDisplayName: string): Promise<void> {
    this.selfUserId = selfUserId;
    this.selfDisplayName = selfDisplayName;
    try {
      const cfg = await api.getRtcConfig();
      this.mode = cfg.mode === "livekit" ? "livekit" : "webrtc_p2p";
    } catch {
      this.mode = "webrtc_p2p";
    }
    this.initialized = true;
    this.emitState();
  }

  setPeerName(userId: string, displayName: string): void {
    this.peerNames.set(userId, displayName);
  }

  getSnapshot(): RtcStateSnapshot {
    return {
      mode: this.mode,
      micOn: this.micOn,
      screenSharing: this.screenSharing,
      roomId: this.currentRoomId,
      connectedPeers:
        this.mode === "livekit" && this.lkRoom
          ? this.lkRoom.remoteParticipants.size
          : this.peers.size,
    };
  }

  async setVoiceContext(
    roomId: string | null,
    targetPeerIds: string[]
  ): Promise<void> {
    const nextRoom = roomId;
    const nextPeers = new Set(
      targetPeerIds.filter((id) => id && id !== this.selfUserId)
    );
    const roomChanged = nextRoom !== this.currentRoomId;
    const peersChanged =
      nextPeers.size !== this.targetPeerIds.size ||
      Array.from(nextPeers).some((id) => !this.targetPeerIds.has(id));

    if (!roomChanged && !peersChanged) {
      return;
    }

    this.currentRoomId = nextRoom;
    this.targetPeerIds = nextPeers;

    if (!this.initialized) {
      this.emitState();
      return;
    }

    if (this.mode === "livekit") {
      if (roomChanged) {
        await this.syncLiveKitRoom();
      }
    } else {
      this.syncP2PPeers();
    }
    this.emitState();
  }

  async toggleMic(): Promise<boolean> {
    return this.setMicEnabled(!this.micOn);
  }

  async setMicEnabled(enabled: boolean): Promise<boolean> {
    if (enabled === this.micOn) return this.micOn;

    if (enabled) {
      if (
        typeof navigator === "undefined" ||
        !navigator.mediaDevices ||
        !navigator.mediaDevices.getUserMedia
      ) {
        this.callbacks.onNotice(
          "เบราว์เซอร์นี้ไม่รองรับการเข้าถึงไมโครโฟน",
          "warning"
        );
        return false;
      }

      if (this.mode === "livekit") {
        try {
          await this.ensureLiveKitConnected();
          if (!this.lkRoom) {
            throw new Error("LiveKit room unavailable");
          }
          await this.lkRoom.localParticipant.setMicrophoneEnabled(true);
          this.micOn = true;
        } catch (err) {
          this.micOn = false;
          this.callbacks.onNotice(
            `ไม่สามารถเปิดไมค์ได้: ${this.describeMediaError(err)}`,
            "warning"
          );
        }
      } else {
        try {
          const stream = await navigator.mediaDevices.getUserMedia({
            audio: {
              echoCancellation: true,
              noiseSuppression: true,
              autoGainControl: true,
            },
            video: false,
          });
          this.localMicStream = stream;
          this.micOn = true;
          this.renegotiateAllP2P();
        } catch (err) {
          this.micOn = false;
          this.callbacks.onNotice(
            `ไม่สามารถเปิดไมค์ได้: ${this.describeMediaError(err)}`,
            "warning"
          );
        }
      }
    } else {
      this.micOn = false;
      if (this.mode === "livekit" && this.lkRoom) {
        try {
          await this.lkRoom.localParticipant.setMicrophoneEnabled(false);
        } catch {
          // ignore
        }
      } else if (this.localMicStream) {
        for (const track of this.localMicStream.getTracks()) {
          track.stop();
        }
        this.localMicStream = null;
        this.renegotiateAllP2P();
      }
    }

    this.pushWsMediaState();
    this.emitState();
    return this.micOn;
  }

  async toggleScreenShare(): Promise<boolean> {
    return this.setScreenShareEnabled(!this.screenSharing);
  }

  async setScreenShareEnabled(enabled: boolean): Promise<boolean> {
    if (enabled === this.screenSharing) return this.screenSharing;

    if (enabled) {
      if (
        typeof navigator === "undefined" ||
        !navigator.mediaDevices ||
        !navigator.mediaDevices.getDisplayMedia
      ) {
        this.callbacks.onNotice(
          "เบราว์เซอร์นี้ไม่รองรับการแชร์หน้าจอ (ต้องใช้ HTTPS หรือ localhost)",
          "warning"
        );
        return false;
      }

      if (this.mode === "livekit") {
        try {
          await this.ensureLiveKitConnected();
          if (!this.lkRoom) {
            throw new Error("LiveKit room unavailable");
          }
          await this.lkRoom.localParticipant.setScreenShareEnabled(true);
          this.screenSharing = true;
          this.publishLocalLiveKitScreen();
        } catch (err) {
          this.screenSharing = false;
          this.callbacks.onNotice(
            `แชร์หน้าจอไม่สำเร็จ: ${this.describeMediaError(err)}`,
            "warning"
          );
        }
      } else {
        try {
          const stream = await navigator.mediaDevices.getDisplayMedia({
            video: true,
            audio: false,
          });
          const [videoTrack] = stream.getVideoTracks();
          if (!videoTrack) {
            throw new Error("No video track");
          }
          videoTrack.onended = () => {
            void this.setScreenShareEnabled(false);
          };
          this.localScreenStream = stream;
          this.screenSharing = true;
          this.callbacks.onScreenTrackChange({
            track: videoTrack,
            ownerUserId: this.selfUserId,
            ownerName: this.selfDisplayName || "คุณ",
            isLocal: true,
          });
          this.renegotiateAllP2P();
        } catch (err) {
          this.screenSharing = false;
          this.callbacks.onNotice(
            `แชร์หน้าจอไม่สำเร็จ: ${this.describeMediaError(err)}`,
            "warning"
          );
        }
      }
    } else {
      this.screenSharing = false;
      if (this.mode === "livekit" && this.lkRoom) {
        try {
          await this.lkRoom.localParticipant.setScreenShareEnabled(false);
        } catch {
          // ignore
        }
        this.callbacks.onScreenTrackChange(this.activeRemoteScreen);
      } else if (this.localScreenStream) {
        for (const track of this.localScreenStream.getTracks()) {
          track.stop();
        }
        this.localScreenStream = null;
        this.callbacks.onScreenTrackChange(this.activeRemoteScreen);
        this.renegotiateAllP2P();
      }
    }

    this.pushWsMediaState();
    this.emitState();
    return this.screenSharing;
  }

  async handleSignal(fromUserId: string, rawSignal: unknown): Promise<void> {
    if (this.mode !== "webrtc_p2p") return;
    if (!rawSignal || typeof rawSignal !== "object") return;
    const signal = rawSignal as RtcSignalPayload;

    if (signal.kind === "bye") {
      this.closePeer(fromUserId);
      this.emitState();
      return;
    }

    let pc = this.peers.get(fromUserId);
    if (!pc && signal.kind === "offer") {
      pc = this.createPeerConnection(fromUserId, false);
    }
    if (!pc) return;

    try {
      if (signal.kind === "offer" && signal.sdp) {
        const polite = this.selfUserId > fromUserId;
        if (pc.signalingState !== "stable") {
          if (!polite) {
            return;
          }
          await pc.setLocalDescription({ type: "rollback" });
        }
        await pc.setRemoteDescription(new RTCSessionDescription(signal.sdp));
        await this.flushPendingIce(fromUserId, pc);
        const answer = await pc.createAnswer();
        await pc.setLocalDescription(answer);
        this.sendSignal(fromUserId, { kind: "answer", sdp: answer });
      } else if (signal.kind === "answer" && signal.sdp) {
        if (pc.signalingState === "have-local-offer") {
          await pc.setRemoteDescription(new RTCSessionDescription(signal.sdp));
          await this.flushPendingIce(fromUserId, pc);
        }
      } else if (signal.kind === "ice" && signal.candidate) {
        if (pc.remoteDescription) {
          await pc.addIceCandidate(new RTCIceCandidate(signal.candidate));
        } else {
          const queue = this.pendingIce.get(fromUserId) ?? [];
          queue.push(signal.candidate);
          this.pendingIce.set(fromUserId, queue);
        }
      }
    } catch (err) {
      console.warn("WebRTC signal handling error", err);
    }
  }

  destroy(): void {
    if (this.localMicStream) {
      for (const t of this.localMicStream.getTracks()) t.stop();
      this.localMicStream = null;
    }
    if (this.localScreenStream) {
      for (const t of this.localScreenStream.getTracks()) t.stop();
      this.localScreenStream = null;
    }
    for (const peerId of Array.from(this.peers.keys())) {
      this.closePeer(peerId);
    }
    if (this.lkRoom) {
      void this.lkRoom.disconnect();
      this.lkRoom = null;
    }
    for (const el of this.lkAudioElements.values()) {
      el.remove();
    }
    this.lkAudioElements.clear();
    this.micOn = false;
    this.screenSharing = false;
    this.callbacks.onScreenTrackChange(null);
    this.emitState();
  }

  private pushWsMediaState(): void {
    this.ws.send({
      type: "media_state",
      mic_on: this.micOn,
      screen_sharing: this.screenSharing,
      voice_room: this.currentRoomId,
    });
  }

  private emitState(): void {
    const snap = this.getSnapshot();
    const key = `${snap.mode}|${snap.micOn}|${snap.screenSharing}|${snap.roomId ?? ""}|${snap.connectedPeers}`;
    if (key === this.lastEmittedStateKey) return;
    this.lastEmittedStateKey = key;
    this.callbacks.onStateChange(snap);
  }

  private async ensureLiveKitConnected(): Promise<void> {
    if (this.lkRoom && this.lkRoom.state === "connected") return;
    await this.syncLiveKitRoom(true);
  }

  private async syncLiveKitRoom(forceConnect = false): Promise<void> {
    const roomName = this.currentRoomId ?? "global_office";
    if (!forceConnect && !this.micOn && !this.screenSharing) {
      if (this.lkRoom && this.lkRoom.name !== roomName) {
        await this.lkRoom.disconnect();
        this.lkRoom = null;
      }
      return;
    }

    if (this.lkRoom) {
      if (this.lkRoom.name === roomName && this.lkRoom.state === "connected") {
        return;
      }
      await this.lkRoom.disconnect();
      this.lkRoom = null;
    }

    const tokenRes = await api.getRtcToken(roomName);
    if (tokenRes.mode !== "livekit" || !tokenRes.url || !tokenRes.token) {
      this.mode = "webrtc_p2p";
      this.syncP2PPeers();
      return;
    }

    const { Room, RoomEvent, Track } = await import("livekit-client");
    const room = new Room({
      adaptiveStream: true,
      dynacast: true,
    });

    room.on(
      RoomEvent.TrackSubscribed,
      (track: RemoteTrack, _pub, participant: RemoteParticipant) => {
        if (track.kind === Track.Kind.Audio) {
          const el = track.attach() as HTMLAudioElement;
          el.autoplay = true;
          el.style.display = "none";
          document.body.appendChild(el);
          this.lkAudioElements.set(
            `${participant.identity}:${track.sid ?? ""}`,
            el
          );
        } else if (
          track.kind === Track.Kind.Video &&
          track.source === Track.Source.ScreenShare
        ) {
          const info: ScreenShareTrackInfo = {
            track: track.mediaStreamTrack,
            ownerUserId: participant.identity,
            ownerName: participant.name || participant.identity,
            isLocal: false,
          };
          this.activeRemoteScreen = info;
          if (!this.screenSharing) {
            this.callbacks.onScreenTrackChange(info);
          }
        }
        this.emitState();
      }
    );

    room.on(
      RoomEvent.TrackUnsubscribed,
      (track: RemoteTrack, _pub, participant: RemoteParticipant) => {
        if (track.kind === Track.Kind.Audio) {
          track.detach();
          const key = `${participant.identity}:${track.sid ?? ""}`;
          const el = this.lkAudioElements.get(key);
          if (el) {
            el.remove();
            this.lkAudioElements.delete(key);
          }
        } else if (
          track.kind === Track.Kind.Video &&
          track.source === Track.Source.ScreenShare
        ) {
          if (
            this.activeRemoteScreen &&
            this.activeRemoteScreen.ownerUserId === participant.identity
          ) {
            this.activeRemoteScreen = null;
            if (!this.screenSharing) {
              this.callbacks.onScreenTrackChange(null);
            }
          }
        }
        this.emitState();
      }
    );

    room.on(
      RoomEvent.LocalTrackUnpublished,
      (pub: LocalTrackPublication) => {
        if (pub.source === Track.Source.ScreenShare) {
          this.screenSharing = false;
          this.callbacks.onScreenTrackChange(this.activeRemoteScreen);
          this.pushWsMediaState();
          this.emitState();
        }
      }
    );

    room.on(RoomEvent.ParticipantConnected, () => this.emitState());
    room.on(RoomEvent.ParticipantDisconnected, () => this.emitState());

    await room.connect(tokenRes.url, tokenRes.token);
    this.lkRoom = room;
    this.emitState();
  }

  private publishLocalLiveKitScreen(): void {
    if (!this.lkRoom) return;
    const pub = Array.from(
      this.lkRoom.localParticipant.videoTrackPublications.values()
    ).find((p) => String(p.source) === "screen_share");
    const mediaTrack = pub?.track?.mediaStreamTrack;
    if (mediaTrack) {
      this.callbacks.onScreenTrackChange({
        track: mediaTrack,
        ownerUserId: this.selfUserId,
        ownerName: this.selfDisplayName || "คุณ",
        isLocal: true,
      });
    }
  }

  private syncP2PPeers(): void {
    if (typeof RTCPeerConnection === "undefined") return;

    const shouldConnect =
      this.micOn || this.screenSharing || this.targetPeerIds.size > 0;

    for (const peerId of Array.from(this.peers.keys())) {
      if (!this.targetPeerIds.has(peerId)) {
        this.sendSignal(peerId, { kind: "bye" });
        this.closePeer(peerId);
      }
    }

    if (!shouldConnect) return;

    for (const peerId of this.targetPeerIds) {
      if (!this.peers.has(peerId)) {
        const isInitiator = this.selfUserId < peerId;
        this.createPeerConnection(peerId, isInitiator);
      }
    }
  }

  private renegotiateAllP2P(): void {
    this.syncP2PPeers();
    for (const [peerId, pc] of this.peers.entries()) {
      this.attachLocalTracks(pc);
      void this.createAndSendOffer(peerId, pc);
    }
  }

  private createPeerConnection(
    peerId: string,
    initiateOffer: boolean
  ): RTCPeerConnection {
    const pc = new RTCPeerConnection({ iceServers: ICE_SERVERS });
    this.peers.set(peerId, pc);

    this.attachLocalTracks(pc);

    pc.onicecandidate = (event) => {
      if (event.candidate) {
        this.sendSignal(peerId, {
          kind: "ice",
          candidate: event.candidate.toJSON(),
        });
      }
    };

    pc.ontrack = (event) => {
      const [stream] = event.streams;
      if (!stream) return;
      if (event.track.kind === "audio") {
        let el = this.remoteAudioElements.get(peerId);
        if (!el) {
          el = document.createElement("audio");
          el.autoplay = true;
          el.style.display = "none";
          document.body.appendChild(el);
          this.remoteAudioElements.set(peerId, el);
        }
        el.srcObject = stream;
      } else if (event.track.kind === "video") {
        const info: ScreenShareTrackInfo = {
          track: event.track,
          ownerUserId: peerId,
          ownerName: this.peerNames.get(peerId) || "เพื่อนร่วมงาน",
          isLocal: false,
        };
        this.activeRemoteScreen = info;
        event.track.onended = () => {
          if (this.activeRemoteScreen?.ownerUserId === peerId) {
            this.activeRemoteScreen = null;
            if (!this.screenSharing) {
              this.callbacks.onScreenTrackChange(null);
            }
          }
        };
        if (!this.screenSharing) {
          this.callbacks.onScreenTrackChange(info);
        }
      }
    };

    pc.onconnectionstatechange = () => {
      if (
        pc.connectionState === "failed" ||
        pc.connectionState === "closed"
      ) {
        this.closePeer(peerId);
        this.emitState();
      }
    };

    if (initiateOffer) {
      void this.createAndSendOffer(peerId, pc);
    }

    return pc;
  }

  private attachLocalTracks(pc: RTCPeerConnection): void {
    const existingSenders = pc.getSenders();
    const desiredTracks: { track: MediaStreamTrack; stream: MediaStream }[] =
      [];

    if (this.localMicStream) {
      for (const track of this.localMicStream.getAudioTracks()) {
        desiredTracks.push({ track, stream: this.localMicStream });
      }
    }
    if (this.localScreenStream) {
      for (const track of this.localScreenStream.getVideoTracks()) {
        desiredTracks.push({ track, stream: this.localScreenStream });
      }
    }

    const desiredIds = new Set(desiredTracks.map((d) => d.track.id));
    for (const sender of existingSenders) {
      if (sender.track && !desiredIds.has(sender.track.id)) {
        pc.removeTrack(sender);
      }
    }

    const attachedIds = new Set(
      pc
        .getSenders()
        .map((s) => s.track?.id)
        .filter((id): id is string => Boolean(id))
    );
    for (const { track, stream } of desiredTracks) {
      if (!attachedIds.has(track.id)) {
        pc.addTrack(track, stream);
      }
    }
  }

  private async createAndSendOffer(
    peerId: string,
    pc: RTCPeerConnection
  ): Promise<void> {
    try {
      const offer = await pc.createOffer();
      await pc.setLocalDescription(offer);
      this.sendSignal(peerId, { kind: "offer", sdp: offer });
    } catch (err) {
      console.warn("Failed creating P2P offer", err);
    }
  }

  private async flushPendingIce(
    peerId: string,
    pc: RTCPeerConnection
  ): Promise<void> {
    const queue = this.pendingIce.get(peerId);
    if (!queue || queue.length === 0) return;
    this.pendingIce.delete(peerId);
    for (const candidate of queue) {
      try {
        await pc.addIceCandidate(new RTCIceCandidate(candidate));
      } catch {
        // ignore stale candidates
      }
    }
  }

  private closePeer(peerId: string): void {
    const pc = this.peers.get(peerId);
    if (pc) {
      pc.onicecandidate = null;
      pc.ontrack = null;
      pc.onconnectionstatechange = null;
      pc.close();
      this.peers.delete(peerId);
    }
    this.pendingIce.delete(peerId);
    const audioEl = this.remoteAudioElements.get(peerId);
    if (audioEl) {
      audioEl.srcObject = null;
      audioEl.remove();
      this.remoteAudioElements.delete(peerId);
    }
    if (this.activeRemoteScreen?.ownerUserId === peerId) {
      this.activeRemoteScreen = null;
      if (!this.screenSharing) {
        this.callbacks.onScreenTrackChange(null);
      }
    }
  }

  private sendSignal(toUserId: string, signal: RtcSignalPayload): void {
    this.ws.send({
      type: "rtc_signal",
      to_user_id: toUserId,
      signal,
    });
  }

  private describeMediaError(err: unknown): string {
    if (err instanceof DOMException) {
      if (err.name === "NotAllowedError") {
        return "ผู้ใช้ไม่อนุญาตสิทธิ์สื่อ";
      }
      if (err.name === "NotFoundError") {
        return "ไม่พบอุปกรณ์เสียง";
      }
      return err.message || err.name;
    }
    if (err instanceof Error) {
      return err.message;
    }
    return "เกิดข้อผิดพลาดในการเชื่อมต่อสื่อ";
  }
}
