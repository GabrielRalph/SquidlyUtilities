import { unzipSync, strFromU8 } from "../zip.js";
import { OBBoard, OBButton } from "./openboard.js";

/**
 * Converts a Grid 3 (.gridset) file into a list of OBBoards.
 *
 * Based on the GridsetProcessor in willwade/AACProcessors
 * (aac_processors/gridset_processor.py), extended with styles, spans,
 * images, word lists and more of the Grid 3 commands.
 *
 * A .gridset is a zip archive laid out roughly like this:
 *
 *   Settings0/settings.xml        <GridSetSettings> with <StartGrid> (the root grid's name)
 *   Settings0/Styles/style.xml    named styles that cells refer to with <BasedOnStyle>
 *   Grids/<grid name>/grid.xml    one <Grid> per page
 *   Grids/<grid name>/*.png       images used by that page's cells
 *
 * A grid.xml looks like:
 *
 *   <Grid>
 *     <GridGuid>...</GridGuid>
 *     <ColumnDefinitions><ColumnDefinition/>...</ColumnDefinitions>
 *     <RowDefinitions><RowDefinition/>...</RowDefinitions>
 *     <Cells>
 *       <Cell X="1" Y="2" ColumnSpan="2">            (X and Y are 0-based and default to 0)
 *         <Content>
 *           <Commands>
 *             <Command ID="Jump.To"><Parameter Key="grid">Food</Parameter></Command>
 *             <Command ID="Action.InsertText"><Parameter Key="text"><p><s><r>hi</r></s></p></Parameter></Command>
 *           </Commands>
 *           <CaptionAndImage><Caption>Food</Caption><Image>food.png</Image></CaptionAndImage>
 *           <Style><BasedOnStyle>Actions</BasedOnStyle><BackColour>#FFCC00FF</BackColour></Style>
 *         </Content>
 *       </Cell>
 *     </Cells>
 *     <WordList><Items><WordListItem><Text>...</Text></WordListItem></Items></WordList>
 *   </Grid>
 *
 * Not converted: symbol-library images (e.g. "[widgit]..."), which aren't stored
 * in the file; sounds; and auto-content cells other than word lists (prediction etc.).
 */

// Same limits as parseOBZ, to guard against zip bombs and huge boards.
const MAX_ENTRY_SIZE = 10 * 1024 * 1024;   // 10 MB per file
const MAX_TOTAL_SIZE = 50 * 1024 * 1024;   // 50 MB across all extracted files
const MAX_BOARDS = 1000;
const MAX_GRID_DIMENSION = 20;

const IMAGE_TYPES = {
    png: "image/png",
    jpg: "image/jpeg",
    jpeg: "image/jpeg",
    gif: "image/gif",
    bmp: "image/bmp",
    webp: "image/webp",
    svg: "image/svg+xml",
};

/**
 * The only error parseGridset throws. Its message is safe to show to the user;
 * the underlying error, if any, is kept on `cause` for logging.
 */
class GridsetError extends Error {
    constructor(message, options) {
        super(message, options);
        this.name = "GridsetError";
    }
}

/* ------------------------------------------------------------------ */
/* XML helpers (plain DOM Level 2 calls so any DOMParser works)        */
/* ------------------------------------------------------------------ */

function parseXML(str, name) {
    const Parser = globalThis.DOMParser;
    if (!Parser) throw new GridsetError("XML parsing is not available in this environment.");
    // Strip a UTF-8 BOM, which some Grid 3 files start with.
    const doc = new Parser().parseFromString(str.replace(/^\uFEFF/, ""), "application/xml");
    if (doc.getElementsByTagName("parsererror").length > 0) {
        throw new GridsetError(`Failed to parse ${name}.`);
    }
    return doc;
}

/** Direct child elements, optionally only those with the given tag name. */
function children(el, tag) {
    if (!el) return [];
    const out = [];
    for (let n = el.firstChild; n; n = n.nextSibling) {
        if (n.nodeType === 1 && (!tag || n.nodeName === tag)) out.push(n);
    }
    return out;
}

