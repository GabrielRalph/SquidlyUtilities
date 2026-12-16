import { SvgPlus } from "../../SvgPlus/4.js";
const SOURCE_DOC = `
<!DOCTYPE html>
<html>
    <head>
        <style>
            #player {
                position: fixed;
                top: 0;
                left: 0;
                right: 0;
                bottom: 0;
                width: 100%;
                height: 100%;
            }
        </style>
    </head>
   
    <body>
        <div id="player"></div>

        <script>
            const send = m => parent.postMessage({ __yt: 1, ...m }, '*');

            var tag = document.createElement('script');
            tag.src = "https://www.youtube.com/iframe_api";
            var firstScriptTag = document.getElementsByTagName('script')[0];
            firstScriptTag.parentNode.insertBefore(tag, firstScriptTag);

            var player;
            function onYouTubeIframeAPIReady() {
                player = new YT.Player('player', {
                    height: '390',
                    width: '640',
                    playerVars: {
                        'playsinline': 1
                    },
                    events: {
                        onReady: () => send({ type: 'ready' }),
                        onStateChange: e => send({ type: 'state', data: e.data }),
                        onError: e => send({ type: 'error', data: e.data }),
                    },
                    $(VIDEO_ID)
                });
            }
            window.addEventListener('message', ({ data, source }) => {
                if (source === parent && data?.__yt) {
                    let result = null;
                    let error = null;
                    try {
                        result = player[data.method](...data.args);
                        // Many YT methods return the player itself (for chaining),
                        // which holds DOM refs and can't be posted. Drop anything uncloneable.
                        if (result === player) result = null;
                        else try { structuredClone(result); } catch { result = null; }
                    } catch (e) {
                        error = String(e);
                    }
                    send({ type: 'result', id: data.id, result, error });
                }
            });
        </script>
    </body>
</html>
`;

class YouTubePlayerBASE extends SvgPlus {
    #listeners = new AbortController();

    #frame = null; 

    #resolveReady = null;
    #ready = new Promise(r => this.#resolveReady = r)

    #pendingResults = new Map();

