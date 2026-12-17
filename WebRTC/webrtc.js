import { EventManager } from "../event-manager.js";
import { RTCSignaler } from "../rtc-signaler.js";
import { WebRTCConnectionInstance } from "./webrtc-connection-instance.js";

const GetTrackMethods = {
    "video": "getVideoTracks",
    "audio": "getAudioTracks"
}

// Minimum age of a connection before it can be replaced, so that two peers
// can't keep restarting in response to each other.
const MIN_TIME_TILL_RESTART = 10000; // 10 seconds

// It can take a while for a connection to notice that the other peer is gone,
// so one that appears healthy is checked again at this interval,
const RECHECK_INTERVAL = 5000; // 5 seconds

// until this long after the other peer restarted.
const RECHECK_DURATION = 30000; // 30 seconds

/**
 * Maintains a connection with the other peer, replacing it when the other peer restarts.
 *
 * Events:
 *  - "state" whenever any part of the connection's status changes
 *  - "data" a message was received from the other peer
 */
class ConnectionManager {
    /** @type {?number} */
    #restartTimeout = null;

    /** @type {?Promise<void>} */
    #startPromise = null;

    /** @type {?MediaStream} */
    #stream = null;

    /** @type {?WebRTCConnectionInstance} */
    #connection = null;

    /** @type {EventManager} */
    #eventManager = new EventManager()

    /** @type {?RTCSignaler} */
    signaler = null;

    /** @type {?RTCConfiguration} */
    config = null;

    // Missing media is not a reason to restart. The other peer's camera may just be
    // off, and the peers would then restart each other indefinitely.
    restartCondition = (connection) => !connection.isTransportReady;

    /**
     * @param {boolean} useDataChannel
     * @param {{video: ?boolean, audio: ?boolean}} monitorTracks the remote tracks needed for
     *                                                           the remote stream to be ready
     * @param {?(connection: WebRTCConnectionInstance) => boolean} restartCondition
     *      whether the connection is broken, checked after the other peer has restarted.
     */
    constructor(useDataChannel = true, monitorTracks = {video: true, audio: true}, restartCondition = null) {
        this.useDataChannel = useDataChannel;
        this.monitorTracks = monitorTracks;
        if (restartCondition instanceof Function) {
            this.restartCondition = restartCondition;
        }
    }