function child(el, tag) {
    return children(el, tag)[0] ?? null;
}

/** Follows a path of direct children, e.g. path(cell, "Content", "CaptionAndImage", "Caption"). */
function path(el, ...tags) {
    for (const tag of tags) {
        el = child(el, tag);
        if (!el) return null;
    }
    return el;
}

function textOf(el) {
    const t = el?.textContent?.trim();
    return t ? t : null;
}

/**
 * Reads Grid 3 rich text (<p><s><r>word</r></s><s><r><![CDATA[ ]]></r></s>...</p>).
 * Spaces are stored as their own <r> runs, so the runs are joined as they are.
 */
function richTextOf(el) {
    if (!el) return null;
    const runs = el.getElementsByTagName("r");
    let text = runs.length > 0
        ? Array.from(runs, r => r.textContent).join("")
        : el.textContent;
    text = (text || "").replace(/\s+/g, " ").trim();
    return text || null;
}

function intAttr(el, name, fallback) {
    const n = parseInt(el.getAttribute(name), 10);
    return Number.isFinite(n) ? n : fallback;
}

/* ------------------------------------------------------------------ */
/* Value conversion                                                    */
/* ------------------------------------------------------------------ */

/** Grid 3 colours are #RRGGBBAA. Returns a CSS colour, or null if missing or transparent. */
function gridColour(value) {
    if (!value) return null;
    const m = /^#?([0-9a-f]{6})([0-9a-f]{2})?$/i.exec(value.trim());
    if (!m) return null;
    const alpha = m[2] ? parseInt(m[2], 16) / 255 : 1;
    if (alpha === 0) return null;
    if (alpha === 1) return "#" + m[1].toLowerCase();
    const [r, g, b] = [0, 2, 4].map(i => parseInt(m[1].slice(i, i + 2), 16));
    return `rgba(${r}, ${g}, ${b}, ${Math.round(alpha * 100) / 100})`;
}

function base64(bytes) {
    let bin = "";
    const CHUNK = 0x8000;
    for (let i = 0; i < bytes.length; i += CHUNK) {
        bin += String.fromCharCode.apply(null, bytes.subarray(i, i + CHUNK));
    }
    return btoa(bin);
}

/** Reads width and height from PNG or GIF headers; other formats give 0 x 0. */
function imageSize(bytes, type) {
    const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    if (type === "image/png" && bytes.length >= 24) {
        return [dv.getUint32(16), dv.getUint32(20)];
    }
    if (type === "image/gif" && bytes.length >= 10) {
        return [dv.getUint16(6, true), dv.getUint16(8, true)];
    }
    return [0, 0];
}

/* ------------------------------------------------------------------ */
/* Styles                                                              */
/* ------------------------------------------------------------------ */

const STYLE_FIELDS = ["BackColour", "TileColour", "BorderColour", "FontColour", "FontSize"];

/**
 * Grid 3 font sizes are in points; OB font sizes are named steps. The point size
 * that maps to "medium", and each step's size relative to medium (matching the
 * em sizes in aac-style.css, where medium is 1.2em).
 */
const MEDIUM_FONT_POINTS = 18;
const FONT_SIZE_SCALE = [
    ["tiny", 0.84 / 1.2],
    ["small", 1.02 / 1.2],
    ["medium", 1],
    ["large", 1.8 / 1.2],
    ["huge", 3 / 1.2],
    ["giant", 4.8 / 1.2],
];

/** Maps a Grid 3 point size to the nearest OB font size (compared as ratios), or null. */
function gridFontSize(value) {
    const points = parseFloat(value);
    if (!(points > 0)) return null;
    const ratio = Math.log(points / MEDIUM_FONT_POINTS);
    let best = null;
    for (const [name, scale] of FONT_SIZE_SCALE) {
        const d = Math.abs(Math.log(scale) - ratio);
        if (!best || d < best[1]) best = [name, d];
    }
    return best[0];
}

function readStyleFields(styleEl) {
    const fields = {};
    for (const f of STYLE_FIELDS) {
        const v = textOf(child(styleEl, f));
        if (v) fields[f] = v;
    }
    return fields;
}