    constructor(videoID) {
        super("youtube-player");
        this.styles = {
             display: "block"
        }
        videoID = YouTubePlayerBASE.getVideoId(videoID)
        const videoKV = videoID ? `videoId: "${videoID}"` : "";
        this.#frame = this.createChild("iframe", {
            srcdoc: SOURCE_DOC.replace("$(VIDEO_ID)", videoKV).replace("\n", ""),
            styles: {
                width: "100%",
                height: "100%",
                border: "none",
                outline: "none"
            }
        });
        this.onconnect();
    }

    #onMessage({source, data}) {
        if (source === this.#frame.contentWindow && data?.__yt) {
            // console.log("message", source, data)
            switch (data.type) {
                case "loaded": {
                    this.#resolveReady(); 
                } break;
                case "ready": {
                    this.#resolveReady(); 
                } break;

                case "result": {
                    const pending = this.#pendingResults.get(data.id);
                    if (!pending) break;
                    this.#pendingResults.delete(data.id);
                    const [resolve, reject] = pending;
                    if (data.error) reject(data.error);
                    else resolve(data.result);
                } break;

                default: {
                    const e = new CustomEvent(data.type)
                    e.data = data.data;
                    this.dispatchEvent(e)
                } break;
            }
        }
    }

    onconnect() {
        this.#listeners = new AbortController();
        window.addEventListener(
            "message", 
            (e) => this.#onMessage(e),
            {signal: this.#listeners.signal}
        )
    }

    ondisconnect() {
        this.#listeners.abort();
        this.#listeners = null;
    }

    async call(method, ...args) {
        await this.#ready;
        return new Promise((resolve, reject) => {
            const id = crypto.randomUUID();
            this.#pendingResults.set(id, [resolve, reject]);
            this.#frame.contentWindow.postMessage({ __yt: 1, id, method, args }, '*');
        });
    };


    /**
    * Extracts the 11-character video ID from a YouTube URL
    * (watch?v=, youtu.be/, /embed/, /shorts/, /live/, /v/) or a bare ID.
    * @param {string} url
    * @returns {string|null}
    */
    static getVideoId(url){
        if (/^[\w-]{11}$/.test(url)) return url;
        try {
            const u = new URL(url);
            if (u.hostname.endsWith("youtu.be")) return u.pathname.slice(1, 12) || null;
            const v = u.searchParams.get("v");
            if (v) return v;
            const m = u.pathname.match(/\/(?:embed|shorts|live|v)\/([\w-]{11})/);
            return m ? m[1] : null;
        } catch {
            return null;
        }
    }

    /**
     * Extracts the start time, in seconds, from a YouTube URL. Reads the
     * "t" or "start" query parameter, or a "#t=" hash, in any of the forms
     * YouTube uses: "90", "90s", "1m30s", "1h2m3s" (or "1:30", "1:02:03").
     * @param {string} url
     * @returns {number} the start time in seconds, 0 if there is none
     */
    static getVideoStartTime(url) {
        let timeString = null;
        try {
            const u = new URL(url);
            const hash = new URLSearchParams(u.hash.slice(1));
            timeString = u.searchParams.get("t") ?? u.searchParams.get("start") ?? hash.get("t");
        } catch {}
        return YouTubePlayerBASE.parseTime(timeString);
    }

    /**
     * Parses a YouTube time string ("90", "90s", "1m30s", "1h2m3s",
     * "1:30" or "1:02:03") into seconds.
     * @param {?string} timeString
     * @returns {number} seconds, 0 if the string is not a valid time
     */
    static parseTime(timeString) {
        if (typeof timeString !== "string") return 0;
        const str = timeString.trim().toLowerCase();

        // plain seconds, e.g. "90" or "90.5"
        if (/^\d+(\.\d+)?$/.test(str)) return Number(str);

        // "1h2m3s", "1m30s", "90s" (each part optional, at least one present)
        const hms = str.match(/^(?:(\d+)h)?(?:(\d+)m)?(?:(\d+(?:\.\d+)?)s)?$/);
        if (hms && (hms[1] || hms[2] || hms[3])) {
            const [, h = 0, m = 0, s = 0] = hms;
            return Number(h) * 3600 + Number(m) * 60 + Number(s);
        }

        // "1:30" or "1:02:03"
        if (/^\d+(:\d{1,2}){1,2}$/.test(str)) {
            return str.split(":").reduce((total, part) => total * 60 + Number(part), 0);
        }

        return 0;
    }
}


/**
 * Drops trailing `undefined` arguments so optional parameters left out are not
 * sent to the player as explicit `undefined`.
 * @param {...any} args
 * @returns {any[]}
 */
function trimArgs(...args) {
    while (args.length && args[args.length - 1] === undefined) args.pop();
    return args;
}

/**
 * Player state, as returned by {@link YouTubePlayer#getPlayerState} and
 * carried in the `data` of the `state` event.
 *  - `-1` unstarted
 *  - `0` ended
 *  - `1` playing
 *  - `2` paused
 *  - `3` buffering
 *  - `5` video cued
 * @typedef {-1|0|1|2|3|5} PlayerState
 */

/**
 * Error code carried in the `data` of the `error` event.
 *  - `2` invalid parameter value (e.g. a video ID that is not 11 characters or has invalid characters)
 *  - `5` the content can't be played in an HTML5 player, or another HTML5 player error occurred
 *  - `100` video not found (removed or marked private)
 *  - `101` the owner does not allow embedded playback
 *  - `150` same as `101`
 *  - `153` the request has no HTTP Referer header or equivalent API client identification
 * @typedef {2|5|100|101|150|153} PlayerErrorCode
 */

