import { EventManager } from "../event-manager.js";
import { RTCSignaler } from "./rtc-signaler.js";

window.show_rtc_base = new URLSearchParams(location.search).has("show_rtc")
const MAX_LOG_LINES = 500;       // lines kept for each connection
const MAX_LOGGED_CONNECTIONS = 10;

// Messages sent as droppable are skipped when this many bytes are waiting to be sent
const MAX_DROPPABLE_BUFFER = 16 * 1024;

/** Recent log lines of each connection by id. Set `window.show_rtc_base = true`
 * to have them printed to the console.
 * @type {Object<string, string[]>} */
const LOGS = {};
window.WebRTCLogs = LOGS;

let GlobalCount = 0;

/**
 * A single RTCPeerConnection and its signaling. An instance is only used once,
 * to reconnect close it and create another (see ConnectionManager).
 *
 * Events:
 *  - "state" whenever any part of the connection's status changes
 *  - "data" a message was received from the other peer
 */
class WebRTCConnectionInstance {

    /** @type {?MediaStream} */
    RemoteStream = null;

    /** @type {?MediaStream} */
    LocalStream = null;

    /** @type {?RTCPeerConnection} */
    PC = null;

    /** @type {?RTCSignaler} */
    Signaler = null;

    RemoteContentStatus = {
        video: null,
        audio: null,
        data_send: null,
        data_receive: null,
        ice_state: null,
    }

    /** @type {?RTCDataChannel} */
    ReceiveChannel = null;

    /** @type {?RTCDataChannel} */
    SendChannel = null;

    makingOffer = false;
    ignoreOffer = false;
    sessionState = "closed";

    /** @type {?number} */
    timeOfStart = null;

    #closed = false;

    /** @type {EventManager} */
    #eventManager = new EventManager()

    /** Signaling messages are handled one at a time, in the order they arrive
     * @type {Promise<void>} */
    #signalQueue = Promise.resolve();

    /** Candidates received before the description they belong to
     * @type {RTCIceCandidate[]} */
    #pendingCandidates = [];

    /**
     * @param {RTCConfiguration} config
     * @param {MediaStream} stream
     * @param {RTCSignaler} signaler
     * @param {boolean} useDataChannel
     * @param {{video: ?boolean, audio: ?boolean}} monitorTracks the remote tracks needed for
     *                                                           the remote stream to be ready
     */
    constructor(config, stream, signaler, useDataChannel = true, monitorTracks = {video: true, audio: true}) {
        this.id = `${signaler.name}-${GlobalCount++}`;
        this.config = config;
        this.LocalStream = stream;
        this.Signaler = signaler;
        this.useDataChannel = useDataChannel;
        this.monitorTracks = monitorTracks;

        LOGS[this.id] = [];
        for (const id of Object.keys(LOGS).slice(0, -MAX_LOGGED_CONNECTIONS)) delete LOGS[id];
    }

    /* ~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~ */
    /* ~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~ CHANNEL RECEIVERS ~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~ */
    /* ~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~ */

    /** The first character of a message is its mode */
    receiverModes = {
        // JSON
        "J": (d) => {
            try {
                d = JSON.parse(d);
            } catch (e) {
                this.warn("invalid message received", e);
                return;
            }
            this.callEvent("data", d);
        },
        // Plain string
        "N": (d) => {
            this.callEvent("data", d);
        },
    }

    /* ~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~ */
    /* ~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~ START AND CLOSE ~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~ */
    /* ~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~ */

