import { zip, strToU8 } from "../zip.js";
import { OBBoard, OBManifest } from "./openboard.js";


/**
 * @param {OBBoard[]} boards 
 * @param {string} [rootID] id of the root board, defaults to the first board
 * @returns {Promise<Uint8Array>} the .obz file contents
 */
async function createOBZ(boards, rootID) {
    const manifest = OBManifest.make({
        root: rootID || boards[0].id,
        paths: {
            boards: Object.fromEntries(
                boards.map(b => [b.id, `boards/${b.id}.obf`])
            )
        }
    })

    console.log("creating OBZ with", boards.length, "boards")

    // fflate expects { "path/name": Uint8Array }; any other value is treated as a folder
    const files = Object.fromEntries(boards.map(b => [
        `boards/${b.id}.obf`, strToU8(JSON.stringify(b))
    ]));
    files["manifest.json"] = strToU8(JSON.stringify(manifest));

    return new Promise((resolve, reject) =>
        zip(files, (err, data) => err ? reject(err) : resolve(data))
    );
}


export { createOBZ };