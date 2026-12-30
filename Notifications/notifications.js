import { SvgPlus } from "../SvgPlus/4.js";

/**
 * Notifications are rendered as:
 *
 *  <notifications-list>
 *      <notification-slot state="closed|open">     <- collapses / expands (grid rows)
 *          <div>                                   <- clipping wrapper
 *              <notification-message role="...">  <- slides in / out (transform)
 *
 * All motion is done with CSS transitions (see styles.css). The JS only toggles
 * the `state` attribute and waits for the resulting transitions to finish.
 */

/** Wait for every running animation / transition on an element and its subtree. */
async function animationsFinished(el) {
    // Force a style recalc so newly started transitions are registered.
    void el.offsetHeight;
    const animations = el.getAnimations ? el.getAnimations({ subtree: true }) : [];
    await Promise.allSettled(animations.map(a => a.finished));
}

class Notification extends SvgPlus {
    constructor(message, type) {
        super("notification-message");
        this.message = message;
        this.notificationType = type;
    }

    set message(value) {
        this._message = value;
        this.innerHTML = value ?? "";
    }
    get message() { return this._message; }

    // NOTE: `role` is a native Element property (ARIA reflection) and cannot be
    // overridden by SvgPlus, so the visual style is stored in a `type` attribute.
    set notificationType(value) {
        if (value) this.setAttribute("type", value);
        else this.removeAttribute("type");
        // Proper ARIA role so screen readers announce the notification.
        this.setAttribute("role", value === "error" ? "alert" : "status");
    }
    get notificationType() { return this.getAttribute("type"); }
}


class NotificationSlot extends SvgPlus {
    constructor(message, role) {
        super("notification-slot");
        this.setAttribute("state", "closed");
        this.notification = this.createChild("div").createChild(Notification, {}, message, role);
    }

    /** Expand the slot and slide the notification in. */
    async open() {
        void this.offsetHeight; // commit the closed state before transitioning
        this.setAttribute("state", "open");
        await animationsFinished(this);
    }

    /** Slide the notification out, collapse the slot and remove it. Idempotent. */
    close() {
        if (!this._closing) {
            this._closing = (async () => {
                this.setAttribute("state", "closed");
                await animationsFinished(this);
                this.remove();
            })();
        }
        return this._closing;
    }

    get isClosing() { return !!this._closing; }
}


class NotificationHandle {
    #slot;

    constructor(slot) {
        this.#slot = slot;
    }

    set message(value) { this.#slot.notification.message = value; }
    get message() { return this.#slot.notification.message; }

    set role(value) { this.#slot.notification.notificationType = value; }
    get role() { return this.#slot.notification.notificationType; }

    /** True once close() has been called (by this handle or the list). */
    get isClosed() { return this.#slot.isClosing; }

    /**
     * Update the message and/or role in one call.
     * @param {string} [message]
     * @param {string} [role]
     */
    update(message, role) {
        if (message !== undefined) this.message = message;
        if (role !== undefined) this.role = role;
        return this;
    }

    /**
     * Close the notification. Safe to call multiple times.
     * @returns {Promise<void>} resolves once it has been removed from the DOM.
     */
    close() {
        return this.#slot.close();
    }

    /**
     * Close after a delay (ms) or once a promise settles.
     * @param {number|Promise} time
     */
    async closeAfter(time) {
        if (time instanceof Promise) {
            try { await time; } catch (e) {}
        } else if (typeof time === "number") {
            await new Promise(r => setTimeout(r, time));
        }
        return this.close();
    }
}


class NotificationsList extends SvgPlus {
    #event = null;
    constructor(el = "notifications-list") {
        super(el);
    }

    onconnected() {
        this.#event = e => {
            let handle =this.show(e.message, e.role, e.time);
            e.handle = handle;
        }
        window.addEventListener("notification", this.#event);
    }

    ondisconnected() {
        window.removeEventListener("notification", this.#event);
    }

    /**
     * Show a notification.
     * @param {string} message HTML content of the notification.
     * @param {string} [role] "success" | "warning" | "error" | ...
     * @param {number|Promise|null} [time=3000]
     *      number:  close after that many ms.
     *      Promise: close once the promise settles.
     *      null:    stay open until handle.close() is called.
     * @returns {NotificationHandle}
     */
    show(message = "", role = "", time) {
        const slot = new NotificationSlot(message, role);
        this.prepend(slot);
        slot.open();

        const handle = new NotificationHandle(slot);
        if (time !== null && time !== undefined && time !== false) {
            handle.closeAfter(time);
        }
        return handle;
    }

    /** Close all notifications. */
    async clear() {
        await Promise.all(this.slots.map(s => s.close()));
    }

    get slots() {
        return [...this.children].filter(c => c.tagName === "NOTIFICATION-SLOT");
    }

    static get usedStyleSheets() {
        return [import.meta.resolve("./styles.css")];
    }
}

/**
 * 
 * @param {string} msg 
 * @param {string} role 
 * @param {number | Promise} time 
 * @returns {NotificationHandle}
 */
function notify(msg, role, time) {
    const e = new CustomEvent("notification");
    e.message = msg;
    e.role = role;
    e.time = time;
    window.dispatchEvent(e);
    return e.handle
}

export { NotificationsList, NotificationHandle, notify };