    /** @returns {?MediaStream} */
    get stream() { return this.#stream; }

    async getStats() {
        return (await this.#connection?.PC?.getStats()) ?? null;
    }

    /** Closes the connection, it will stay closed until `start` is called. */
    closeConnection(){
        clearTimeout(this.#restartTimeout);
        this.#stream?.removeEventListener("trackchanged", this.#onTrackChanged);
        this.#connection?.close();
        this.#connection = null;
        this.#startPromise = null;
    }

    /**
     * Starts a new connection, closing the current one. The arguments
     * default to those last used.
     *
     * If called again whilst starting then the same start is shared, unless the
     * arguments are different, in which case it is abandoned for the new one.
     * @return {Promise<void>}
     */
    async start(config = this.config, stream = this.#stream, signaler = this.signaler) {
        const isSame = config === this.config && stream === this.#stream && signaler === this.signaler;
        if (!this.#startPromise || !isSame) {
            const promise = this.#startConnection(config, stream, signaler);
            this.#startPromise = promise;
            const onSettled = () => {
                if (this.#startPromise === promise) this.#startPromise = null;
            };
            promise.then(onSettled, onSettled);
        }

        await this.#startPromise;
    }

    async #startConnection(config, stream, signaler) {
        this.closeConnection();
        this.config = config;
        this.signaler = signaler;
        this.#setStream(stream);

        const connection = new WebRTCConnectionInstance(
            config, 
            stream, 
            signaler, 
            this.useDataChannel, 
            this.monitorTracks
        );

        this.#connection = connection;
        for (const key of ["state", "data"]) {
            connection.on(key, (value) => this.#eventManager.dispatchValueEvent(key, value));
        }

        // removed when the connection is closed, along with its own listeners
        signaler.on("restart", () => this.#onPeerRestart(connection));

        try {
            await connection.start();
        } catch (e) {
            if (this.#connection === connection) this.closeConnection();
            throw e;
        }
    }

    /**
     * Called when the other peer has created a new RTCPeerConnection.
     * @param {WebRTCConnectionInstance} connection
     */
    #onPeerRestart(connection) {
        clearTimeout(this.#restartTimeout);
        connection.log(`${this.signaler.them} started`, "rgb(255, 134, 237)");

        // If the other peer had already responded, then it was with the connection
        // that it has since replaced. Ours is now of no use, even if it is yet to notice.
        const wasNegotiated = connection.isNegotiated;

        // The polite peer is waiting for the impolite peer's offer. Restarting here causes
        // a loop, the host will send one when it receives this peer's restart signal.
        if (this.signaler.isPolite && !wasNegotiated) {
            connection.log("restart ignored (polite, awaiting offer)", "rgb(255, 152, 195)");
            return;
        }

        // Only local times are compared, as the other peer's clock may be different.
        const age = Date.now() - connection.timeOfStart;
        if (age >= MIN_TIME_TILL_RESTART && (wasNegotiated || this.restartCondition(connection))) {
            this.#restart(connection);
            return;
        }

        // The other peer may have missed the offer if it was sent before it started
        if (!wasNegotiated) connection.resendOffer();

        const recheckUntil = wasNegotiated ? Date.now() + RECHECK_DURATION : 0;
        const check = () => {
            if (this.restartCondition(connection)) {
                this.#restart(connection);
            } else if (Date.now() < recheckUntil) {
                connection.log("restart not needed yet", "rgb(255, 152, 195)");
                this.#restartTimeout = setTimeout(check, RECHECK_INTERVAL);
            } else {
                connection.log("restart not needed", "rgb(255, 152, 195)");
            }
        };
        this.#restartTimeout = setTimeout(check, Math.max(0, MIN_TIME_TILL_RESTART - age));
    }

    #restart(connection) {
        connection.log("restarting", "rgb(255, 152, 241)");
        this.start().catch((e) => console.warn("WebRTC: failed to restart", e));
    }

    on(key, cb) { this.#eventManager.on(key, cb) }

    /**
     * Sends data to the other peer, if connected.
     * @param {any} data objects are sent as JSON, anything else as a string
     * @param {{droppable: ?boolean}} options
     *      droppable: skip this data if the network is too slow to keep up. Use this for
     *                 frequent updates where only the latest matters (e.g. cursors).
     * @return {boolean} whether the data was sent
     */
    send(data, {droppable = false} = {}) {
        const message = typeof data === "object" && data !== null
            ? "J" + JSON.stringify(data)
            : "N" + data;
        return this.#connection?.sendMessage(message, droppable) ?? false;
    }

    /** Mutes a local track, either video or audio.
     * @param {("audio"|"video")} type
     * @param {boolean?} bool whether the track is enabled
     *                        if set null toggles the track state
     * @return {boolean?} returns the enable state of the track
     *                    null if there is no such track.
     */
    muteTrack(type, bool) {
        if (!(type in GetTrackMethods)) return null;

        const track = this.#stream?.[GetTrackMethods[type]]()[0];
        if (!track) return null;

        track.enabled = bool ?? !track.enabled;
        return track.enabled;
    }

    /**
     * Sends a new stream in place of the current one, whose tracks are stopped.
     * @param {MediaStream} stream
     * @return {Promise<void>} resolves once replaced
     */
    async replaceStream(stream){
        const oldStream = this.#stream;
        this.#setStream(stream);
        await this.#connection?.replaceStream(stream);

        const newTracks = stream.getTracks();
        for (const track of oldStream?.getTracks() ?? []) {
            if (!newTracks.includes(track)) track.stop();
        }
    }

    /**
     * @param {MediaStreamTrack} oldTrack
     * @param {MediaStreamTrack} newTrack
     * @return {Promise<void>} resolves once replaced
     */
    async replaceTrack(oldTrack, newTrack){
        this.#connection?.log(`replacing track ${oldTrack.label} --> ${newTrack.label}`);
        await this.#connection?.replaceTrack(oldTrack, newTrack);
    }

    /** Sets the stream, listening for track changes on it alone */
    #setStream(stream) {
        this.#stream?.removeEventListener("trackchanged", this.#onTrackChanged);
        this.#stream = stream;
        this.#stream.addEventListener("trackchanged", this.#onTrackChanged);
    }

    #onTrackChanged = ({oldTrack, newTrack}) => {
        this.replaceTrack(oldTrack, newTrack);
    }
}

export { ConnectionManager }