/** Reads the named styles from Settings0/Styles/*.xml into {key: fields}. */
function readStyleSheet(doc) {
    const styles = {};
    for (const el of Array.from(doc.getElementsByTagName("Style"))) {
        const key = el.getAttribute("Key") || textOf(child(el, "Key"));
        if (key) styles[key] = readStyleFields(el);
    }
    return styles;
}

/** A cell's style: its <BasedOnStyle> named style, overridden by its own fields. */
function cellStyle(content, styles) {
    const el = child(content, "Style");
    if (!el) return {};
    const based = textOf(child(el, "BasedOnStyle"));
    return { ...(based && styles[based]), ...readStyleFields(el) };
}

/* ------------------------------------------------------------------ */
/* Commands                                                            */
/* ------------------------------------------------------------------ */

function commandParam(command, key) {
    return children(command, "Parameter").find(p => p.getAttribute("Key") === key) ?? null;
}

/**
 * Whether a grid closes itself after a cell is selected: a grid-level
 * <Commands> with Jump.ToggleSelfClosing set to "On".
 */
function isSelfClosing(gridRoot) {
    return children(child(gridRoot, "Commands"), "Command").some(c =>
        c.getAttribute("ID") === "Jump.ToggleSelfClosing" &&
        textOf(commandParam(c, "action")) === "On");
}

/**
 * Converts a cell's <Commands> into OB actions. Commands with no equivalent are skipped.
 *
 * `keepsGridOpen` is true when, in a self-closing grid, selecting the cell would not
 * close the grid: it navigates itself, has Jump.PreventSelfClosing, or changes the
 * self-closing state (e.g. "stay here").
 * @returns {{actions: string[], jumpTo: ?string, vocalization: ?string, keepsGridOpen: boolean}}
 */
function readCommands(content) {
    const result = { actions: [], jumpTo: null, vocalization: null, keepsGridOpen: false };
    let stayHere = false;
    for (const command of children(path(content, "Commands"), "Command")) {
        const id = command.getAttribute("ID");
        switch (id) {
            case "Jump.To":
                result.jumpTo = textOf(commandParam(command, "grid"));
                result.keepsGridOpen = true;
                break;
            case "Jump.Back":
                result.actions.push(":back");
                result.keepsGridOpen = true;
                break;
            case "Jump.Home":
                result.actions.push(":home");
                result.keepsGridOpen = true;
                break;
            case "Jump.PreventSelfClosing":
                result.keepsGridOpen = true;
                break;
            case "Jump.ToggleSelfClosing": {
                // "stay here": turns off self-closing for this grid, i.e. hold this page
                // so that :return comes back here. Alongside Jump.To it only affects the
                // target grid, which the jump handles.
                const action = textOf(commandParam(command, "action"));
                if (action === "Toggle" || action === "Off") stayHere = true;
                result.keepsGridOpen = true;
                break;
            }
            case "Action.InsertText": {
                const text = richTextOf(commandParam(command, "text"));
                result.actions.push("&" + (text || ""));
                break;
            }
            case "Action.InsertCellText":
                // Inserts the cell's caption, which is what an empty insert_text does.
                result.actions.push("&");
                break;
            case "Action.Letter": {
                const letter = textOf(commandParam(command, "letter"));
                if (letter) result.actions.push("+" + letter);
                break;
            }
            case "Action.Space":
                result.actions.push(":space");
                break;
            case "Action.Clear":
                result.actions.push(":clear");
                break;
            case "Action.DeleteWord":
                result.actions.push(":delete_word");
                break;
            case "Action.DeleteLetter":
                result.actions.push(":backspace");
                break;
            case "Action.Speak":
                result.actions.push(":speak");
                break;
            case "Speech.SpeakNow":
            case "Speech.Speak": {
                const text = richTextOf(commandParam(command, "text"));
                if (text) result.vocalization = text;
                break;
            }
            default:
                break;
        }
    }
    // AACBoard runs a button's actions after following its load_board, so a hold
    // alongside a jump would hold the target page instead of this one.
    if (stayHere && !result.jumpTo) result.actions.push(":hold_page");
    return result;
}