    /** Resolves once the connection is listening to the other peer (not once it is
     * connected), or early if it is closed whilst starting. */
    async start() {
        this.timeOfStart = Date.now();
        await this.Signaler.restart();
        if (this.#closed) return;

        this.PC = new RTCPeerConnection(this.config);
        const {PC, Signaler, LocalStream} = this;

        PC.ondatachannel = this.ondatachannel.bind(this);
        PC.ontrack = this.ontrackadded.bind(this);
        PC.onnegotiationneeded = this.onnegotiationneeded.bind(this);
        PC.oniceconnectionstatechange = this.oniceconnectionstatechange.bind(this);
        PC.onicecandidate = this.onicecandidate.bind(this);

        Signaler.on("candidate", (candidate) => this.#queueSignal(() => this.onCandidate(candidate)));
        Signaler.on("description", (description) => this.#queueSignal(() => this.onDescription(description)));

        if (this.useDataChannel) this.startMessageChannel();
        for (const track of LocalStream.getTracks()) {
            PC.addTrack(track, LocalStream);
        }

        await Signaler.start();
        this.updateHandler();
    }

    /** Can be called at any time, including whilst starting. */
    close(){
        if (this.#closed) return;
        this.#closed = true;
        this.#eventManager.removeAllListeners();
        this.Signaler.removeAllListeners();
        this.closeSendMessageChannel();
        this.closeReceiveMessageChannel();
        this.PC?.close();
        this.RemoteContentStatus.ice_state = "closed";
        this.sessionState = "closed";
    }

    on(key, cb) { this.#eventManager.on(key, cb) }

    /* ~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~ */
    /* ~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~ STATE GETTERS ~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~ */
    /* ~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~ */

    get isICEConnected(){
        const {ice_state} = this.RemoteContentStatus;
        return ice_state === "connected" || ice_state === "completed";
    }

    get isRemoteStreamReady(){
        const {RemoteContentStatus: {video, audio}, RemoteStream, monitorTracks} = this;
        return RemoteStream instanceof MediaStream &&
            (!monitorTracks.video || video !== null) &&
            (!monitorTracks.audio || audio !== null) &&
            this.isICEConnected;
    }

    get isDataChannelReady(){
        const {data_send, data_receive} = this.RemoteContentStatus;
        return !this.useDataChannel || (data_send === "open" && data_receive === "open");
    }

    /** Whether the peers are connected, regardless of what media is being received */
    get isTransportReady(){
        return this.isICEConnected && this.isDataChannelReady;
    }

    get isStatusReady(){
        return this.isDataChannelReady && this.isRemoteStreamReady;
    }

    /** Whether the other peer has responded, after which this connection
     * can only be used with that peer's current RTCPeerConnection. */
    get isNegotiated(){
        return !!this.PC && this.PC.remoteDescription !== null;
    }

    /* ~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~ */
    /* ~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~ LOGGING METHODS ~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~ */
    /* ~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~ */

    #storeLog(string) {
        const lines = LOGS[this.id];
        if (!lines) return; // dropped for newer connections
        lines.push(string);
        if (lines.length > MAX_LOG_LINES) lines.shift();
    }

    get #idStyle() {
        return `background: ${this.isStatusReady ? "rgb(8, 143, 17)" : "rgb(203, 13, 13)"}; padding: 3px 3px 3px 5px; color: white; border-radius: 10px 0px 0px 10px;`;
    }

    logState(){
        const {RemoteContentStatus, monitorTracks} = this;
        const values = Object.keys(monitorTracks).map((v) => [v.slice(0, 3), RemoteContentStatus[v]]);

        values.push(["ice", this.isICEConnected]);

        if (this.useDataChannel) {
            values.push(["in", RemoteContentStatus.data_receive == "open"]);
            values.push(["out", RemoteContentStatus.data_send == "open"]);
        }

        this.#storeLog(values.map(v => `${v[0]}: ${v[1] ? "ready" : "not ready"}`).join(" | "));

        if (window.show_rtc_base) {
            let cc = (val, isLast) => `color: ${val ? "#bada55" : "#eb5533"}; background: rgb(18, 17, 17); padding: 3px; ${isLast ? "border-radius: 0px 10px 10px 0px; padding-right: 5px;" : ""}`;
            console.log(
                `%c${this.id}: ${values.map(v => `%c${v[0]}`).join(" ")}`,
                this.#idStyle,
                ...values.map((v, i) => cc(v[1], i == values.length - 1))
            );
        }
    }

    log(string, color = "rgb(7, 166, 252)") {
        this.#storeLog(string);
        if (window.show_rtc_base) {
            console.log(
                `%c${this.id}: %c${string}`,
                this.#idStyle,
                `color: ${color}; background: rgb(18, 17, 17); padding: 3px; border-radius: 0px 10px 10px 0px; padding-right: 5px;`
            );
        }
    }

    /** Logs a problem, these are always printed to the console */
    warn(string, error) {
        this.#storeLog(`${string}: ${error}`);
        console.warn(`WebRTC ${this.id}: ${string}`, error);
    }

    /* ~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~ */
    /* ~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~ UPDATE HANDLER ~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~ */
    /* ~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~ */

    callEvent(key, data) { this.#eventManager.dispatchValueEvent(key, data); }

    updateHandler(){
        if (this.#closed) return;
        this.sessionState = this.isStatusReady ? "open" : "closed";

        this.logState();
        this.callEvent("state", {
            ...this.RemoteContentStatus,
            state: this.sessionState,
            remoteStream: this.RemoteStream,
            isRemoteStreamReady: this.isRemoteStreamReady
        });
    }

    /* ~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~ */
    /* ~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~ WEBRTC BASE METHODS ~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~ */
    /* ~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~ */

    /**
     * @param {{track: MediaStreamTrack, streams: MediaStream[]}} param0
     */
    ontrackadded({ track, streams }){
        const {RemoteContentStatus} = this;
        const [stream] = streams;
        this.log(`track received ${track.kind} [${stream.id.split("-")[0]}] (${track.muted ? "muted" : "unmuted"})`);
        this.RemoteStream = stream;

        const onunmute = () => {
            this.log("track unmuted " + track.kind);
            RemoteContentStatus[track.kind] = track;
            this.updateHandler();
        };
        track.addEventListener("unmute", onunmute);
        if (!track.muted) onunmute();

        track.addEventListener("mute", () => {
            this.log("track muted " + track.kind);
            RemoteContentStatus[track.kind] = null;
            this.updateHandler();
        });
    }

    async onnegotiationneeded(){
        // The polite peer waits for the first offer from the impolite peer
        if (this.Signaler.isPolite && !this.isNegotiated) {
            this.log("negotiation ignored", "rgb(252, 113, 7)");
            return;
        }

        this.log("negotiation needed", "rgb(252, 207, 7)");
        try {
            this.makingOffer = true;
            await this.PC.setLocalDescription();
            this.#sendDescription();
        } catch (e) {
            if (!this.#closed) this.warn("negotiation error", e);
        } finally {
            this.makingOffer = false;
        }
    }

    oniceconnectionstatechange(){
        const {PC, RemoteContentStatus} = this;
        // "disconnected" is often temporary, so there is nothing to do unless it fails
        if (PC.iceConnectionState === "failed") {
            PC.restartIce();
        }
        RemoteContentStatus.ice_state = PC.iceConnectionState;
        this.updateHandler();
    }

    onicecandidate({candidate}) {
        if (candidate === null) return; // end of candidates
        this.log("candidate -->");
        this.#send(candidate);
    }

    /**
     * Sends the current offer again, for when the other peer has started since it was
     * first sent. It includes the candidates found so far.
     */
    resendOffer() {
        if (this.PC?.signalingState === "have-local-offer") this.#sendDescription();
    }

    #sendDescription() {
        if (this.#closed) return;
        const {localDescription} = this.PC;
        this.log("description --> " + localDescription.type);
        this.#send(localDescription);
    }

    #send(value) {
        this.Signaler.send(value).catch((e) => this.warn("failed to send signal", e));
    }

    /* ~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~ */
    /* ~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~ LOCAL TRACK METHODS ~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~ */
    /* ~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~ */

    /**
     * Sends the tracks of a new stream in place of the current tracks of the same kind.
     * @param {MediaStream} stream
     * @return {Promise<void>} resolves once replaced, problems are logged rather than thrown.
     */
    async replaceStream(stream) {
        this.LocalStream = stream; // used by start, if the tracks are yet to be added
        await Promise.all(stream.getTracks().map((track) =>
            this.#replaceSenderTrack((current) => current?.kind === track.kind, track)
        ));
    }

    /**
     * @param {MediaStreamTrack} oldTrack
     * @param {MediaStreamTrack} newTrack
     * @return {Promise<void>} resolves once replaced, problems are logged rather than thrown.
     */
    async replaceTrack(oldTrack, newTrack) {
        await this.#replaceSenderTrack((current) => current === oldTrack, newTrack);
    }

    async #replaceSenderTrack(isMatch, track) {
        const sender = this.PC?.getSenders().find((s) => isMatch(s.track));
        if (!sender) return;
        try {
            await sender.replaceTrack(track);
        } catch (e) {
            if (!this.#closed) this.warn(`failed to replace ${track.kind} track`, e);
        }
    }

    /* ~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~ */
    /* ~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~ DATA CHANNEL METHODS ~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~ */
    /* ~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~ */

    ondatachannel({channel}) {
        if (this.SendChannel == null) {
            this.startMessageChannel();
        }
        this.ReceiveChannel = channel;
        channel.onmessage = this.handleReceiveMessage.bind(this);
        channel.onopen = this.handleReceiveChannelStatusChange.bind(this);
        channel.onclose = this.handleReceiveChannelStatusChange.bind(this);
    }

    startMessageChannel(){
        this.closeSendMessageChannel();
        this.SendChannel = this.PC.createDataChannel("sendChannel");
        this.SendChannel.onopen = this.handleSendChannelStatusChange.bind(this);
        this.SendChannel.onclose = this.handleSendChannelStatusChange.bind(this);
    }

    closeSendMessageChannel(){
        if (!this.SendChannel) return;
        this.SendChannel.close();
        this.SendChannel = null;
        // set here as the channel's own close event is ignored once it is removed
        this.RemoteContentStatus.data_send = "closed";
    }

    closeReceiveMessageChannel(){
        if (!this.ReceiveChannel) return;
        this.ReceiveChannel.close();
        this.ReceiveChannel = null;
        this.RemoteContentStatus.data_receive = "closed";
    }

    /**
     * Sends a message across the data channel
     * @param {string} message
     * @param {boolean} droppable whether the message can be skipped when the network is too slow
     *                            to keep up, rather than being delayed along with all that follow.
     * @return {boolean} whether the message was sent
     */
    sendMessage(message, droppable = false) {
        const {SendChannel} = this;
        if (SendChannel?.readyState !== "open") return false;
        if (droppable && SendChannel.bufferedAmount > MAX_DROPPABLE_BUFFER) return false;

        try {
            SendChannel.send(message);
            return true;
        } catch (e) {
            // the message is too large or the buffer is full
            this.warn("failed to send message", e);
            return false;
        }
    }

    /* Handles a message received across the data channel */
    handleReceiveMessage({data}) {
        const mode = data[0];
        if (mode in this.receiverModes) {
            this.receiverModes[mode](data.slice(1))
        }
    }

    handleReceiveChannelStatusChange({target}) {
        if (target !== this.ReceiveChannel) return; // replaced or already closed
        this.RemoteContentStatus.data_receive = target.readyState;
        if (target.readyState === "closed") this.closeReceiveMessageChannel();
        this.updateHandler();
    }

    handleSendChannelStatusChange({target}) {
        if (target !== this.SendChannel) return; // replaced or already closed
        this.RemoteContentStatus.data_send = target.readyState;
        if (target.readyState === "closed") this.closeSendMessageChannel();
        this.updateHandler();
    }

    /* ~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~ */
    /* ~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~ SIGNALER CALLBACKS ~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~ */
    /* ~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~ */

    /** Handlers are run one at a time, as a description must be completely handled
     * before the signaling state can be relied on for the next message.
     * @param {() => Promise<void>} handler */
    #queueSignal(handler) {
        this.#signalQueue = this.#signalQueue.then(async () => {
            if (this.#closed) return;
            try {
                await handler();
            } catch (e) {
                if (!this.#closed) this.warn("signaling error", e);
            }
        });
    }

    async onDescription(description) {
        const {PC, Signaler, makingOffer} = this;
        this.log(`description <-- ${description.type} (state: ${PC.signalingState})`);

        if (description.type === "answer" && PC.signalingState !== "have-local-offer") {
            this.log(`stale answer ignored (state: ${PC.signalingState})`, "rgb(253, 166, 120)");
            return;
        }

        const offerCollision = description.type === "offer" &&
                              (makingOffer || PC.signalingState !== "stable");
        this.ignoreOffer = !Signaler.isPolite && offerCollision;
        if (this.ignoreOffer) {
            this.log("colliding offer ignored", "rgb(253, 166, 120)");
            return;
        }

        await PC.setRemoteDescription(description);

        const candidates = this.#pendingCandidates;
        this.#pendingCandidates = [];
        for (const candidate of candidates) await this.#addCandidate(candidate);

        if (description.type === "offer") {
            await PC.setLocalDescription();
            this.#sendDescription();
        }
    }

    async onCandidate(candidate) {
        this.log("candidate <--");
        if (this.isNegotiated) {
            await this.#addCandidate(candidate);
        } else {
            this.#pendingCandidates.push(candidate);
        }
    }

    async #addCandidate(candidate) {
        try {
            await this.PC.addIceCandidate(candidate);
        } catch (e) {
            // candidates of an ignored offer are expected to fail
            if (!this.ignoreOffer && !this.#closed) this.warn("candidate error", e);
        }
    }
}

export { WebRTCConnectionInstance }
