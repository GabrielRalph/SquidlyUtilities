import { OBBoard, OBButton, OBImage } from "../OpenBoard/openboard.js";
import { GridCard, GridIcon, GridLayout } from "../GridLayout/grid-icons.js";
import { SvgPlus } from "../SvgPlus/4.js";
import { ShadowElement } from "../SvgPlus/shadow-element.js"
import { AccessTextarea } from "../Textarea/textarea.js";

import { Debugger } from "../debugger.js";
import { delay } from "../shared.js";
import { AccessEvent } from "../access-buttons.js";
import { loadUtterances, speak } from "../text2speach-proxy.js";
import { AACYouTubePlayer } from "../YoutubePlayer/aac-player.js";

const debug = new Debugger(
    "AACBoard",
    "background: #b43113; color: white; padding: 5px; border-radius: 5px;"
);

/** @type {Set<HTMLAudioElement>} */
const SOUNDS_PLAYING = new Set()

/** @type {Object<string, HTMLAudioElement>} */
const SOUND_CACHE = { }
function loadSound(url) {
    const audio =  new Audio(url);
    audio.loop = false;
    audio.load();
    SOUND_CACHE[url] = audio;
}
async function playSound(url) {
    if (!(url in SOUND_CACHE)) loadSound(url);
    const audio = SOUND_CACHE[url];
    SOUNDS_PLAYING.add(audio);

    audio.currentTime = 0;
    await new Promise(r => {
        audio.addEventListener("ended", r, {once: true})
        audio.play()
    })

    SOUNDS_PLAYING.delete(audio);
}
function stopPlayingSounds() {
    for (let audio of SOUNDS_PLAYING) {
        audio.currentTime = audio.duration;
    }
}

class AACClick extends AccessEvent {
    /** @type {OBButton} */
    button = null;

    /** @type {AACButton} */
    element = null
    
    constructor(e, button, element) {
        super("aac-click", e, {
            bubbles: true,
        });
        this.button = button;
        this.element = element;
    }
}

class AACChange extends AccessEvent {
    constructor(e, changes) {
        super("change", e, {
            bubbles: true,
        });
        this.changes = changes;
    }
}

class AACInsert extends AccessEvent {
    constructor(e, text) {
        super("insert", e, {
            bubbles: true,
        });
        this.text = text;
        this.button = e.button;
    }
}

/**
 * @typedef {HTMLElementEventMap & {
 *   "aac-click": AACClick
 * }} AACGridEventMap
 */

/**
 * @typedef {HTMLElementEventMap & {
 *   "aac-click": AACClick,
 *   "change": AACChange,
 *   "insert": AACInsert
 * }} AACBoardEventMap
 */

class AACButton extends GridIcon {
    /** @type {OBButton} */
    #button = null;

    /** @type {OBBoard} The board used to look up the button's image. */
    #board = null;

    /** @type {Object<string, string>} The css variables set from the button's color theme. */
    #themeStyles = {};

    /**
     * @param {string} button_id
     * @param  {OBBoard} board
     * @param {string} group
     */
    constructor(button_id, board, group) {
        const button = board.getButtonByID(button_id);
        super({
            type: AACButton.getCardType(button),
            colorTheme: "white",
            events: {
                "access-click": (e) => this.dispatchEvent(new AACClick(e, this.button, this))
            },
        }, group);

        this.update(button, board);
    }

    /**
     * Updates this element to display a button from the given board.
     * @param {OBButton} button
     * @param {OBBoard} board
     */
    update(button, board) {
        this.#board = board;
        this.button = button;
    }