/* ------------------------------------------------------------------ */
/* Zip reading                                                         */
/* ------------------------------------------------------------------ */

function unzipGridset(dataBuffer) {
    let total = 0;
    let unzipped;
    try {
        unzipped = unzipSync(dataBuffer, {
            filter: (f) => {
                const name = f.name.toLowerCase();
                const ext = name.split(".").pop();
                if (ext !== "xml" && !(ext in IMAGE_TYPES)) return false;
                if (f.originalSize > MAX_ENTRY_SIZE) throw new GridsetError(`Gridset entry too large: ${f.name}`);
                total += f.originalSize;
                if (total > MAX_TOTAL_SIZE) throw new GridsetError("Gridset contents too large.");
                return true;
            },
        });
    } catch (e) {
        if (e instanceof GridsetError) throw e;
        throw new GridsetError("Invalid gridset file.", { cause: e });
    }

    // Normalise to forward slashes and drop any top-level folder above Grids/ and Settings0/.
    const files = {};
    for (const [key, bytes] of Object.entries(unzipped)) {
        let p = key.replace(/\\/g, "/");
        const m = /(?:^|\/)((?:Grids|Settings\d*)\/.*)$/i.exec(p);
        if (m) p = m[1];
        files[p] = bytes;
    }
    return files;
}

/* ------------------------------------------------------------------ */
/* Main                                                                */
/* ------------------------------------------------------------------ */

/**
 * Parses a Grid 3 .gridset file into OBBoards.
 *
 * Jump.To buttons become `load_board` links to the matching board. The root board
 * (Settings0/settings.xml <StartGrid>) comes first in the list, so the result can be
 * passed straight to createOBZ(boards).
 *
 * Grids larger than 20 x 20 are skipped with a console warning, and links to them are dropped.
 *
 * @param {Uint8Array|ArrayBuffer} dataBuffer - The gridset contents, e.g. from `await file.arrayBuffer()`.
 * @returns {OBBoard[]} The boards, root board first.
 * @throws {GridsetError}
 */
