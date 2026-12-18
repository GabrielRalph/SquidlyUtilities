import { zip, unzipSync, strToU8, strFromU8 } from "../zip.js";
import { OBBoard, OBManifest } from "./openboard.js";

// Limits on what parseOBZ will accept, to guard against zip bombs and huge boards.
const MAX_ENTRY_SIZE = 10 * 1024 * 1024;   // 10 MB per board / manifest file
const MAX_TOTAL_SIZE = 50 * 1024 * 1024;   // 50 MB across all board / manifest files
const MAX_BOARDS = 1000;
const MAX_GRID_DIMENSION = 20;

const isPlainObject = (v) => v !== null && typeof v === "object" && !Array.isArray(v);
const isValidGridDim = (n) => Number.isInteger(n) && n >= 1 && n <= MAX_GRID_DIMENSION;

/**
 * The only error uploadOBZ throws. Its message is safe to show to the user;
 * the underlying error, if any, is kept on `cause` for logging.
 */
class OBZError extends Error {
    constructor(message, options) {
        super(message, options);
        this.name = "OBZError";
    }
}

/**
 * @param {OBBoard[]} boards 
 * @param {string} [rootID] id of the root board, defaults to the first board
 * @returns {Promise<Uint8Array>} the .obz file contents
 */
async function createOBZ(boards, rootID) {

    const paths = Object.fromEntries(
        boards.map(b => [b.id, `boards/${b.id}.obf`])
    )

    const manifest = OBManifest.make({
        root: rootID || boards[0].id,
        paths: {
            boards: paths
        }
    })

    console.log("creating OBZ with", boards.length, "boards")

    // fflate expects { "path/name": Uint8Array }; any other value is treated as a folder
    const files = Object.fromEntries(boards.map(b => {
        const boardJSON = b.toJSON()
        for (const button of boardJSON.buttons) {
            if (button.load_board && button.load_board.id in paths) {
                button.load_board.path = paths[button.load_board.id]
            }
        }
        return [
            `boards/${b.id}.obf`, strToU8(JSON.stringify(boardJSON))
        ];
    }));
    files["manifest.json"] = strToU8(JSON.stringify(manifest));

    return new Promise((resolve, reject) =>
        zip(files, (err, data) => err ? reject(err) : resolve(data))
    );
}



/**
 * Parses the contents of a .obz file.
 * @param {Uint8Array|ArrayBuffer} dataBuffer - The OBZ file contents, e.g. from `await file.arrayBuffer()`.
 * @returns {{manifest: OBManifest, boards: Object.<string, OBBoard>}} The manifest, and the boards keyed by board ID.
 * @throws {OBZError}
 */
function parseOBZ(dataBuffer) {
    if (dataBuffer instanceof ArrayBuffer) {
        dataBuffer = new Uint8Array(dataBuffer);
    }
    if (!(dataBuffer instanceof Uint8Array) || dataBuffer.length === 0) {
        throw new OBZError("No OBZ file provided.");
    }

    // Unzip only the manifest and board files, with size limits to stop zip bombs.
    let unzipped;
    let total = 0;
    try {
        unzipped = unzipSync(dataBuffer, {
            filter: (f) => {
                if (!f.name.endsWith(".json") && !f.name.endsWith(".obf")) return false;
                if (f.originalSize > MAX_ENTRY_SIZE) throw new OBZError(`OBZ entry too large: ${f.name}`);
                total += f.originalSize;
                if (total > MAX_TOTAL_SIZE) throw new OBZError("OBZ contents too large.");
                return true;
            },
        });
    } catch (e) {
        if (e instanceof OBZError) throw e;
        throw new OBZError("Invalid OBZ file.", { cause: e });
    }

    // Zip entries may sit under a top-level folder, so match on whole path segments.
    const fileKeys = Object.keys(unzipped);
    const findFile = (p) => fileKeys.find(key => key === p || key.endsWith("/" + p));

    const manifestFile = findFile("manifest.json");
    if (!manifestFile) {
        throw new OBZError("Manifest file not found in OBZ.");
    }

    let manifest;
    try {
        const manifestJSON = JSON.parse(strFromU8(unzipped[manifestFile]));
        manifest = OBManifest.make(manifestJSON);
    } catch (e) {
        if (e instanceof OBZError) throw e;
        throw new OBZError("Failed to parse manifest.", { cause: e });
    }

    const boardPaths = manifest.paths?.boards;
    const boardEntries = isPlainObject(boardPaths) ? Object.entries(boardPaths) : [];
    if (boardEntries.length === 0) {
        throw new OBZError("OBZ contains no boards.");
    }
    if (boardEntries.length > MAX_BOARDS) {
        throw new OBZError(`OBZ contains more than ${MAX_BOARDS} boards.`);
    }

    if (!manifest.rootID) {
        console.log("no root");
        throw new OBZError("Root board not found in manifest.");
    }


    const boards = {};
    for (const [boardID, boardPath] of boardEntries) {
        if (boardID === "__proto__") {
            throw new OBZError("Invalid board ID in manifest.");
        }
        const boardFile = typeof boardPath === "string" && boardPath.length > 0 ? findFile(boardPath) : undefined;
        if (!boardFile) {
            throw new OBZError(`Board file not found for board ID ${boardID}.`);
        }

        let boardJSON;
        try {
            boardJSON = JSON.parse(strFromU8(unzipped[boardFile]));
        } catch (e) {
            throw new OBZError(`Failed to parse board ${boardID}.`, { cause: e });
        }

        // Check the grid before OBBoard.make, which allocates rows x columns.
        const grid = isPlainObject(boardJSON) ? boardJSON.grid : null;
        if (!isPlainObject(grid) || !isValidGridDim(grid.rows) || !isValidGridDim(grid.columns)) {
            throw new OBZError(`Board ${boardID} must have between 1 and ${MAX_GRID_DIMENSION} rows and columns.`);
        }

        try {
            boards[boardID] = OBBoard.make(boardJSON);
        } catch (e) {
            throw new OBZError(`Failed to parse board ${boardID}.`, { cause: e });
        }
    }

    return {
        manifest,
        boards,
    }
}

export { createOBZ, parseOBZ, OBZError };