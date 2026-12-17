import { EventManager } from "../event-manager.js"

// How long to wait on the database before carrying on without a response
const DATABASE_TIMEOUT = 10000; // 10 seconds

function warn(message, error = "") {
    console.warn(`RTCSignaler: ${message}`, error);
}

/**
 * Exchanges descriptions, candidates and restart signals with the other peer
 * through the database.
 *
 * Events:
 *  - "description" {RTCSessionDescription}
 *  - "candidate" {RTCIceCandidate}
 *  - "restart" the other peer has created a new RTCPeerConnection
 */
export class RTCSignaler {
    /** @type {import("../../squidly-session.js").SessionDataFrame} */
    #fb = null;

    /** @type {EventManager} */
    #eventManager = new EventManager()

    /** Functions that remove each of the database listeners
     * @type {(() => void)[]} */
    #unsubscribers = [];

    /** @type {?Promise<void>} */
    #startingPromise = null;

    /** Ends the wait in `start`, if there is one
     * @type {?() => void} */
    #endWait = null;

    constructor(sdata) {
        this.#fb = sdata;
    }

    /**
     * Whether this peer is polite
     * (this assumes the dataframe is actually a session data frame)
     * @returns {boolean}
     */
    get isPolite(){ return !this.#fb.isHost; }

    /** @returns {string} name of the data frame used for signaling */
    get name(){ return this.#fb.getFirebaseName(); }

    /** @returns {("host"|"participant")} the other peer */
    get them(){ return this.#fb.them; }

    on(key, cb) { this.#eventManager.on(key, cb) }

    /** Removes all listeners, and cancels `start` if it is still in progress. */
    removeAllListeners(){
        this.#removeFirebaseListeners();
        this.#eventManager.removeAllListeners();
    }

    /**
     * Starts listening to the other peer. Calls made whilst starting share the
     * same promise.
     * @returns {Promise<void>} resolves once listening, when cancelled by
     *                          `removeAllListeners`, or after a timeout if the
     *                          database is unreachable. In the last case the listeners
     *                          stay in place and work once the database reconnects.
     */
    async start(){
        if (!this.#startingPromise) {
            const promise = this.#listen();
            this.#startingPromise = promise;
            const onSettled = () => {
                if (this.#startingPromise === promise) this.#startingPromise = null;
            };
            promise.then(onSettled, onSettled);
        }
        await this.#startingPromise;
    }

    /**
     * Tells the other peer that this peer has a new RTCPeerConnection.
     *
     * Any messages still in the database are to or from the previous connection,
     * so they are cleared first. Writes are applied in order, so nothing sent by
     * the other peer in response to the signal can be cleared.
     * @returns {Promise<void>}
     */
    async restart(){
        const {me, them} = this.#fb;
        this.#clear(`${me}/descriptions`);
        this.#clear(`${me}/candidates`);

        const clearAndSignal = async () => {
            await Promise.all([
                this.#clearEach(`${them}/descriptions`),
                this.#clearEach(`${them}/candidates`),
            ]);
            await this.#fb.set(`${me}/restart-connection`, Date.now());
        };

        // The database only responds when online. Writes are queued otherwise, so
        // there is no need to wait for it forever.
        let timeout;
        await Promise.race([
            clearAndSignal(),
            new Promise((resolve) => {
                timeout = setTimeout(() => {
                    warn("restart signal not acknowledged, continuing");
                    resolve();
                }, DATABASE_TIMEOUT);
            })
        ]).finally(() => clearTimeout(timeout));
    }

    /**
     * @param {RTCSessionDescription|RTCIceCandidate|null} value anything else is ignored, such as
     *                                                           the null end of candidates marker.
     */
    async send(value) {
        let key = "";
        if (value instanceof RTCSessionDescription) {
            key = "descriptions";
        } else if (value instanceof RTCIceCandidate) {
            key = "candidates";
        } else {
            return;
        }

        await this.#fb.pushSet(`${this.#fb.me}/${key}`, value.toJSON());
    }

    /** @returns {Promise<void>} */
    #listen(){
        this.#removeFirebaseListeners();

        const fb = this.#fb;
        this.#receive("description", `${fb.them}/descriptions`, (value) => new RTCSessionDescription(value));
        this.#receive("candidate", `${fb.them}/candidates`, (value) => new RTCIceCandidate(value));

        return new Promise((resolve) => {
            const timeout = setTimeout(() => {
                warn("no response from the database, continuing");
                this.#endWait?.();
            }, DATABASE_TIMEOUT);

            this.#endWait = () => {
                clearTimeout(timeout);
                this.#endWait = null;
                resolve();
            };

            // The first value is whatever was there before, only changes are signals.
            let isInitial = true;
            this.#unsubscribers.push(fb.onValue(`${fb.them}/restart-connection`, (time) => {
                if (isInitial) {
                    isInitial = false;
                    this.#endWait?.();
                } else if (time !== null) {
                    // null means the data was cleared, not that the peer restarted
                    this.#eventManager.dispatchValueEvent("restart", time);
                }
            }));
        });
    }

    /** Dispatches each message added at a path, and removes it from the database */
    #receive(key, path, parse){
        this.#unsubscribers.push(this.#fb.onChildAdded(path, (value, id) => {
            try {
                this.#eventManager.dispatchValueEvent(key, parse(value));
            } catch (e) {
                warn(`invalid ${key} received`, e);
            }
            this.#clear(`${path}/${id}`);
        }));
    }

    /** Clears the messages at a path one by one. The database rules only allow the
     * other peer's messages to be removed individually, not the path as a whole.
     * Resolves once the writes are queued, it does not wait for them to complete. */
    async #clearEach(path){
        try {
            const messages = await this.#fb.get(path);
            for (const id in messages) this.#clear(`${path}/${id}`);
        } catch (e) {
            warn(`failed to read ${path}`, e);
        }
    }

    #clear(path){
        this.#fb.set(path, null).catch((e) => warn(`failed to clear ${path}`, e));
    }

    #removeFirebaseListeners(){
        for (const unsubscribe of this.#unsubscribers) unsubscribe();
        this.#unsubscribers = [];
        this.#endWait?.();
        this.#startingPromise = null;
    }
}