/**
 * View properties of a 360° video.
 * @typedef {Object} SphericalProperties
 * @property {number} [yaw] Horizontal angle of the view in degrees, range [0, 360).
 * @property {number} [pitch] Vertical angle of the view in degrees, range [-90, 90].
 * @property {number} [roll] Clockwise/counterclockwise rotation of the view in degrees, range [-180, 180].
 * @property {number} [fov] Field of view in degrees along the longer edge of the viewport, range [30, 120]. Default 100.
 * @property {boolean} [enableOrientationSensor] (set only) On supported mobile devices, whether device
 *   orientation controls yaw, pitch and roll. Default `true`.
 */

/**
 * Object-syntax arguments for loading or cueing a single video by ID.
 * @typedef {Object} VideoByIdOptions
 * @property {string} videoId YouTube video ID of the video to play.
 * @property {number} [startSeconds] Time, in seconds, from which the video should start playing.
 * @property {number} [endSeconds] Time, in seconds, at which the video should stop playing.
 */

/**
 * Object-syntax arguments for loading or cueing a single video by URL.
 * @typedef {Object} VideoByUrlOptions
 * @property {string} mediaContentUrl Fully qualified YouTube player URL, in the form
 *   `http://www.youtube.com/v/VIDEO_ID?version=3`.
 * @property {number} [startSeconds] Time, in seconds, from which the video should start playing.
 * @property {number} [endSeconds] Time, in seconds, at which the video should stop playing.
 */

/**
 * Object-syntax arguments for loading or cueing a playlist.
 * @typedef {Object} PlaylistOptions
 * @property {string|string[]} list A playlist ID, an array of video IDs, or (with `listType: "user_uploads"`)
 *   the user whose uploaded videos to list.
 * @property {"playlist"|"user_uploads"} [listType="playlist"] The kind of results being retrieved.
 *   (`"search"` is deprecated and no longer supported.)
 * @property {number} [index=0] Zero-based index of the first video in the list to play.
 * @property {number} [startSeconds] Time, in seconds, from which the first video should start playing.
 */

/**
 * Wraps the YouTube IFrame Player API. Every method forwards to the player
 * inside the iframe and resolves once the player has answered.
 * @see https://developers.google.com/youtube/iframe_api_reference
 */
class YouTubePlayer extends YouTubePlayerBASE {

    // ───────────────────────── Queueing functions ─────────────────────────

    /**
     * Loads the video's thumbnail and prepares the player to play it. The
     * player does not request the video until {@link playVideo} or
     * {@link seekTo} is called. Fires a `state` event with `5` (video cued)
     * once the video is ready.
     * @param {string|VideoByIdOptions} videoId YouTube video ID, or an options object.
     * @param {number} [startSeconds] Time, in seconds, from which the video should start when
     *   `playVideo()` is called. A later `seekTo()` overrides it.
     * @returns {Promise<void>}
     */
    cueVideoById(videoId, startSeconds) {
        return this.call("cueVideoById", ...trimArgs(videoId, startSeconds));
    }

    /**
     * Loads and plays the specified video.
     * @param {string|VideoByIdOptions} videoId YouTube video ID, or an options object.
     * @param {number} [startSeconds] Time, in seconds, to start from (the closest keyframe to it).
     * @returns {Promise<void>}
     */
    loadVideoById(videoId, startSeconds) {
        return this.call("loadVideoById", ...trimArgs(videoId, startSeconds));
    }

    /**
     * Loads the video at the given player URL and prepares it to play, like
     * {@link cueVideoById}. Fires a `state` event with `5` (video cued).
     * @param {string|VideoByUrlOptions} mediaContentUrl Fully qualified YouTube player URL
     *   (`http://www.youtube.com/v/VIDEO_ID?version=3`), or an options object.
     * @param {number} [startSeconds] Time, in seconds, from which the video should start when
     *   `playVideo()` is called.
     * @returns {Promise<void>}
     */
    cueVideoByUrl(mediaContentUrl, startSeconds) {
        return this.call("cueVideoByUrl", ...trimArgs(mediaContentUrl, startSeconds));
    }