function parseGridset(dataBuffer) {
    if (dataBuffer instanceof ArrayBuffer) {
        dataBuffer = new Uint8Array(dataBuffer);
    }
    if (!(dataBuffer instanceof Uint8Array) || dataBuffer.length === 0) {
        throw new GridsetError("No gridset file provided.");
    }

    const files = unzipGridset(dataBuffer);
    const fileKeys = Object.keys(files);
    const readXML = (key) => parseXML(strFromU8(files[key]), key);

    // --- Settings: start grid and language ---
    let startGrid = null;
    let locale = "en";
    const settingsKey = fileKeys.find(k => /^Settings\d*\/settings\.xml$/i.test(k));
    if (settingsKey) {
        try {
            const settings = readXML(settingsKey).documentElement;
            startGrid = textOf(child(settings, "StartGrid"));
            locale = textOf(child(settings, "Language")) || locale;
        } catch (e) {
            console.warn("Gridset: could not read settings.xml", e);
        }
    }

    // --- Named styles ---
    let styles = {};
    for (const key of fileKeys.filter(k => /^Settings\d*\/Styles\/[^/]+\.xml$/i.test(k))) {
        try {
            styles = { ...styles, ...readStyleSheet(readXML(key)) };
        } catch (e) {
            console.warn(`Gridset: could not read ${key}`, e);
        }
    }

    // --- First pass: find every grid and give it an id, so Jump.To can be resolved ---
    const gridKeys = fileKeys.filter(k => /^Grids\/[^/]+\/grid\.xml$/i.test(k));
    if (gridKeys.length === 0) {
        throw new GridsetError("Gridset contains no grids.");
    }
    if (gridKeys.length > MAX_BOARDS) {
        throw new GridsetError(`Gridset contains more than ${MAX_BOARDS} grids.`);
    }

    const usedIDs = new Set();
    /** @type {{name: string, folder: string, id: string, root: Element, rows: number, columns: number}[]} */
    const grids = [];
    for (const key of gridKeys) {
        const folder = key.split("/")[1];
        let root;
        try {
            root = readXML(key).documentElement;
        } catch (e) {
            console.warn(`Gridset: skipping grid "${folder}"`, e);
            continue;
        }

        let id = textOf(child(root, "GridGuid")) || root.getAttribute("GridGuid");
        if (!id || usedIDs.has(id)) id = OBButton.newID();
        usedIDs.add(id);

        // Size from the row / column definitions, grown to fit any cell that sits outside them.
        let rows = children(child(root, "RowDefinitions"), "RowDefinition").length;
        let columns = children(child(root, "ColumnDefinitions"), "ColumnDefinition").length;
        for (const cell of children(child(root, "Cells"), "Cell")) {
            rows = Math.max(rows, intAttr(cell, "Y", 0) + intAttr(cell, "RowSpan", 1));
            columns = Math.max(columns, intAttr(cell, "X", 0) + intAttr(cell, "ColumnSpan", 1));
        }

        if (rows > MAX_GRID_DIMENSION || columns > MAX_GRID_DIMENSION) {
            console.warn(`Gridset: skipping grid "${folder}", ${rows} x ${columns} is larger than ${MAX_GRID_DIMENSION} x ${MAX_GRID_DIMENSION}.`);
            continue;
        }

        grids.push({
            name: root.getAttribute("Name") || folder,
            folder,
            id,
            root,
            rows: Math.max(rows, 1),
            columns: Math.max(columns, 1),
        });
    }

    // Jump.To refers to grids by name (the folder name); Grid 3 names are case-insensitive.
    const gridByName = new Map();
    for (const g of grids) {
        gridByName.set(g.folder.toLowerCase(), g);
        gridByName.set(g.name.toLowerCase(), g);
    }
    const findGrid = (name) => name ? gridByName.get(name.toLowerCase()) : undefined;

    // --- Second pass: build the boards ---
    const boards = [];
    for (const grid of grids) {
        try {
            boards.push(buildBoard(grid, { files, fileKeys, styles, locale, findGrid }));
        } catch (e) {
            console.warn(`Gridset: skipping grid "${grid.folder}"`, e);
        }
    }

    if (boards.length === 0) {
        throw new GridsetError("No grids in the gridset could be converted.");
    }

    // Root board first.
    const rootGrid = findGrid(startGrid);
    const rootIndex = rootGrid ? boards.findIndex(b => b.id === rootGrid.id) : -1;
    if (rootIndex > 0) {
        boards.unshift(...boards.splice(rootIndex, 1));
    }

    return boards;
}

/**
 * @param {{name: string, folder: string, id: string, root: Element, rows: number, columns: number}} grid
 * @returns {OBBoard}
 */
