import { EventManager } from "../event-manager.js";

/**
 * Video nodes: a small, Web Audio–like graph for video.
 *
 *   VideoInputNode ──► VideoNode ──► VideoNode ──► VideoOutputNode
 *   (swaps tracks)      process(frame) → frame      (.track is stable)
 *
 * Frames are `VideoFrame`s. Frames are pushed from the input node down the chain.
 * Whoever holds a frame owns it and must either pass it on or close() it.
 * VideoNode.push does this for you: when process() returns a different frame (or
 * null), the input frame is closed automatically.
 *
 * The input node drops new frames while one is still moving through the chain, so a
 * slow node lowers the frame rate rather than adding latency.
 */

const DEFAULT_WIDTH = 640;
const DEFAULT_HEIGHT = 480;

/** @returns {number} a VideoFrame timestamp (microseconds) */
const now = () => Math.round(performance.now() * 1000);

/**
 * @param {number} width
 * @param {number} height
 * @returns {OffscreenCanvas|HTMLCanvasElement}
 */
function createCanvas(width, height) {
    if (typeof OffscreenCanvas !== "undefined") return new OffscreenCanvas(width, height);
    const canvas = document.createElement("canvas");
    canvas.width = width;
    canvas.height = height;
    return canvas;
}

/* -------------------------------------------------------------------------- */
/*                                 Base node                                  */
/* -------------------------------------------------------------------------- */

class VideoNode extends EventManager {
    /** @type {VideoNode|null} */
    #next = null;

    /** When true, frames pass through without calling process(). */
    bypass = false;

