import { EventManager } from "../event-manager.js";
import { VideoInputNode, VideoOutputNode } from "./video-nodes.js";

class InputStream extends MediaStream {
    defaultAudioOptions = {
        noiseSuppression: true,
		echoCancellation: true,
		autoGainControl: true,
		sampleRate: 48000,
		channelCount: 1,
    }

    defaultVideoOptions = {
        width: { min: 320, ideal: 640, max: 1920 },
		height: { min: 240, ideal: 480, max: 1080 },
		frameRate: { ideal: 30, max: 30 },
		facingMode: "user",
    }

    constructor() {
        super();
    }

    set videoEnabled(value) { this.videoTrack && (this.videoTrack.enabled = value) }
    set audioEnabled(value) { this.audioTrack && (this.audioTrack.enabled = value) }

    get videoEnabled() { return this.videoTrack?.enabled || false }
    get audioEnabled() { return this.audioTrack?.enabled || false }

    get videoTrack() { return this.getVideoTracks()[0] ?? null; }
    get audioTrack() { return this.getAudioTracks()[0] ?? null; }

    get videoID() { return this.videoTrack?.getSettings()?.deviceId }
    get audioID() { return this.audioTrack?.getSettings()?.deviceId }


    async getVideo(deviceID, options = this.defaultVideoOptions) {
        try {
            const stream = await navigator.mediaDevices.getUserMedia({video: {deviceId: {exact: deviceID}, ...options}});
            const track = stream.getVideoTracks()[0]
            if (this.videoTrack) this.removeTrack(this.videoTrack)
            track.addEventListener('ended', () => {
                if (this.videoTrack === track) {
                    this.removeTrack(track)
                    this.dispatchEvent(new Event("update"))
                }
            })
            this.addTrack(track)
            this.dispatchEvent(new Event("update"))
        } catch(e) {

        }
    }

    async getAudio(deviceID, options = this.defaultAudioOptions) {
        try {
            const stream = await navigator.mediaDevices.getUserMedia({audio: {deviceId: {exact: deviceID}, ...options}});
            const track = stream.getAudioTracks()[0]
            if (this.audioTrack) this.removeTrack(this.audioTrack)
            track.addEventListener('ended', () => {
                if (this.audioTrack === track) {
                    this.removeTrack(track)
                    this.dispatchEvent(new Event("update"))
                }
            })
            this.addTrack(track)
            this.dispatchEvent(new Event("update"))
        } catch (e) {

        }
    }

    removeAudio() {
        if (this.audioTrack) this.removeTrack(this.audioTrack)
        this.dispatchEvent(new Event("update"))
    }

    removeVideo() {
        if (this.videoTrack) this.removeTrack(this.videoTrack)
        this.dispatchEvent(new Event("update"))
    }
}

class AudioSource {
    #output;
    #fader;
    #input;
    #ctx; 

    crossFadeTime = 0.02;

    /** @param {AudioContext} ctx */
    constructor(ctx) {
        this.#ctx = ctx;
        this.#output = ctx.createGain()
    }


    setTrack(track) {
        const t = this.#ctx.currentTime;
        const FADE = this.crossFadeTime;

        // fade out and drop the old source
        if (this.#input && this.#fader) {
            const oldNode = this.#input;
            const oldFade = this.#fader;

            oldFade.gain.setValueAtTime(1, t);
            oldFade.gain.linearRampToValueAtTime(0, t + FADE);

            setTimeout(() => { 
                oldNode.disconnect(); 
                oldFade.disconnect(); 
            }, FADE * 1000 + 50);
        }

        this.#input = null;
        this.#fader = null;

        if (track) {
            const node = this.#ctx.createMediaStreamSource(new MediaStream([track])); // one track, so no ambiguity
            const fader = this.#ctx.createGain();
            fader.gain.setValueAtTime(0, t);
            fader.gain.linearRampToValueAtTime(1, t + FADE);
            node.connect(fader).connect(this.#output);
            this.#input = node; 
            this.#fader = fader;
        }
    }

    get output() { return this.#output }
}

class StreamGraph extends EventManager {

    #inputStream = new InputStream()

    #audioInput;
    #audioOutput;

    #videoInput;
    #videoOutput;


    #outputStream;

    constructor(audioContext = new AudioContext()) {
        super()
        this.audioContext = audioContext;
        this.#audioInput = new AudioSource(audioContext);
        this.#audioOutput = audioContext.createMediaStreamDestination();


        this.#videoInput = new VideoInputNode();
        this.#inputStream.addEventListener("update", () => this.#updateInputs())
        this.#videoOutput = new VideoOutputNode();

        this.#outputStream = new MediaStream([
            this.audioOutputStream.getAudioTracks()[0],
            this.#videoOutput.track
        ]);
    }

    /**
     * Get input stream
     */
    get input() { return this.#inputStream }


    /**
     * Get audio only stream
     * @returns {MediaStream} audio only stream
     */
    get audioOutputStream() { return this.#audioOutput.stream }

    /**
     * Get video only stream
     * @returns {MediaStream} video only stream
     */
    get videoOutputStream() {return this.#videoOutput.stream }

    /** 
     * Get the combined audio and video output stream
     * @returns {MediaStream} combined stream
     */
    get output() { return this.#outputStream }


    /**
     * Get audio output node
     * @returns {MediaStreamAudioDestinationNode} audio output node
     */
    get audioOutput() { return this.#audioOutput }

    /**
     * Get audio input node
     * @returns {GainNode}
     */
    get audioInput() { return this.#audioInput.output }


    /**
     * Get video output node
     * @returns {VideoOutputNode}
     */
    get videoOutput() { return this.#videoOutput }

    /**
     * Get video input node
     * @returns {VideoInputNode}
     */
    get videoInput() { return this.#videoInput }


    #updateInputs() {
        this.#audioInput.setTrack(this.#inputStream.audioTrack)
        this.#videoInput.setTrack(this.#inputStream.videoTrack)
    }
}

export { StreamGraph, InputStream, AudioSource }