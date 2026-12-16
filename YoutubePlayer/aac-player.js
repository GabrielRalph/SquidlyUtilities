import { SvgPlus } from "../../SvgPlus/4.js";
import { AccessEvent } from "../access-buttons.js";
import { GridLayout } from "../GridLayout/grid-icons.js";
import { YouTubePlayer } from "./youtube.js";



/** Max difference (in seconds) between the local and a received time
 *  before the local player is seeked to match. */
const SEEK_THRESHOLD = 2;

/**
 * @typedef {Object} AACYouTubeState
 * @property {?string} video the url / id of the loaded video
 * @property {boolean} playing
 * @property {boolean} muted
 * @property {number} time the video time (s) when the state was last changed
 * @property {?string} id unique id of this state change
 */

class AACYouTubePlayer extends SvgPlus {
    #lastState = 0;

    /** @type {AACYouTubeState} */
    #state = {video: null, playing: false, muted: false, time: 0, id: null};

    /** ids of state changes made by this player, used to ignore them
     *  when they are echoed back from the session data. */
    #sentIDs = new Set();

    constructor(id) {
        super("aac-youtube-player");
        this.grid = this.createChild(GridLayout, {}, 4, 5)
        this.player = this.grid.add(new YouTubePlayer(id), [0,2], [0,4]);
        this.player.props = {
            styles: {
                "border": "calc(var(--grid-icon-border) / 2) solid #0000",
                "border-radius": "calc(var(--grid-icon-border-radius) + var(--grid-icon-border) / 2)",
                "overflow": "hidden"
            },
            events: {
                state: this.onStateChanged.bind(this)
            }
        }
        
        const b = {};
        [
            b.close,
            b.rewind,
            b.toggle,
            b.skip,
            b.speaker
        ] = this.grid.addGridIcons([
            {label: "close", symbol: "close", colorTheme: "action", events: {
                "access-click": (e) => this.close(e)
            }},
            {symbol: "rewind", colorTheme: "action", events: {
                "access-click": (e) => this.shift(-10, e)
            }},
            {symbol: "play", colorTheme: "action", events: {
                "access-click": (e) => this.togglePlayState(e)
            }},
            {symbol: "skip", colorTheme: "action", events: {
                "access-click": (e) => this.shift(10, e)
            }},
            {symbol: "speaker", colorTheme: "action", events: {
                "access-click": (e) => this.toggleMuteState(undefined, e)
            }},
        ], 3, 0)
        this.buttons = b;

    }

    close(e) {
        this.player.stopVideo();
        this.#state.playing = false;
        this.dispatchEvent(new AccessEvent("close", e))
    }

    async shift(delta, e) {
        const current = await this.player.getCurrentTime();
        const next = Math.max(0, current + delta);
        await this.player.seekTo(next, true);
        this.#commit(e, {time: next});
    }

    async togglePlayState(e) {
        const playing = this.#lastState != 1;
        await (playing ? this.player.playVideo() : this.player.pauseVideo());
        this.#commit(e, {playing, time: await this.player.getCurrentTime()});
    }

    async toggleMuteState(bool, e) {
        if (typeof bool !== "boolean") {
            bool = !(await this.player.isMuted());
        }
        await this.#setMuted(bool);
        this.#commit(e, {muted: bool, time: await this.player.getCurrentTime()});
    }

    async #setMuted(bool) {
        this.buttons.speaker.symbol = bool ? "speaker-off" : "speaker";
        await (bool ? this.player.mute() : this.player.unMute());
    }

    /** Updates the state after a user action and fires a "video-change"
     *  event so the state can be shared with the other user. */
    #commit(e, changes) {
        const id = crypto.randomUUID();
        this.#sentIDs.add(id);
        this.#state = {...this.#state, ...changes, id};
        this.dispatchEvent(new AccessEvent("video-change", e));
    }

    onStateChanged(e) {
        const state = e.data;
        this.buttons.toggle.symbol = state == 1 ? "pause" : "play";
        this.#lastState = state;
        // ended, no need to share as both players end at the same time
        if (state == 0) this.#state.playing = false;
    }

    async loadVideo(url) {
        const id = YouTubePlayer.getVideoId(url);
        const time = YouTubePlayer.getVideoStartTime(url);
        if (!id) throw new Error(`Not a YouTube URL: ${url}`);
        // set before loading so the state is correct straight away
        this.#state = {...this.#state, video: url, playing: true, time, id: null};
        await this.player.loadVideoById(id, time);
    }

    /**
     * Applies a state received from the other user. States for a different
     * video, or that this player made itself, are ignored.
     * @param {AACYouTubeState} state
     */
    async #applyState(state) {
        if (typeof state !== "object" || state === null) return;
        if (state.video !== this.#state.video) return;
        if (state.id == null || state.id === this.#state.id) return;
        // an older change of ours echoed back
        if (this.#sentIDs.has(state.id)) return;

        const {playing, muted, time} = state;
        this.#state = {...this.#state, playing: !!playing, muted: !!muted, time: time || 0, id: state.id};

        if (typeof muted === "boolean") await this.#setMuted(muted);

        if (typeof time === "number") {
            const current = await this.player.getCurrentTime();
            if (Math.abs(current - time) > SEEK_THRESHOLD) {
                await this.player.seekTo(time, true);
            }
        }

        if (playing && this.#lastState != 1) {
            await this.player.playVideo();
        } else if (!playing && this.#lastState == 1) {
            await this.player.pauseVideo();
        }
    }

    /** @param {AACYouTubeState} state */
    set state(state) {
        this.#applyState(state);
    }

    /** @return {AACYouTubeState} */
    get state() {
        return {...this.#state};
    }
}

export {AACYouTubePlayer}