    /**
     * Updates the element to match the button, only touching the DOM where
     * the displayed value differs. The button may be the same instance as
     * the current one, as the editor mutates its buttons in place, so changes
     * are found by comparing with what is displayed and not the old button.
     * @param {OBButton} button
     */
    set button(button) {
        this.#button = button;

        const image = this.#board.getImageByID(button.image_id);
        this.symbol = image ? image.resolvedURL : null;

        const label = button.label || "";
        if (this.displayValue !== label) this.displayValue = label;

        // Changing the type redraws the card
        const cardType = AACButton.getCardType(button);
        if (this.type !== cardType) this.type = cardType;

        const colorTheme = this.getButtonColorTheme(button);
        if (this.colorTheme !== colorTheme) this.colorTheme = colorTheme;

        const fontSize = button.font_size || "medium";
        this.#setOptionalAttribute("font-size", fontSize === "medium" ? null : fontSize);
        this.#setOptionalAttribute("label-at-bottom", button.label_at_bottom || null);
        this.toggleAttribute("bold", !!button.bold);
        this.toggleAttribute("italic", !!button.italic);

        // Start with the old theme's variables set to null, so
        // that any missing from the new theme are removed.
        const themeStyles = Object.fromEntries(
            Object.entries(button.colorTheme)
                .map(([k, v]) => [`--${k}`, v])
        );
        const removed = Object.fromEntries(
            Object.keys(this.#themeStyles).map(k => [k, null])
        );
        this.styles = {
            ...removed,
            ...themeStyles,
            "--symbol-aspect-ratio": image ? (image.width || 1) / (image.height || 1) : null,
        };
        this.#themeStyles = themeStyles;

        // Load custom sounds if any
        for (let action of button.allActions) {
            if (action.mode === "custom_audio" && action.value && !(action.value[0] in SOUND_CACHE)) {
                loadSound(action.value[0])
            }
        }
    }

    /** @returns {OBButton} */
    get button() {
        return this.#button
    }

    /**
     * Sets an attribute only if its value differs, or removes it if the value is null.
     * @param {string} name
     * @param {?(string|boolean)} value
     */
    #setOptionalAttribute(name, value) {
        if (value === null) {
            this.removeAttribute(name);
        } else if (this.getAttribute(name) !== String(value)) {
            this.setAttribute(name, value);
        }
    }

    /**
     * The name of the color theme to use for a button, can be overridden by
     * extending classes. Note this is called from the AACButton constructor.
     * @param {OBButton} button
     * @returns {string}
     */
    getButtonColorTheme(button) { return "white"; }

    /**
     * @param {OBButton} button
     * @returns {string}
     */
    static getCardType(button) {
        return button.card_type || (button.load_board ? "folder" : "plain");
    }
}

/**
 * @fires AACClick
 */
class AACGrid extends GridLayout {
    #board = null;

    /**
     * @param {OBBoard} board
     */
    constructor() {
        super(1,1);
        this.toggleAttribute("aac", true);
        this.toggleAttribute("scale-font", true);
    }

    /**
     * @template {keyof AACGridEventMap} K
     * @param {K} type
     * @param {(this: AACGrid, ev: AACGridEventMap[K]) => any} listener
     * @param {boolean | AddEventListenerOptions} [options]
     */
    addEventListener(type, listener, options) {
        EventTarget.prototype.addEventListener.call(this, type, listener, options);
    }


    /**
     * @param {OBBoard} board
     * @returns {new (button_id: string, group: string) => AACButton}
     */
    getAACButtonClass(board) {
        class B extends AACButton {
            constructor(button_id, group) { super(button_id, board, group); }
        }
        return B;
    }

    /**
     * The access group for the buttons starting in a given row.
     * @param {number} row
     * @returns {string}
     */
    getButtonGroup(row) { return "aac-" + row; }


    /**
     * @override
     */
    onBoardSet() { }


    /**
     * @param {OBBoard} board
     */
    set board(board) {
        this.updateBoard(board);
    }


    /**
     * Sets the board by removing all the buttons and creating them again.
     * @param {OBBoard} board
     */
    setBoard(board) {
        this.innerHTML = "";
        if (board instanceof OBBoard) {
            const {columns, rows} = board.grid;
            this.size = [rows, columns];
            const buttonLocations = board.getButtonLocations().filter(b => b.buttonID !== null);
            const bClass = this.getAACButtonClass(board);
            for (let {rowRange, colRange, buttonID} of buttonLocations) {
                const element = new bClass(buttonID, this.getButtonGroup(rowRange[0]));
                element.order = colRange[0];
                this.add(element, rowRange, colRange)
            }
            this.#board = board;
        } else {
            this.size = [1, 1];
        }
        this.onBoardSet(board);
    }