    /**
     * Loads and plays the video at the given player URL.
     * @param {string|VideoByUrlOptions} mediaContentUrl Fully qualified YouTube player URL
     *   (`http://www.youtube.com/v/VIDEO_ID?version=3`), or an options object.
     * @param {number} [startSeconds] Time, in seconds, to start from (the closest keyframe to it).
     * @returns {Promise<void>}
     */
    loadVideoByUrl(mediaContentUrl, startSeconds) {
        return this.call("loadVideoByUrl", ...trimArgs(mediaContentUrl, startSeconds));
    }

    /**
     * Queues the playlist. When it is cued and ready to play, fires a `state`
     * event with `5` (video cued).
     * @param {string|string[]|PlaylistOptions} playlist An array of video IDs (a single
     *   video ID string is also accepted), or an options object.
     * @param {number} [index=0] Zero-based index of the first video to play.
     * @param {number} [startSeconds] Time, in seconds, from which the first video should start
     *   when `playVideo()` is called.
     * @returns {Promise<void>}
     */
    cuePlaylist(playlist, index, startSeconds) {
        return this.call("cuePlaylist", ...trimArgs(playlist, index, startSeconds));
    }

    /**
     * Loads the playlist and plays it.
     * @param {string|string[]|PlaylistOptions} playlist An array of video IDs (a single
     *   video ID string is also accepted), or an options object.
     * @param {number} [index=0] Zero-based index of the first video to play.
     * @param {number} [startSeconds] Time, in seconds, from which the first video should start.
     * @returns {Promise<void>}
     */
    loadPlaylist(playlist, index, startSeconds) {
        return this.call("loadPlaylist", ...trimArgs(playlist, index, startSeconds));
    }

    // ───────────────────────── Playback controls ─────────────────────────

    /**
     * Plays the currently cued or loaded video. The player state becomes `1`
     * (playing).
     * @returns {Promise<void>}
     */
    playVideo() {
        return this.call("playVideo");
    }

    /**
     * Pauses the playing video. The player state becomes `2` (paused), unless
     * it was `0` (ended), in which case it does not change.
     * @returns {Promise<void>}
     */
    pauseVideo() {
        return this.call("pauseVideo");
    }

    /**
     * Stops and cancels loading of the current video. Use rarely, e.g. when the
     * user won't watch more video in this player; to pause, use
     * {@link pauseVideo}. Afterwards the state may be ended (`0`), paused (`2`),
     * cued (`5`) or unstarted (`-1`).
     * @returns {Promise<void>}
     */
    stopVideo() {
        return this.call("stopVideo");
    }

    /**
     * Seeks to the given time. A paused player stays paused; from any other
     * state the video plays. Seeks to the closest keyframe before that time
     * unless that part of the video is already downloaded.
     * @param {number} seconds Time, in seconds, to seek to.
     * @param {boolean} allowSeekAhead Whether the player may make a new request to the server if
     *   `seconds` is outside the buffered data. Use `false` while the user drags a progress bar
     *   and `true` when they release it.
     * @returns {Promise<void>}
     */
    seekTo(seconds, allowSeekAhead) {
        return this.call("seekTo", seconds, allowSeekAhead);
    }


    // ───────────────────────── 360° videos ─────────────────────────

    /**
     * Gets the properties describing the viewer's current perspective of a 360°
     * video. Resolves to an empty object if the video is not 360° or the device
     * is unsupported. On supported mobile devices with the orientation sensor
     * enabled, only `fov` is accurate (the others are `0`).
     * @returns {Promise<SphericalProperties>}
     */
    getSphericalProperties() {
        return this.call("getSphericalProperties");
    }

