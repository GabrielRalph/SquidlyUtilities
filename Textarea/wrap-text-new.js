
const HAS_SEGMENTER = typeof Intl !== "undefined" && typeof Intl.Segmenter === "function";
const WORD_SEGMENTER = HAS_SEGMENTER ? new Intl.Segmenter(undefined, { granularity: "word" }) : null;
const GRAPHEME_SEGMENTER = HAS_SEGMENTER ? new Intl.Segmenter(undefined, { granularity: "grapheme" }) : null;

/**
 * Scripts that browsers may break between any two characters
 * (CSS `word-break: normal`), i.e. no spaces are needed to wrap.
 */
const BREAK_ANYWHERE = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}]/u;

/**
 * Characters that may not start a line (Japanese kinsoku + closing punctuation).
 * These are kept on the same line as the character before them.
 */
const NO_BREAK_BEFORE = new Set([
    ..."ぁぃぅぇぉっゃゅょゎゕゖァィゥェォッャュョヮヵヶㇰㇱㇲㇳㇴㇵㇶㇷㇸㇹㇺㇻㇼㇽㇾㇿ",
    ..."ー〜～ゝゞヽヾ々〻",
    ..."、。，．・：；？！‼⁇⁈⁉）〕］｝〉》」』】〙〗〟’”｠»",
    ...",.!?:;)]}%"
]);

/**
 * Characters that may not end a line (opening brackets).
 * These are kept on the same line as the character after them.
 */
const NO_BREAK_AFTER = new Set([..."（〔［｛〈《「『【〘〖〝‘“｟«([{"]);

/**
 * Splits a string into grapheme clusters (what a user sees as one character),
 * so that emoji and combining marks are never split apart.
 * @param {string} str
 * @returns {{segment: string, index: number}[]}
 */
function graphemes(str) {
    if (GRAPHEME_SEGMENTER) {
        return [...GRAPHEME_SEGMENTER.segment(str)];
    }
    const res = [];
    let index = 0;
    for (const segment of str) {
        res.push({ segment, index });
        index += segment.length;
    }
    return res;
}

/**
 * Splits text into segments using Intl.Segmenter (word granularity),
 * falling back to a whitespace split if it is unavailable.
 * @param {string} text
 * @returns {{segment: string, index: number}[]}
 */
function wordSegments(text) {
    if (WORD_SEGMENTER) {
        return [...WORD_SEGMENTER.segment(text)];
    }
    return [...text.matchAll(/\s+|\S+/g)].map(m => ({ segment: m[0], index: m.index }));
}

/**
 * Breaks a single line of text (no "\n") into units that cannot be split
 * by the browser's line breaking (unless a unit is wider than the whole line).
 * A line break is allowed between any two units.
 *
 * - Whitespace runs become their own "space" units (these hang at the end of a line).
 * - Text in scripts like Japanese/Chinese/Korean is broken per character, as the
 *   browser does, while respecting the kinsoku rules above.
 * - Other text (e.g. English) is only broken at whitespace.
 * - Scripts without spaces such as Thai are broken at the word boundaries
 *   found by Intl.Segmenter.
 *
 * @param {string} text
 * @returns {{start: number, end: number, space: boolean, anywhere: boolean}[]}
 */
function getBreakUnits(text) {
    const units = [];

    const add = (str, start, anywhere) => {
        const end = start + str.length;
        const prev = units[units.length - 1];
        const canMerge = prev && !prev.space;
        const mustJoin = canMerge && (
            NO_BREAK_BEFORE.has(str[0]) ||
            NO_BREAK_AFTER.has(text[prev.end - 1]) ||
            (!prev.anywhere && !anywhere)  // e.g. "hello" + "," or "don" + "'t"
        );
        if (mustJoin) {
            prev.end = end;
            prev.anywhere = anywhere;
        } else {
            units.push({ start, end, space: false, anywhere });
        }
    };

    for (const { segment, index } of wordSegments(text)) {
        if (/^\s+$/.test(segment)) {
            units.push({ start: index, end: index + segment.length, space: true, anywhere: false });
        } else if (BREAK_ANYWHERE.test(segment)) {
            for (const g of graphemes(segment)) {
                add(g.segment, index + g.index, BREAK_ANYWHERE.test(g.segment));
            }
        } else if (WORD_SEGMENTER && isDictionaryScript(segment)) {
            // Thai, Lao, Khmer, Myanmar: break at the word boundaries the segmenter gives.
            add(segment, index, true);
        } else {
            add(segment, index, false);
        }
    }

    return units;
}

/**
 * Scripts that do not use spaces and are broken by the browser using a dictionary.
 * @param {string} str
 */
function isDictionaryScript(str) {
    return /[\p{Script=Thai}\p{Script=Lao}\p{Script=Khmer}\p{Script=Myanmar}]/u.test(str);
}

/**
 * Wraps a single line of text (no "\n") the same way a textarea does,
 * returning the start and end index of every wrapped line.
 *
 * Whitespace at a wrap point stays at the end of the line (it "hangs" past the
 * edge, as in the browser), so the lines are contiguous: each line's end is the
 * next line's start, and no characters are dropped.
 *
 * @param {string} text the text to wrap (must not contain "\n")
 * @param {number} maxWidth the maximum width of a line
 * @param {CanvasRenderingContext2D} ctx the canvas context used to measure text width
 * @returns {{start: number, end: number}[]}
 */
function wrapTextRanges(text, maxWidth, ctx) {
    const measure = (start, end) => ctx.measureText(text.slice(start, end).trimEnd()).width;

    if (measure(0, text.length) <= maxWidth) {
        return [{ start: 0, end: text.length }];
    }

    const lines = [];
    let lineStart = 0;

    for (const unit of getBreakUnits(text)) {
        // Spaces never cause a wrap, they hang at the end of the line.
        if (unit.space || measure(lineStart, unit.end) <= maxWidth) continue;

        // Wrap before this unit.
        if (unit.start > lineStart) {
            lines.push({ start: lineStart, end: unit.start });
            lineStart = unit.start;
            if (measure(lineStart, unit.end) <= maxWidth) continue;
        }

        // The unit alone is wider than a line (e.g. a very long word),
        // so split it between characters.
        for (const g of graphemes(text.slice(unit.start, unit.end))) {
            const gStart = unit.start + g.index;
            const gEnd = gStart + g.segment.length;
            if (gStart > lineStart && measure(lineStart, gEnd) > maxWidth) {
                lines.push({ start: lineStart, end: gStart });
                lineStart = gStart;
            }
        }
    }

    lines.push({ start: lineStart, end: text.length });
    return lines;
}

/**
 * Wraps text into multiple lines, following the same
 * wrapping algorithm as a textarea (see wrapTextRanges).
 *
 * @param {string} text the text to wrap (must not contain "\n")
 * @param {number} maxWidth the maximum width of a line
 * @param {CanvasRenderingContext2D} ctx the canvas context used to measure text width
 * @returns {string[]} an array of lines that fit within the max width
 */
function wrapText(text, maxWidth, ctx) {
    return wrapTextRanges(text, maxWidth, ctx).map(({ start, end }) => text.slice(start, end).trimEnd());
}

export { wrapText, wrapTextRanges };