    /**
     * Has the same result as setBoard, but reuses the elements of buttons that
     * are already in the grid (matched by button ID). Elements that are reused
     * stay attached to the DOM unless their order has changed.
     * @param {OBBoard} board
     */
    updateBoard(board) {
        if (!(board instanceof OBBoard)) {
            this.setBoard(board);
            return;
        }

        const {columns, rows} = board.grid;
        const [oldRows, oldColumns] = this.size;
        const resized = rows !== oldRows || columns !== oldColumns;
        if (resized) this.size = [rows, columns];

        // An ID has multiple elements if it's in separate parts of the grid
        const existing = new Map();
        for (const child of this.children) {
            if (SvgPlus.is(child, AACButton)) {
                const id = String(child.button.id);
                if (!existing.has(id)) existing.set(id, []);
                existing.get(id).push(child);
            }
        }

        const locations = board.getButtonLocations()
            .filter(b => b.buttonID !== null)
            .map(loc => ({...loc, element: existing.get(String(loc.buttonID))?.shift()}));

        // Remove the elements that are no longer used, before ordering
        // the others so that those following don't need to be moved.
        for (const unused of existing.values()) {
            unused.forEach(element => element.remove());
        }

        const bClass = this.getAACButtonClass(board);
        let next = this.firstElementChild;
        for (let {rowRange, colRange, buttonID, element} of locations) {
            const group = this.getButtonGroup(rowRange[0]);
            if (element) {
                element.update(board.getButtonByID(buttonID), board);
                if (element.group !== group) element.group = group;
            } else {
                element = new bClass(buttonID, group);
            }
            if (element.order !== colRange[0]) element.order = colRange[0];
            this.setItemPosition(element, rowRange, colRange);

            // Skip over an element that is out of place,
            // it is moved once its own location is reached.
            if (next && next !== element && next.nextElementSibling === element) {
                next = element;
            }

            if (next === element) {
                next = next.nextElementSibling;
            } else {
                this.insertBefore(element, next);
            }
        }

        // The border radius of the cards depends on the number of rows
        if (resized) window.requestAnimationFrame(() => this.forceResize());

        this.#board = board;
        this.onBoardSet(board);
    }

    same(board) {
        return this.#board && this.#board.same(board);
    }
}

class AACBoard extends ShadowElement {
    keepCornerFree = false;
    showSearchButton = true;

    #history = [];
    #renderedBoardID = null;
    #boardCache = {};

    #openYouTubeLink = null;


    /** @type {GridLayout} */
    #rootGrid = null;

    /** @type {GridLayout} */
    #controlsGrid = null;

    #closeButton = null;
    #backspaceButton = null;
    #searchButton = null;

    /** @type {AccessTextarea} */
    #textArea = null;

    #textAreaCard = null;