    /**
     * Sets the view of a 360° video. Properties not given keep their current
     * values; unknown properties are ignored. Has no effect on non-360° videos.
     * @param {SphericalProperties} properties The view properties to update.
     * @returns {Promise<void>}
     */
    setSphericalProperties(properties) {
        return this.call("setSphericalProperties", properties);
    }

    // ───────────────────────── Playlist playback ─────────────────────────

    /**
     * Plays the next video in the playlist. On the last video it loops to the
     * first if looping is on ({@link setLoop}); otherwise playback ends.
     * @returns {Promise<void>}
     */
    nextVideo() {
        return this.call("nextVideo");
    }

    /**
     * Plays the previous video in the playlist. On the first video it loops to
     * the last if looping is on; otherwise it restarts the first video.
     * @returns {Promise<void>}
     */
    previousVideo() {
        return this.call("previousVideo");
    }

    /**
     * Plays the playlist video at the given index. If the playlist is shuffled,
     * the index refers to the shuffled order.
     * @param {number} index Zero-based index of the video to play.
     * @returns {Promise<void>}
     */
    playVideoAt(index) {
        return this.call("playVideoAt", index);
    }

    /**
     * Sets whether the playlist plays continuously, restarting from the first
     * video after the last. Default `false`. The setting persists when another
     * playlist is loaded or cued.
     * @param {boolean} loopPlaylists `true` to loop, `false` to stop after the last video.
     * @returns {Promise<void>}
     */
    setLoop(loopPlaylists) {
        return this.call("setLoop", loopPlaylists);
    }

    /**
     * Shuffles the playlist, or restores the original order. Calling it with
     * `true` while already shuffled reshuffles. Does not persist when another
     * playlist is loaded or cued.
     * @param {boolean} shufflePlaylist `true` to shuffle, `false` to restore the original order.
     * @returns {Promise<void>}
     */
    setShuffle(shufflePlaylist) {
        return this.call("setShuffle", shufflePlaylist);
    }

    // ───────────────────────── Volume ─────────────────────────

    /**
     * Mutes the player.
     * @returns {Promise<void>}
     */
    mute() {
        return this.call("mute");
    }

    /**
     * Unmutes the player.
     * @returns {Promise<void>}
     */
    unMute() {
        return this.call("unMute");
    }

    /**
     * @returns {Promise<boolean>} `true` if the player is muted, `false` otherwise.
     */
    isMuted() {
        return this.call("isMuted");
    }

    /**
     * Sets the volume.
     * @param {number} volume An integer between 0 and 100.
     * @returns {Promise<void>}
     */
    setVolume(volume) {
        return this.call("setVolume", volume);
    }

    /**
     * Gets the player's volume. Returns the volume even while muted.
     * @returns {Promise<number>} An integer between 0 and 100.
     */
    getVolume() {
        return this.call("getVolume");
    }

    // ───────────────────────── Player size ─────────────────────────

    /**
     * Sets the size, in pixels, of the player's iframe.
     * @param {number} width Width in pixels.
     * @param {number} height Height in pixels.
     * @returns {Promise<Object>}
     */
    setSize(width, height) {
        return this.call("setSize", width, height);
    }

    // ───────────────────────── Playback rate ─────────────────────────

    /**
     * Gets the playback rate of the current video. The default is `1` (normal
     * speed); other values include `0.25`, `0.5`, `1.5` and `2`.
     * @returns {Promise<number>}
     */
    getPlaybackRate() {
        return this.call("getPlaybackRate");
    }

    /**
     * Suggests a playback rate for the current video. The rate is not
     * guaranteed to change; unsupported values are rounded toward `1`. The rate
     * only applies to the current video and resets to `1` when a video is cued
     * or loaded.
     * @param {number} suggestedRate The desired playback rate.
     * @returns {Promise<void>}
     */
    setPlaybackRate(suggestedRate) {
        return this.call("setPlaybackRate", suggestedRate);
    }

