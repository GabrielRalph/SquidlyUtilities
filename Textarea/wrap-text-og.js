
/**
 * Splits a sing word into multiple lines if it exceeds the max width.
 * This is used to split long words that cannot fit in the text area, 
 * such as "supercalifragilisticexpialidocious".
 * @param {string} word the word to split
 * @param {number} maxWidth the maximum width of a line
 * @param {CanvasRenderingContext2D} ctx the canvas context used to measure text width
 * @returns {string[]} an array of lines that form the word,
 *  split at appropriate points to fit within the max width.
 */
function splitWord(word, maxWidth, ctx) {
    const letters = [...word];
    const lines = [];
    let currentLine = "";
    for (let i = 0; i < letters.length; i++) {
        const testLine = currentLine + letters[i];
        const width = ctx.measureText(testLine).width;
        if (width > maxWidth) {
            if (currentLine) {
                lines.push(currentLine);
                currentLine = letters[i];
            }
        } else {
            currentLine = testLine;
        }
    }
    if (currentLine) {
        lines.push(currentLine);
    }
    return lines;
}

/**
 * Wrap text breaks text into multiple lines, follwing the same 
 * wrapping algorithm as a text are. 
 * Text is initially split into lines by "\n".
 * If a line exceeds the max width it is split at 
 * the last space character that allows the line 
 * to fit within the max width. If there is no space character, 
 * i.e. a single word exceeds the max width, 
 * the word is split using the splitWord function.
 * 
 * @param {string} text the text to wrap
 * @param {number} maxWidth the maximum width of a line
 * @param {CanvasRenderingContext2D} ctx the canvas context used to measure text width
 * @returns {string[]} an array of lines that fit within the max width
 */
function wrapText(text, maxWidth, ctx) {
    const lines = [];
    const width = ctx.measureText(text).width;

    if (width <= maxWidth) {
        lines.push(text);
    } else {
        let current = "";
        let words = text.split(" ");
    
        let i = 0;
        while (i < words.length) {
            const nextWord = words[i];
            const test = current + (current ? " " : "") + nextWord;
            const width = ctx.measureText(test).width;
            if (width > maxWidth) {
                if (current) {
                    lines.push(current);
                    current = "";
                } else {
                    splitWord(nextWord, maxWidth, ctx).forEach(line => lines.push(line));
                    current = lines.pop();
                    i++;
                }
            } else {
                current = test;
                i ++;
            }
        }
    
        if (current) {
            lines.push(current);
        }
    }

    return lines
}


export { wrapText };