    #board = null;
    #holdBoard = null;
    #manager = null;
    constructor(el) {
        super(el, "aac-board-contents");

        const rg = this.createChild(GridLayout, {
            events: {"aac-click":  this.#onButtonClick.bind(this)},
        }, 2, 1);

        // Override the getBorderStyle method for the root grid.
        rg.getBorderStyle = () => {
            let rows = Math.max(rg.desiredRows || rg.size[0], rg.minRowsForBorderRadius)
            let desiredBR = (rg.clientHeight / rows) * rg.borderRadiusToCellHeightRatio;
            let width = rg.clientWidth;
            let borderWidth = Math.min(Math.max(2, Math.ceil(rg.clientWidth / 225)), 4);
            let cellWidth = (width - (rg.topCols - 1) * 2 * borderWidth) / rg.topCols;
            desiredBR = Math.min(desiredBR, cellWidth / 2);
            return [
                desiredBR,
                borderWidth
            ]
        }
        this.#rootGrid = rg;

        this.#controlsGrid = new GridLayout(1, 5);
        this.#closeButton = this.#controlsGrid.addGridIcon({
            symbol: "home",
            colorTheme: "action",
            events: {"access-click": () => this.gotoBoard(this.#manager.rootBoardID)},
            accessGroup: "apps",
        });

        this.#closeButton.toggleAttribute("hide-for-squidly", true);
       
        this.#backspaceButton = this.#controlsGrid.addGridIcon({
            symbol: "backspace",
            colorTheme: "action",
            events: {"access-click": (e) => this.#ACTION_SET.delete_word.call(this, e)},
            accessGroup: "apps",
        });

        this.#searchButton = this.#controlsGrid.addGridIcon({
            colorTheme: "action",
            symbol: "search",
        })
    
        this.#textAreaCard = this.#controlsGrid.createChild(GridCard, {
            events: {"access-click": (e) => this.#ACTION_SET.speak.call(this, e)}
        }, "access-button", "plain", "textarea");
        this.#textArea = this.#textAreaCard.content.createChild(AccessTextarea, {});

        this.youtubePlayer = this.createChild(AACYouTubePlayer, {
            events: {
                "close": (e) => {
                    e.waitFor(this.closeYouTube())
                    this.#onStateChange(e, "videoPlayer")
                }
            }
        });
    }

    async closeYouTube() {
        this.#openYouTubeLink = null;
        this.youtubePlayer.toggleAttribute("open", false)
        await delay(500)
    }

    async openYouTube(id) {
        this.#openYouTubeLink = id;
        this.youtubePlayer.loadVideo(id);
        this.youtubePlayer.toggleAttribute("open", true)
        await delay(500);
    }

    /**
     * @template {keyof AACBoardEventMap} K
     * @param {K} type
     * @param {(this: AACBoard, ev: AACBoardEventMap[K]) => any} listener
     * @param {boolean | AddEventListenerOptions} [options]
     */
    addEventListener(type, listener, options) {
        EventTarget.prototype.addEventListener.call(this, type, listener, options);
    }

    /**
     * @param {AACClick} e
     */
    #runActions(e, actions, button) {
        let proms = []
        for (const action of actions) {
            if (action.mode in this.#ACTION_SET) {
                debug.log("action " + action.mode, action.value, this.historyString);
                const prom = this.#ACTION_SET[action.mode].call(this, e, action.value, button);
                if (prom instanceof Promise) {
                    proms.push(prom);
                }
            }
        }
        return Promise.all(proms);
    }

    /**
     * @param {AACClick} e
     */
    async #onButtonClick(e) {
        const {element, button} = e;
        const {load_board, allActions} = button;
        stopPlayingSounds();
        debug.logStart("button click", button.id, button)
        let gotoProm = null;
        if (load_board) {
            const id = load_board.getDataURL();
            gotoProm = this.gotoBoard(id, e);
            debug.log("gotoBoard", id, this.historyString);
        }
        let actionPorm = this.#runActions(e, allActions, button);
        debug.logEnd();
        await e.waitFor(Promise.all([gotoProm, actionPorm]));
    }

    #onStateChange(e, ...changes) {
        this.dispatchEvent(new AACChange(e, changes));
    }

    /**
     * @param {OBBoard<OBButton>} board
     */
    async #loadBoardUtterances(board) {
        const utterances = board.buttons.map(button => button.utterance);
        await loadUtterances(utterances);
    }

    async #getBoardGrid(id) {
        let board = typeof id === "string" ? await this.#manager.getBoard(id) : id;
         if (!(board instanceof OBBoard)) {
            console.warn("Invalid board:", board, id);
        }

        // Retrieve the grid for the current board from the cache,
        // or create a new one if it doesn't exist.
        let grid;
        if (board.id in this.#boardCache && this.#boardCache[board.id].same(board)) {
            // debug.log("Cache hit for board:", board.id);
            grid = this.#boardCache[board.id];
        } else {
            grid = new AACGrid();
            grid.board = board;
            this.#boardCache[board.id] = grid;
        }
        return [board, grid];
    }

    /**
     * @param  {OBBoard|string} board
     */
    async #setBoard(id) {
        const [board, grid] = await this.#getBoardGrid(id);
        if (this.#renderedBoardID !== board.id) {
            let {columns, rows} = board.grid;

            // The desired number of rows for the root grid is set 
            // based on the board's grid.
            this.#rootGrid.desiredRows = rows; 

            // The actual number of rows for the root grid 
            // is adjusted to ensure a minimum size for the top
            // controls area (i.e. 1/4 of the screen height)
            rows = Math.max(rows + 1, 4);
            columns = Math.max(columns);

            // Compute the number of lines for the textarea 
            // based on the number of rows in the board's grid.
            // 1 - 3: 4 lines
            // 4 - 6: 3 lines
            // 7 and above: 2 lines
            let lines = rows == 4 ? 4 : (rows < 8 ? 3 : 2);
            this.#controlsGrid.style.setProperty("--lines", lines);

            // Clear the root grid and set its size based 
            // on the computed rows and columns.
            this.#rootGrid.innerHTML = "";
            this.#rootGrid.size = [rows, columns];

            // Determine if the search button and backspace 
            // should take up half a button's width.
            let halfButton = columns < 8 && this.showSearchButton;

            // Compute the total number of columns for the controls area.
            let cc = Math.max(columns, 5);
            cc *= (halfButton ? 2 : 1)
            this.#rootGrid.topCols = cc;
            
            // Set the size of the controls 
            // grid based on the computed columns.
            this.#controlsGrid.size = [1, cc];

            // Add the controls grid to the root grid.
            this.#rootGrid.add(this.#controlsGrid, 0, [0, columns-1]);

            // Add the close button to the controls grid.
            this.#controlsGrid.add(this.#closeButton, 0, [0, this.showSearchButton?1:0]);

            // Add the backspace and search buttons if it 
            // is enabled.
            let end = cc - 3;
            if (this.showSearchButton) {
                this.#controlsGrid.add(this.#backspaceButton, 0, cc-1);
                this.#controlsGrid.add(this.#searchButton, 0, cc-2);
            } else {
                this.#controlsGrid.add(this.#backspaceButton, 0, cc-1);
                end = cc - 2;
            }   
            // Add the text area card to the controls grid.
            this.#controlsGrid.add(this.#textAreaCard, 0, [this.showSearchButton?2:1, end]);
            
            // Load the utterances for the current board.
            this.#loadBoardUtterances(board);
            
            // Add the board grid to the root grid and update the rendered board ID.
            this.#rootGrid.add(grid, [1, rows-1], [0, columns-1]);
            this.#renderedBoardID = board.id;

            // Force the root grid to resize and update the text area's caret position.
            this.#rootGrid.forceResize();

            await delay(); // Wait for a new animation frame
            this.#textArea.updateCaretPosition(true);

            // Wait for a short delay before continuing.
            await delay(200)
        }
    }

    get historyString() {
        const holdBoard = this.#holdBoard || this.#manager.rootBoardID;
        let historyStr = this.#history.map(id => id === holdBoard ? `[${id}]` : id).join(" -> ");
        return historyStr;
    }

    /**
     * @typedef {(this: AACBoard, e: Event, ...args: any[]) => boolean} ActionHandler
     * @type {Object.<string, ActionHandler>}
     */
    #ACTION_SET = {
        space(e) {
            this.#textArea.insert(" ");
            this.#onStateChange(e, "text", "caretPosition");
        },

        return(e) {
            debug.log("return", this.historyString);
            return this.gotoBoard(null, e);
        },

        home(e) {
            debug.log("home", this.historyString);
            return this.gotoBoard(this.#manager.rootBoardID, e);
        },

        back(e) {
            debug.log("back", this.historyString);
            this.goBack(e);
        },

        /**  @this {AACBoard} */
        clear(e) {
            this.#textArea.clear();
            this.#onStateChange(e, "text", "caretPosition");

        },

        delete_word(e) {
            this.#textArea.deleteWord();
            this.#onStateChange(e, "text", "caretPosition");
        },

        /**  @this {AACBoard} */
        backspace(e) {
            this.#textArea.backspace();
            this.#onStateChange(e, "text", "caretPosition");
        },

        hold(e) {
            this.#ACTION_SET.hold_page.call(this, e);
        },

        hold_page(e) {
            this.#holdBoard = this.currentBoardID;
            this.#onStateChange(e, "holdBoard");
        },

        append_text(e, s, button) {
            s = s || button.label || "";
            this.#textArea.insert(s);
            this.#onStateChange(e, "text", "caretPosition");
        },

        insert_text(e, s, button) {
            s = s || button.label || "";

            let charBeforeCursor = this.#textArea.valueUpToCaret;
            let charAfterCursor = this.#textArea.valueAfterCaret;
            if (charBeforeCursor.length > 0 && !charBeforeCursor.endsWith(" ")) {
                s = " " + s;
            } 
            if (charAfterCursor.length > 0 && !charAfterCursor.startsWith(" ")) {
                s = s + " ";
            }
            this.#textArea.insert(s);
            this.dispatchEvent(new AACInsert(e, s));
            this.#onStateChange(e, "text", "caretPosition");

            speak(button.utterance);
        },

        cursor_left(e) {
            this.#textArea.moveCaret(-1);
            this.#onStateChange(e, "caretPosition");
        },

        /**  @this {AACBoard} */
        cursor_right(e) {
            this.#textArea.moveCaret(1);
            this.#onStateChange(e, "caretPosition");
        },

        /**  @this {AACBoard} */
        cursor_down(e) {
            this.#textArea.moveCaretVertically(1);
            this.#onStateChange(e, "caretPosition");
        },

        /**  @this {AACBoard} */
        cursor_up(e) {
            this.#textArea.moveCaretVertically(-1);
            this.#onStateChange(e, "caretPosition");
        },

        speak(e) {
            const utterances = [this.#textArea.value];
            loadUtterances(utterances);
            for (let utterance of utterances) {
                speak(utterance);
            }
        },

        open_youtube(e, value) {
            if (value) {
                e.waitFor(this.openYouTube(value[0]))
                this.#onStateChange(e, "videoPlayer")
            }
        },

        custom_audio(e,value) {
            if (value) playSound(value[0])
        },

        speak_last_word(e) {
            const {valueUpToCaret, valueAfterCaret} = this.#textArea;
            if (valueUpToCaret && valueUpToCaret.length > 0) {
                let word = valueUpToCaret.trim().split(" ").pop()

                // Account for case where caret is in the middle of a word
                if (
                    valueAfterCaret 
                    && valueAfterCaret.length > 0 
                    && valueAfterCaret[0] !== " "
                    && valueUpToCaret[valueUpToCaret.length - 1] !== " "
                ) { word += valueAfterCaret.split(" ")[0]; }

                if (word.length > 0) {
                    loadUtterances([word]);
                    speak(word);
                }
            }
        }
    }

    get history() {
        return [...this.#history];
    }

    get currentBoardID() {
        return this.#history[this.#history.length - 1] || this.#manager.rootBoardID;
    }

    get state() {
        return {
            text: this.#textArea.value,
            history: [...this.#history],
            holdBoard: this.#holdBoard,
            caretPosition: this.#textArea.caretPosition || 0,
            videoPlayer: this.#openYouTubeLink
        }
    }

    set state(state) {
        if (state.text !== undefined) {
            this.#textArea.value = state.text;
        }
        if (Array.isArray(state.history)) {
            this.#history = state.history;
            this.#setBoard(this.currentBoardID);
        } 
        if (state.holdBoard !== undefined) {
            this.#holdBoard = state.holdBoard;
        }
        if (state.caretPosition !== undefined) {
            this.#textArea.caretPosition = state.caretPosition;
        }
        if (state.videoPlayer) {
            this.openYouTube(id);
        } else {
            this.closeYouTube();
        }
    }

    set manager(manager) {
        this.#manager = manager;
        this.#history = [manager.rootBoardID];
        this.#holdBoard = null;
        this.#textArea.value = "";
        this.#boardCache = {};
        this.#setBoard(manager.rootBoard)
        this.#onStateChange(new AccessEvent("manager-set"), "history", "holdBoard", "text", "caretPosition");
    }

    get manager() {
        return this.#manager;
    }

    /**
     * @param {string} boardID
     * @param {Event} e
     * @return {Promise} Resolves when the board transition is complete
     */
    async gotoBoard(boardID, e) {
        let transistionPromise = null;
        if (this.#manager) {
            const homeID = this.#manager.rootBoardID;
            
            if (!boardID || typeof boardID !== "string") {
                boardID = this.#holdBoard || homeID;
            }

            transistionPromise = this.#setBoard(boardID);
            if (boardID === homeID) {
                this.#history = [homeID];
                this.#holdBoard = null;
            } else  {
                let i = this.#history.indexOf(boardID);
                if (i === -1) {
                    this.#history.push(boardID);
                } else {
                    this.#history = this.#history.slice(0, i + 1);
                }
            }

            this.#onStateChange(e, "history", "holdBoard");
        } else {
            console.warn("No board manager set");
        }

        return transistionPromise;
    }

    /**
     * Go back to the last board, clears hold page if the current board is held.
     * @param {Event} e 
     */
    goBack(e) {
        const currentBoard = this.#history[this.#history.length - 1];
        const lastBoard = this.#history[this.#history.length - 2];
        if (currentBoard == this.#holdBoard) {
            this.#holdBoard = null;
        }
        this.gotoBoard(lastBoard, e);
    }
    
    static get usedStyleSheets() {
        return [
            import.meta.resolve("./ICSS_Icons/icons.css"),
            import.meta.resolve("./aac-style.css"),
            ...GridIcon.usedStyleSheets,
            ...AccessTextarea.usedStyleSheets,
        ];
    }
}

class AACGridWrapper extends ShadowElement {
    constructor(el) {
        super(el, "aac-grid-wrapper");
    }

    set board(board) {
        this.root.innerHTML = "";
        const grid = new AACGrid();
        grid.board = board;
        this.root.appendChild(grid);
    }

    static get usedStyleSheets() {
        return AACBoard.usedStyleSheets;
    }
}
export { AACBoard, AACGrid, AACGridWrapper, AACButton, AACClick, AACChange, AACInsert }