    /**
     * Gets the playback rates the current video supports, in ascending order.
     * Always contains at least `1`.
     * @returns {Promise<number[]>}
     */
    getAvailablePlaybackRates() {
        return this.call("getAvailablePlaybackRates");
    }

    // ───────────────────────── Playback status ─────────────────────────

    /**
     * Gets the fraction of the video the player has buffered.
     * @returns {Promise<number>} A number between 0 and 1.
     */
    getVideoLoadedFraction() {
        return this.call("getVideoLoadedFraction");
    }

    /**
     * Gets the state of the player.
     * @returns {Promise<PlayerState>}
     */
    getPlayerState() {
        return this.call("getPlayerState");
    }

    /**
     * Gets the time elapsed since the video started playing.
     * @returns {Promise<number>} Elapsed time in seconds.
     */
    getCurrentTime() {
        return this.call("getCurrentTime");
    }

    /**
     * @deprecated Since October 31, 2012. Always returns `0`.
     * @returns {Promise<number>}
     */
    getVideoStartBytes() {
        return this.call("getVideoStartBytes");
    }

    /**
     * @deprecated Since July 18, 2012. Use {@link getVideoLoadedFraction} instead.
     * @returns {Promise<number>} An approximate value between 0 and 1000.
     */
    getVideoBytesLoaded() {
        return this.call("getVideoBytesLoaded");
    }

    /**
     * @deprecated Since July 18, 2012. Use {@link getVideoLoadedFraction} instead.
     * @returns {Promise<number>} Always `1000`.
     */
    getVideoBytesTotal() {
        return this.call("getVideoBytesTotal");
    }

    // ───────────────────────── Video information ─────────────────────────

    /**
     * Gets the duration of the playing video. Returns `0` until the video's
     * metadata has loaded (normally just after playback starts). For a live
     * stream, returns the time elapsed since the stream started.
     * @returns {Promise<number>} Duration in seconds.
     */
    getDuration() {
        return this.call("getDuration");
    }

    /**
     * Gets the YouTube.com URL of the loaded or playing video.
     * @returns {Promise<string>}
     */
    getVideoUrl() {
        return this.call("getVideoUrl");
    }

    /**
     * Gets the embed code of the loaded or playing video.
     * @returns {Promise<string>}
     */
    getVideoEmbedCode() {
        return this.call("getVideoEmbedCode");
    }

    // ───────────────────────── Playlist information ─────────────────────────

    /**
     * Gets the video IDs in the playlist, in their current order (the shuffled
     * order if the playlist is shuffled).
     * @returns {Promise<string[]>}
     */
    getPlaylist() {
        return this.call("getPlaylist");
    }

    /**
     * Gets the index of the playlist video that is playing (in shuffled order if
     * the playlist is shuffled).
     * @returns {Promise<number>} Zero-based index.
     */
    getPlaylistIndex() {
        return this.call("getPlaylistIndex");
    }

    // ───────────────────────── Module options ─────────────────────────

    /**
     * Lists the modules that have options you can set, or, given a module, the
     * options it supports.
     * @param {string} [module] A module name, e.g. `"captions"`.
     * @returns {Promise<string[]>}
     */
    getOptions(module) {
        return this.call("getOptions", ...trimArgs(module));
    }

    /**
     * Gets the value of a module option.
     * @param {string} module Module name, e.g. `"captions"`.
     * @param {string} option Option name, e.g. `"fontSize"`.
     * @returns {Promise<any>}
     */
    getOption(module, option) {
        return this.call("getOption", module, option);
    }

    /**
     * Sets the value of a module option. Supported `captions` options:
     * `fontSize` (-1 to 3, default 0) and `reload` (`true` reloads the caption data).
     * @param {string} module Module name, e.g. `"captions"`.
     * @param {string} option Option name, e.g. `"fontSize"`.
     * @param {any} value The new value.
     * @returns {Promise<void>}
     */
    setOption(module, option, value) {
        return this.call("setOption", module, option, value);
    }
}

export {YouTubePlayer}