function buildBoard(grid, { files, fileKeys, styles, locale, findGrid }) {
    const { root, rows, columns, folder } = grid;
    const folderPrefix = `Grids/${folder}/`;
    const order = Array.from({ length: rows }, () => new Array(columns).fill(null));
    const buttons = [];
    const images = [];

    const addImage = (id, fileName, x, y) => {
        // Grid 3 stores a cell's own image in a file named after the cell, and <Image>
        // holds only the rest of the name: ".png" means "X-Y.png", "-0-text-0.jpeg"
        // means "X-Y-0-text-0.jpeg". Anything else is a plain file name.
        if (fileName.startsWith(".") || fileName.startsWith("-")) {
            fileName = `${x}-${y}${fileName}`;
        }
        const wanted = (folderPrefix + fileName).toLowerCase();
        const key = fileKeys.find(k => k.toLowerCase() === wanted);
        if (!key) return null;
        const type = IMAGE_TYPES[key.split(".").pop().toLowerCase()];
        if (!type) return null;
        const bytes = files[key];
        const [width, height] = imageSize(bytes, type);
        images.push({
            id,
            width,
            height,
            content_type: type,
            data: `data:${type};base64,${base64(bytes)}`,
        });
        return id;
    };

    const selfClosing = isSelfClosing(root);

    // Word list items fill the word-list auto-content cells, in reading order.
    const wordList = children(path(root, "WordList", "Items"), "WordListItem");
    let wordIndex = 0;

    const cells = children(child(root, "Cells"), "Cell")
        .map(cell => ({ cell, x: intAttr(cell, "X", 0), y: intAttr(cell, "Y", 0) }))
        .sort((a, b) => a.y - b.y || a.x - b.x);

    for (const { cell, x, y } of cells) {
        const content = child(cell, "Content");
        if (!content) continue;

        const buttonID = `cell_${x}_${y}`;
        const style = cellStyle(content, styles);
        let label = textOf(path(content, "CaptionAndImage", "Caption"));
        let imageFile = textOf(path(content, "CaptionAndImage", "Image"));
        let { actions, jumpTo, vocalization, keepsGridOpen } = readCommands(content);
        const hasCommands = children(child(content, "Commands"), "Command").length > 0;

        const contentType = textOf(child(content, "ContentType"));
        if (contentType === "AutoContent") {
            const subType = textOf(child(content, "ContentSubType"));
            if (subType !== "WordList" || wordIndex >= wordList.length) continue;
            const item = wordList[wordIndex++];
            label = richTextOf(child(item, "Text"));
            imageFile = textOf(child(item, "Image")) || imageFile;
            actions = ["&"];
        } else if (contentType) {
            // Workspace (Grid 3's own message bar) and other special cells: the AAC
            // viewer has its own message bar, so these aren't converted.
            continue;
        } else if (!label && !imageFile && !hasCommands) {
            // Grid 3 doesn't draw cells with no caption, image or commands, even if
            // they have a style, so leave the space empty.
            continue;
        } else if (!hasCommands && label) {
            // Python reference treats a captioned cell with no commands as a speak button.
            // Cells whose commands we can't map (e.g. Settings.Rest*) are left without actions.
            actions.push("&");
        }

        // In a self-closing grid, selecting a cell that does something returns
        // to the previous page, unless the cell keeps the grid open.
        if (selfClosing && !keepsGridOpen && (actions.length > 0 || vocalization)) {
            actions.push(":return");
        }

        let load_board = null;
        if (jumpTo) {
            const target = findGrid(jumpTo);
            if (target) {
                load_board = { id: target.id, name: target.name };
            } else {
                console.warn(`Gridset: grid "${folder}" links to unknown or skipped grid "${jumpTo}".`);
            }
        }

        // Images stored in the gridset sit next to grid.xml. Symbol-library
        // references such as "[widgit]..." aren't in the file, so they are skipped.
        let image_id = null;
        if (imageFile && !imageFile.startsWith("[")) {
            image_id = addImage(`img_${x}_${y}`, imageFile, x, y);
        }

        const button = OBButton.make({
            id: buttonID,
            label,
            vocalization,
            image_id,
            load_board,
            actions,
            background_color: gridColour(style.BackColour) || gridColour(style.TileColour),
            border_color: gridColour(style.BorderColour),
            text_color: gridColour(style.FontColour),
            font_size: gridFontSize(style.FontSize) ?? "medium",
            card_type: load_board ? "folder" : null,
            // Grid 3 marks jump cells with a corner triangle in the border colour;
            // the folder tab plays that role here.
            feature_color: load_board ? gridColour(style.BorderColour) : null,
        });
        if (button.hidden) continue;
        buttons.push(button);

        const colSpan = Math.max(1, intAttr(cell, "ColumnSpan", 1));
        const rowSpan = Math.max(1, intAttr(cell, "RowSpan", 1));
        for (let r = y; r < Math.min(rows, y + rowSpan); r++) {
            for (let c = x; c < Math.min(columns, x + colSpan); c++) {
                order[r][c] = buttonID;
            }
        }
    }

    return OBBoard.make({
        id: grid.id,
        name: grid.name,
        locale,
        grid: { rows, columns, order },
        buttons,
        images,
    });
}

export { parseGridset, GridsetError };