    /** @returns {VideoNode|null} the node this one feeds */
    get next() { return this.#next }

    /**
     * Connect this node's output to another node. Returns that node, so calls can be
     * chained: `input.connect(a).connect(b).connect(output)`.
     * Each node has one output. Connecting again replaces the previous connection.
     * @template {VideoNode} T
     * @param {T} node
     * @returns {T}
     */
    connect(node) {
        if (!(node instanceof VideoNode)) throw new TypeError("Can only connect to a VideoNode.");
        for (let n = node; n; n = n.next) {
            if (n === this) throw new Error("Connecting these nodes would create a cycle.");
        }
        this.#next = node;
        return node;
    }

    disconnect() { this.#next = null }

    /**
     * Override to transform a frame. You own `frame`. Either:
     *  - return it unchanged,
     *  - return a new VideoFrame (the input is closed for you), or
     *  - return null to drop it (the input is closed for you).
     * @param {VideoFrame} frame
     * @returns {VideoFrame|null|Promise<VideoFrame|null>}
     */
    process(frame) { return frame }

    /**
     * Run this node and pass the result on. Resolves once the frame has left the
     * chain (written to the output or dropped).
     * @param {VideoFrame} frame
     */
    async push(frame) {
        let out = frame;
        if (!this.bypass) {
            try {
                out = await this.process(frame);
            } catch (error) {
                // A broken effect should not stop the video: pass the frame through.
                this.dispatchValueEvent("error", error);
                out = frame;
            }
        }
        if (out !== frame) frame.close();
        if (!out) return;

        if (this.#next) await this.#next.push(out);
        else out.close();
    }

    /** Release any resources held by the node. */
    close() { this.disconnect() }
}

/**
 * Wire `nodes` in order, e.g. `connectChain(input, blur, output)`.
 * Nodes that are null or undefined are skipped, so an effect can be switched off by
 * passing null in its place.
 * @param {...(VideoNode|null|undefined)} nodes
 */
function connectChain(...nodes) {
    nodes = nodes.filter(Boolean);
    nodes.forEach(n => n.disconnect());
    for (let i = 0; i < nodes.length - 1; i++) nodes[i].connect(nodes[i + 1]);
}

/* -------------------------------------------------------------------------- */
/*                               Effect helpers                               */
/* -------------------------------------------------------------------------- */

/**
 * Base class for effects that draw with a 2D canvas. Override draw(ctx, frame).
 * The canvas is resized to match the frame.
 */
class CanvasNode extends VideoNode {
    #canvas = createCanvas(DEFAULT_WIDTH, DEFAULT_HEIGHT);
    #ctx = this.#canvas.getContext("2d");

    get canvas() { return this.#canvas }

    /**
     * @param {OffscreenCanvasRenderingContext2D|CanvasRenderingContext2D} ctx
     * @param {VideoFrame} frame
     */
    draw(ctx, frame) {
        ctx.drawImage(frame, 0, 0);
    }

    async process(frame) {
        const { displayWidth: w, displayHeight: h } = frame;
        if (this.#canvas.width !== w) this.#canvas.width = w;
        if (this.#canvas.height !== h) this.#canvas.height = h;

        this.#ctx.save();
        await this.draw(this.#ctx, frame);
        this.#ctx.restore();

        return new VideoFrame(this.#canvas, {
            timestamp: frame.timestamp,
            duration: frame.duration ?? undefined,
            alpha: "discard",
        });
    }
}

/** Example effect: turns the video black and white. (ctx.filter needs Safari 18+.) */
class GrayscaleNode extends CanvasNode {
    draw(ctx, frame) {
        ctx.filter = "grayscale(1)";
        ctx.drawImage(frame, 0, 0);
    }
}

/* -------------------------------------------------------------------------- */
/*                                Frame sources                               */
/* -------------------------------------------------------------------------- */
/* Each source calls onFrame(frame) with frames it hands over, until stop().   */

/** Chrome: read frames straight from the track. */
class ProcessorFrameSource {
    #reader;
    #stopped = false;

    /**
     * @param {MediaStreamTrack} track
     * @param {(frame: VideoFrame) => void} onFrame
     */
    constructor(track, onFrame) {
        const processor = new MediaStreamTrackProcessor({ track });
        this.#reader = processor.readable.getReader();
        this.#loop(onFrame);
    }

    async #loop(onFrame) {
        try {
            while (!this.#stopped) {
                const { value, done } = await this.#reader.read();
                if (done) break;
                if (this.#stopped) { value.close(); break; }
                onFrame(value);
            }
        } catch (e) { /* reader cancelled or the track ended */ }
    }

    stop() {
        this.#stopped = true;
        this.#reader.cancel().catch(() => {});
    }
}

/** Safari / Firefox: play the track in a hidden <video> and copy each new frame. */
class ElementFrameSource {
    #video = document.createElement("video");
    #onFrame;
    #stopped = false;
    #handle = null;
    #lastTime = -1;
    #useVFC = "requestVideoFrameCallback" in HTMLVideoElement.prototype;

    /**
     * @param {MediaStreamTrack} track
     * @param {(frame: VideoFrame) => void} onFrame
     */
    constructor(track, onFrame) {
        this.#onFrame = onFrame;
        const v = this.#video;
        v.muted = true;
        v.playsInline = true;
        v.srcObject = new MediaStream([track]);
        v.play().catch(() => {});
        this.#schedule();
    }

    #schedule() {
        if (this.#stopped) return;
        this.#handle = this.#useVFC
            ? this.#video.requestVideoFrameCallback(() => this.#tick())
            : requestAnimationFrame(() => this.#tick());
    }

    #tick() {
        if (this.#stopped) return;
        const v = this.#video;
        // Without requestVideoFrameCallback, skip animation frames with no new video frame.
        const isNew = this.#useVFC || v.currentTime !== this.#lastTime;
        if (isNew && v.readyState >= 2 && v.videoWidth > 0) {
            this.#lastTime = v.currentTime;
            try {
                this.#onFrame(new VideoFrame(v, { timestamp: now() }));
            } catch (e) { /* frame not ready yet */ }
        }
        this.#schedule();
    }

    stop() {
        this.#stopped = true;
        if (this.#handle !== null) {
            if (this.#useVFC) this.#video.cancelVideoFrameCallback(this.#handle);
            else cancelAnimationFrame(this.#handle);
        }
        this.#video.pause();
        this.#video.srcObject = null;
    }
}

/** No track: send black frames at a low rate so the remote side sees the camera is off. */
class IdleFrameSource {
    #interval = null;

    /**
     * @param {{width: number, height: number}} size
     * @param {number} fps frames per second. With 0, one black frame is sent and the
     *                     output then keeps showing it.
     * @param {(frame: VideoFrame) => void} onFrame
     */
    constructor(size, fps, onFrame) {
        const canvas = createCanvas(size.width, size.height);
        const ctx = canvas.getContext("2d");
        ctx.fillStyle = "black";
        ctx.fillRect(0, 0, size.width, size.height);

        const emit = () => onFrame(new VideoFrame(canvas, { timestamp: now(), alpha: "discard" }));
        emit();
        if (fps > 0) this.#interval = setInterval(emit, 1000 / fps);
    }

    stop() { clearInterval(this.#interval) }
}

/**
 * @param {MediaStreamTrack} track
 * @param {(frame: VideoFrame) => void} onFrame
 */
function createFrameSource(track, onFrame) {
    if (typeof MediaStreamTrackProcessor !== "undefined") return new ProcessorFrameSource(track, onFrame);
    return new ElementFrameSource(track, onFrame);
}

/* -------------------------------------------------------------------------- */
/*                                 Input node                                 */
/* -------------------------------------------------------------------------- */

/**
 * Start of the chain. setTrack() swaps the camera without the rest of the chain
 * noticing. With no track (or after the track ends) it sends black frames.
 */
class VideoInputNode extends VideoNode {
    /** @type {MediaStreamTrack|null} */
    #track = null;
    #source = null;
    #busy = false;
    #size = { width: DEFAULT_WIDTH, height: DEFAULT_HEIGHT };
    #onEnded = () => this.setTrack(null);

    /** Frames dropped because the chain was still busy with the last one. */
    droppedFrames = 0;
    /** Frames sent down the chain. */
    deliveredFrames = 0;

    /** Black frames per second while there is no track (0 sends one black frame, then stops). */
    idleFrameRate;

    /** @param {{idleFrameRate?: number}} [options] */
    constructor({ idleFrameRate = 1 } = {}) {
        super();
        this.idleFrameRate = idleFrameRate;
        this.#startIdle();
    }

    /** @returns {MediaStreamTrack|null} */
    get track() { return this.#track }

    /** @param {MediaStreamTrack|null} track a video track, or null for black frames */
    setTrack(track) {
        if (track === this.#track) return;
        if (track && track.kind !== "video") throw new TypeError("VideoInputNode needs a video track.");

        this.#track?.removeEventListener("ended", this.#onEnded);
        this.#source?.stop();
        this.#source = null;
        this.#track = null;

        if (track && track.readyState === "live") {
            this.#track = track;
            track.addEventListener("ended", this.#onEnded);
            this.#source = createFrameSource(track, f => this.#onFrame(f));
        } else {
            this.#startIdle();
        }
        this.dispatchValueEvent("trackchange", this.#track);
    }

    #startIdle() {
        this.#source = new IdleFrameSource(this.#size, this.idleFrameRate, f => this.#onFrame(f));
    }

    async #onFrame(frame) {
        if (this.#busy) {
            frame.close();
            this.droppedFrames++;
            return;
        }
        this.#busy = true;
        this.#size = { width: frame.displayWidth, height: frame.displayHeight };
        try {
            await this.push(frame);
            this.deliveredFrames++;
        } catch (error) {
            this.dispatchValueEvent("error", error);
        } finally {
            this.#busy = false;
        }
    }

    close() {
        this.#track?.removeEventListener("ended", this.#onEnded);
        this.#source?.stop();
        this.#source = null;
        this.#track = null;
        super.close();
    }
}

/* -------------------------------------------------------------------------- */
/*                              Output (sinks)                                */
/* -------------------------------------------------------------------------- */

/** Chrome (main thread): MediaStreamTrackGenerator. */
class GeneratorSink {
    #generator = new MediaStreamTrackGenerator({ kind: "video" });
    #writer = this.#generator.writable.getWriter();
    get track() { return this.#generator }
    async write(frame) { await this.#writer.write(frame) } // the generator closes the frame
    close() { this.#writer.close().catch(() => {}) }
}

/** Standard API, only available inside Workers for now. */
class VideoTrackGeneratorSink {
    #generator = new VideoTrackGenerator();
    #writer = this.#generator.writable.getWriter();
    get track() { return this.#generator.track }
    async write(frame) { await this.#writer.write(frame) }
    close() { this.#writer.close().catch(() => {}) }
}

/** Fallback for every browser: draw into a canvas and capture it. */
class CanvasSink {
    #canvas = document.createElement("canvas");
    #ctx = this.#canvas.getContext("2d");
    #track;

    constructor() {
        this.#canvas.width = DEFAULT_WIDTH;
        this.#canvas.height = DEFAULT_HEIGHT;
        this.#ctx.fillRect(0, 0, DEFAULT_WIDTH, DEFAULT_HEIGHT);
        // captureStream(0): only capture a frame when requestFrame() is called.
        this.#track = this.#canvas.captureStream(0).getVideoTracks()[0];
    }

    get track() { return this.#track }

    write(frame) {
        try {
            const { displayWidth: w, displayHeight: h } = frame;
            if (this.#canvas.width !== w) this.#canvas.width = w;
            if (this.#canvas.height !== h) this.#canvas.height = h;
            this.#ctx.drawImage(frame, 0, 0);
            this.#track.requestFrame?.();
        } finally {
            frame.close();
        }
    }

    close() { this.#track.stop() }
}

function createSink() {
    if (typeof MediaStreamTrackGenerator !== "undefined") return new GeneratorSink();
    if (typeof VideoTrackGenerator !== "undefined") return new VideoTrackGeneratorSink();
    return new CanvasSink();
}

/**
 * End of the chain. `track` / `stream` are created once and never change, so they
 * can go straight into a <video> or an RTCPeerConnection.
 */
class VideoOutputNode extends VideoNode {
    #sink = createSink();
    #stream = new MediaStream([this.#sink.track]);

    /** @returns {MediaStreamTrack} */
    get track() { return this.#sink.track }

    /** @returns {MediaStream} */
    get stream() { return this.#stream }

    connect() { throw new Error("VideoOutputNode is the end of the chain and cannot connect onwards.") }

    async push(frame) {
        try {
            await this.#sink.write(frame);
        } catch (error) {
            frame.close();
            this.dispatchValueEvent("error", error);
        }
    }

    close() {
        this.#sink.close();
        super.close();
    }
}

export {
    VideoNode,
    CanvasNode,
    GrayscaleNode,
    VideoInputNode,
    VideoOutputNode,
    connectChain,
}
