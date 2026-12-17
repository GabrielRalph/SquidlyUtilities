class ValueEvent extends Event {
    constructor(type, value, options) {
        super(type, options);
        this.value = value;
    }
}

/**
 * An EventTarget whose listeners can all be removed at once, and which can
 * pass plain values to listeners (see `on` and `dispatchValueEvent`).
 */
class EventManager extends EventTarget {
    #controller = new AbortController()

    /** Maps listeners added with `on` to the function that unwraps the event value.
     * There is one proxy per listener, so the same listener can be used for many types.
     * @type {WeakMap<Function, Function>} */
    #proxyMap = new WeakMap()

    /**
     * Dispatches an event, listeners added using `on` are passed the value directly.
     * @param {string} type
     * @param {any} value
     * @param {EventInit} [options]
     */
    dispatchValueEvent(type, value, options) {
        this.dispatchEvent(new ValueEvent(type, value, options));
    }

    /**
     * Adds a listener that is called with the event's value rather than the event.
     * Anything that is not a function is ignored.
     * @param {string} type
     * @param {(value: any) => void} listener
     * @param {AddEventListenerOptions|boolean} [options]
     */
    on(type, listener, options) {
        if (!(listener instanceof Function)) return;

        let proxy = this.#proxyMap.get(listener);
        if (!proxy) {
            proxy = (e) => listener(e.value);
            this.#proxyMap.set(listener, proxy);
        }
        this.addEventListener(type, proxy, options);
    }

    /** Removes a listener added with either `on` or `addEventListener` */
    removeEventListener(type, listener, options) {
        super.removeEventListener(type, listener, options);
        const proxy = this.#proxyMap.get(listener);
        if (proxy) super.removeEventListener(type, proxy, options);
    }

    addEventListener(type, listener, optionsOrUseCapture = false) {
        const options = (typeof optionsOrUseCapture == "object" && optionsOrUseCapture !== null)
            ? optionsOrUseCapture
            : {capture: !!optionsOrUseCapture};

        // The manager's signal takes the place of the caller's, so the caller's
        // signal (if there is one) is handled here.
        const {signal} = options;
        if (signal?.aborted) return;
        signal?.addEventListener("abort", () => {
            super.removeEventListener(type, listener, options);
        }, {once: true});

        super.addEventListener(type, listener, {...options, signal: this.#controller.signal});
    }

    removeAllListeners() {
        this.#controller.abort();
        this.#controller = new AbortController();
    }
}

export { EventManager }
