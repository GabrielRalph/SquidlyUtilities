import { zip } from "../zip.js";
import { OBBoard, OBManifest } from "./openboard.js";


/**
 * @param {OBBoard[]} boards 
 * @returns {Object}
 */
async function createOBZ(boards) {
    const manifest = OBManifest.make({
        root: boards[0].id,
        paths: {
            boards: Object.fromEntries(
                boards.map(b => [b.id, `boards/${b.id}.obf`])
            )
        }
    })

    // create files array
    const files = boards.map(b => [
        `boards/${b.id}.obf`, JSON.stringify(b.toJSON())
    ]);
    files.push(["manifest.json", JSON.stringify(manifest)]);

    // zip files
    const obz = await zip(files);

    return obz;
}
