import CARD_RENDERERS from "./card-renderers.js";
import { SvgPlus, Vector } from "../SvgPlus/4.js";
import { Icon } from "../Icons/icons.js";
import "../BGImage/bg-img.js";

/**
 * @typedef {keyof typeof CARD_RENDERERS} CardType
 */


/**
 * GridIconSymbol can be a string or an object defining the icon symbol.
 * If a string, it can be an icon name or a URL.
 * If an object, it can have a 'url' property for the image URL or a 'text' property for text content.
 * @typedef {string | {url: string} | {html: string} | {svg: string} | string[]} IconSymbol
 */


/**
 * @typedef {Object} GridIconOptions
 * @property {CardType} [type] - The card type 
 * @property {string} [colorTheme] - The color theme for the icon
 * @property {string} [accessGroup] - The access group for the icon, used for grouping icons together.
 * @property {string} displayValue - The text to display below the icon.
 * @property {string} [subtitle] - The icon symbol, can be a string or an object with a url.
 * @property {IconSymbol} [symbol] - The icon symbol, see above.
 * @property {boolean} [highlight] - The tooltip text for the icon.
 * @property {boolean} [hidden] - If true, the icon will be hidden.
 * @property {boolean} [disabled] - If true, the icon will be disabled and slightly see through.
 * @property {boolean} [displayOnly] - If true, the icon will not be interactive.
 * @property {Object.<string, any>} [props] - Props for the icon.
 * @property {Object.<string, any>} [styles] - Styles for the icon.
 * @property {Object.<string, Function>} [events] - An object mapping event names to event handler functions.
 */


/** A GridIconSymbol represents the image from a grid icon. */
class GridIconSymbol extends SvgPlus{
    /** @type {IconSymbol} The symbol as last set. */
    #symbol = null;

    /** @type {?"image"|"icon"|"html"} */
    #type = null;

    /** @type {?(string|string[])} The normalised content for the current type. */
    #content = null;

    /**
     * @param {IconSymbol} symbol
     * */
    constructor(symbol) {
        super("div");
        this.class = "symbol";
        this.value = symbol;
    }

    /**
     * Converts a symbol into a [type, content] pair.
     * @param {IconSymbol} symbol
     * @return {[?("image"|"icon"|"html"), ?(string|string[])]}
     */
    static #normalise(symbol) {
        if (Array.isArray(symbol)) {
            return symbol.length > 0 ? ["icon", symbol] : [null, null];
        } else if (typeof symbol === "string") {
            if (/^(https?:|data:|blob:)/.test(symbol)) {
                return ["image", symbol];
            }
            return ["icon", [symbol]];
        } else if (symbol !== null && typeof symbol === "object") {
            if (symbol.url) return ["image", symbol.url];
            if (symbol.html) return ["html", symbol.html];
            if (symbol.svg) return ["html", symbol.svg];
        }
        return [null, null];
    }

    /**
     * @param {?string} type
     * @param {?(string|string[])} content
     * @return {boolean} true if the type/content differs from what is currently rendered.
     */
    #isChange(type, content) {
        if (type !== this.#type) return true;
        if (Array.isArray(content)) {
            const current = this.#content;
            return content.length !== current.length || content.some((v, i) => v !== current[i]);
        }
        return content !== this.#content;
    }

    #render() {
        this.innerHTML = "";
        this.toggleAttribute("icon", this.#type === "icon");
        switch (this.#type) {
            case "image": this.createChild("bg-img", { src: this.#content }); break;
            case "icon":  this.createChild(Icon, {}, ...this.#content); break;
            case "html":  this.innerHTML = this.#content; break;
        }
    }

    /**
     * Sets the symbol, only re-rendering if it differs from the current one.
     * @param {IconSymbol} symbol
     */
    set value(symbol) {
        this.#symbol = symbol ?? null;
        const [type, content] = GridIconSymbol.#normalise(symbol);
        if (this.#isChange(type, content)) {
            this.#type = type;
            this.#content = content;
            this.#render();
        }
    }

    /** @return {IconSymbol} */
    get value() {
        return this.#symbol;
    }
}

class GridCard extends SvgPlus { 
    borderRadiusToCellHeightRatio = 0.05;
    #type = "plain";
    /**
     * @param {HTMLElement|string} el - The element or tag name to create for the grid card.
     * @param {string} type - The type of the grid card.
     * @param {string} colorTheme - The color theme for the grid card.
     */
    constructor(el, type, colorTheme) {
        super(el);
        this.class = "grid-icon";

        this.cardIcon = this.createChild("svg", {class: "card-icon"});
        this.content = this.createChild("div", {class: "content"});

        let rs = new ResizeObserver(this.onresize.bind(this));
        rs.observe(this);
        this.resizeObserver = rs;
        this.type = type;
        this.colorTheme = colorTheme || "white";
    }

    /** 
     * Disables pointer events and applies disabled styles to the icon.
     * @param {boolean} displayOnly 
     * */
    set displayOnly(displayOnly) {
        this.toggleAttribute("i-display-only", displayOnly);
    }

    /** @return {boolean} */
    get displayOnly() {
        return this.hasAttribute("i-display-only");
    }

    /** 
     * Disables the active effect on the icon, which normally changes the icon's appearance when clicked.
     * @param {boolean} type 
     * */
    set disableActiveEffect(disable) {
        this.toggleAttribute("i-disable-active", disable);
    }

    /** @return {boolean} */
    get disableActiveEffect() {
        return this.hasAttribute("i-disable-active");
    }
    
    /** 
     * Disables the hover effect on the icon, which normally changes the icon's appearance when hovered over.
     * @param {boolean} disable */
    set disableHoverEffect(disable) {
        this.toggleAttribute("i-disable-hover", disable);
    }

    /** @return {boolean} */
    get disableHoverEffect() {
        return this.hasAttribute("i-disable-hover");
    }

    /** 
     * Disables the icon, making it non-interactive and applying disabled styles.
     * I.e. slightly see through and no active effect.
     * @param {boolean} disabled */
    set disabled(disabled) {
        this.toggleAttribute("i-disabled", disabled);
        this._disabled = disabled;
    }

    /** @return {boolean} */
    get disabled() {
        return this._disabled;
    }

    /** @param {string} type */
    set type(typeValue) {
        typeValue = typeValue in CARD_RENDERERS ? typeValue : "plain";
        this.cardRenderer = (...a) => CARD_RENDERERS[typeValue](...a)
        this.setAttribute("card", typeValue);
        this.#type = typeValue;
        this.onresize();
    }

    get type(){
        return this.#type
    }

    get colorTheme() {
        return this.getAttribute("color-theme");
    }
    set colorTheme(theme) {
        this.setAttribute("color-theme", theme);
    }

     // Called when the size of the icon changes.
    onresize(e){
        if (!e) {
            e = [{contentRect: this.getBoundingClientRect()}];
        }
        let bbox = e[0]?.contentRect;
        if (bbox) {
            let {width, height} = bbox;
            this.styles = {
              "--width": width + "px",
              "--height": height + "px"
            }
            if (width > 0 && height > 0) {
                let size = new Vector(width, height);
                const [borderRadius, borderWidth] = this.getBorderStyle(width, height);
                const [svg, padTop] = this.cardRenderer(
                    size, 
                    borderWidth,
                    borderRadius
                ) // Recompute the svg content.
                this.cardIcon.props = {
                    viewBox: `0 0 ${size.x} ${size.y}`,      // Update the svg viewBox.
                    content: svg,
                };
                this.styles = {
                    "--top-padding": padTop + "px"
                }
            }
        }
        return [bbox.width, bbox.height];
    }

    /**
     * @param {number} w - The width of the icon.
     * @param {number} h - The height of the icon.
     * 
     * @return {[number, number]} An array containing the border radius and border width.
     */
    getBorderStyle(w, h) {
        let borderRadius = h * this.borderRadiusToCellHeightRatio;
        let width = 4;
        let gridLayout = this.parentElement?.closest("grid-layout");
        if (gridLayout) {
            borderRadius = gridLayout.gridIconBorderRadius;
            width = gridLayout.gridIconBorderWidth;
        } else {
            width = window.innerWidth < 450 ? 2 : 4
        }
        return [borderRadius, width];
    }
    
    static getCardRenderer(type) {
      if (CARD_RENDERERS[type] instanceof Function) {
        return CARD_RENDERERS[type].bind(CARD_RENDERERS);
      }
    }

    static isCardRenderer(type) {
      return CARD_RENDERERS[type] instanceof Function;
    }
}

class TextValue extends SvgPlus {
    constructor() {
        super("div");
    }

    set(value) {
        this.innerHTML = "";
        if (typeof value === "string" && value.length > 0) {
            this.createChild("span").textContent = value;
        }
    }
}

/** A GridIcon represents an item from a topic. */
class GridIcon extends GridCard {
    /** @type {?TextValue} */
    subtitleElement = null;

    /** @type {TextValue} */
    displayValueElement = null;

    /** 
     * @param {GridIconOptions} item 
     * @param {string} accessGroup
     * */
    constructor(item, accessGroup) {
        try {
            super("access-button", item.type, item.colorTheme);
        } catch (e) {
            console.error("Error creating GridIcon with type:", item);
            throw e;
        }
        this.group = accessGroup || item.accessGroup || "default";
        this.item = item;
        this.iconName = item.name || this.group;
    
        // Toggle attribute 'i-hidden' if icon is hidden.
        this.toggleAttribute("i-hidden", !!item.hidden);


        // Add symbol to content box.
        this.symbolElement = this.content.createChild(GridIconSymbol, {}, item.symbol);
        
        // Add text box with display value to content box.
        this.displayValueElement = this.makeDisplayValueElement();
        this.displayValue = item.displayValue || "";

        this.subtitle = item.subtitle;
       
        this.disabled = item.disabled || false;
        this.displayOnly = item.displayOnly || false;

        // label-at-bottom is a valued attribute ("true" | "left" | "right"), see grid-icons.css
        if (item.labelOnBottom) {
            this.setAttribute("label-at-bottom", item.labelOnBottom === true ? "true" : item.labelOnBottom);
        } else {
            this.removeAttribute("label-at-bottom");
        }

        this.highlight = item.highlight || false;

        if ("events" in item) {
            this.events = item.events;
        }

        if ("styles" in item) {
            this.styles = item.styles;
        }

        if ("props" in item) {
            this.props = item.props;
        }
    }

    makeSubtitleElement() {
        return this.content.createChild(TextValue, {class: "subtitle"}, "div");
    }

    makeDisplayValueElement() {
        return this.content.createChild(TextValue, {class: "display-value"}, "div");
    }

    set(item) {
        for (let key of ["symbol", "displayValue", "subtitle", "hidden", "disabled"]) {
            if (key in item) {
                this[key] = item[key];
            }
        }
    }

    

    /** @param {IconSymbol} symbol*/
    set symbol(symbol) {
        this.symbolElement.value = symbol;
    }

    /** @return {IconSymbol} */
    get symbol() {
        return this.symbolElement.value;
    }

    /** @param {boolean} hidden */
    set hidden(hidden) {
        this._hidden = hidden;
        this.toggleAttribute("i-hidden", hidden);
    }

    get hidden() {
        return this._hidden;
    }

    /** @param {string} value */
    set subtitle(value) {
        this._subtitle = value;
        if (value === null || value === undefined) {
            if (this.subtitleElement) {
                this.subtitleElement.remove();
                this.subtitleElement = null;
            }
        } else {
            if (!this.subtitleElement) {
                this.subtitleElement = this.makeSubtitleElement();
            }
            this.subtitleElement.set(value);

        }
    }

    get subtitle() {
        return this._subtitle;
    }   


    /** @param {string} value */
    set displayValue(value) {
        this._displayValue = value;
        this.displayValueElement.set(value);
    }

    get displayValue() {
        return this._displayValue;
    }


    set utterance(text) {
        this.utteranceText = text;
    }

    get utterance() {
        return this.utteranceText;
    }

    async speak() {
        await this.speakUtterance();
    }


    /** Can be used to wait for the grid symbol image to load.
     *  @return {Promise<void>}
     * */ 
    async waitForLoad(){
        if (!this.loaded) {
            await new Promise((r) => this.onload = () => r());
        }
    }
   
    static get usedStyleSheets(){
        return [
            import.meta.resolve("./grid-icons.css"),
            import.meta.resolve("./default-themes.css"),
        ]
    }
}

/**
 * @typedef { [number, number] | [number, number, number, number] | [[number,number],[number,number]] } PositionArgs
 */
function parseCellPosition(rowStart, colStart, rowEnd = rowStart, colEnd = colStart) {
    if (Array.isArray(rowStart) && rowStart.length === 2) {
        [rowStart, rowEnd] = rowStart;
    }

    if (Array.isArray(colStart) && colStart.length === 2) {
        [colStart, colEnd] = colStart;
    }

    if (typeof rowStart === "number" && typeof colStart === "number") {
        rowEnd = typeof rowEnd === "number" ? rowEnd+1 : rowStart;
        colEnd = typeof colEnd === "number" ? colEnd+1 : colStart;

        return [rowStart, colStart, rowEnd, colEnd];
    } else {
        return [null, null, null, null];
    }
}

/**
 * A GridLayout represents a grid of GridIcons.
 * It allows adding GridIcons to specific rows and columns.
 * @extends SvgPlus
*/
class GridLayout extends SvgPlus {
    useAncestorsForResize = true;
    borderRadiusToCellHeightRatio = 0.06;
    minRowsForBorderRadius = 1;

    #gridIconBorderWidth = 2;
    #gridIconBorderRadius = 2;


    #resizeForced = false;

    /**
     * @param {number} rows - Number of rows in the grid.
     * @param {number} cols - Number of columns in the grid.
     */
    constructor(rows, cols) {
        super("grid-layout");
        this.size = [rows, cols];

        this.resizeObserver = new ResizeObserver(this.onresize.bind(this));
        this.resizeObserver.observe(this);
    }

    /**
     * Sets the size of the grid and updates the CSS grid template accordingly.
     * @param {[number, number]} size - An array containing the number of rows and columns, respectively.
     */
    set size([rows, cols]) {
        if (typeof rows === "number" && typeof cols === "number") {
            this.styles = {
                "grid-template-rows": `repeat(${rows}, 1fr)`,
                "grid-template-columns": `repeat(${cols}, 1fr)`,
                "--rows": rows,
                "--cols": cols
            };
        } 
        this._size = [rows, cols];
    }

    get size() {
      return this._size;
    }


    #forceResize() {
        if (!this.#resizeForced) {
            this.#resizeForced = true;
            window.requestAnimationFrame(() => {
                this.onresize();
                this.#resizeForced = false;
            });
        }
    }


    /**
     * @template {ItemType extends SvgPlus} ItemType
     * 
     * Adds an item to the grid at the specified row and column.
     * @param {ItemType} item - The item to add to the grid.
     * @param {PositionArgs} posArgs - The position arguments specifying the row and column to place the item.
     * 
     * @returns {ItemType} The added item.
     */
    add(item, ...posArgs) {
        this.#forceResize();
        if (this.setItemPosition(item, ...posArgs)) {
            this.appendChild(item);
        }

        return item;
    }

    /**
     * Sets the row and column of an item without adding it to the grid.
     * @param {SvgPlus} item
     * @param {PositionArgs} posArgs - The position arguments, same as in add().
     * @returns {boolean} false if the item or position is not valid.
     */
    setItemPosition(item, ...posArgs) {
        let [row, col, rowEnd, colEnd] = parseCellPosition(...posArgs);
        if (!SvgPlus.is(item, SvgPlus) || row === null) return false;
        item.styles = {
            "grid-row-start": row + 1,
            "grid-column-start": col + 1,
            "grid-row-end": rowEnd + 1,
            "grid-column-end": colEnd + 1
        };
        return true;
    }

    /** Creates a child SvgPlus element, sets its properties and appends it to itself
     * @template {IType extends SvgPlus} IType
     * @param {new (...args: any[]) => IType} classDef class definition of the instances to add.
     * @param {ConstructorParameters<new (...args: any[]) => IType>} item the parameter of the class constructor.
     * @param {PositionArgs} posArgs position arguments specifying the row and column to place the item, same as in add().
     * 
     * @returns {IType} The added item.
   */
    addItemInstance(classDef, item, ...posArgs) {
        let instance = new classDef(item);
        return this.add(instance, ...posArgs);
    }

    /**
     * Adds a GridIcon to the grid at the specified row and column.
     * @param {GridIconOptions} item - The options for the GridIcon to add.
     * @param {PositionArgs} posArgs - The position arguments specifying the row and column to place the item, same as in add().
     * @return {GridIcon} The added GridIcon.
     */
    addGridIcon(item, ...posArgs) {
        const gridIcon = new GridIcon(item);
        return this.add(gridIcon, ...posArgs);
    }


    /**
     * @template {SvgPlus[]|SvgPlus[][]} Items
     * Adds multiple items to the grid at the specified starting row and column.
     * The items can be provided as a 2D array, where each sub-array represents a row of items.
     * @param {Items} items - A 2D array of SvgPlus items or a flat array of SvgPlus items.
     * @param {PositionArgs} posArgs - The position arguments specifying the row and column to place the items, same as in add().
     * 
     * @returns {Items} The added items.
     */
    addItems(items, ...posArgs) {
        if (Array.isArray(items)) {
            let valid = false;
            let items2 = items;
            if (items.every(i => SvgPlus.is(i, SvgPlus) || i == null)) {
                items2 = [items];
                valid = true;
            } else {
                valid = items2.every(row => Array.isArray(row) && row.every(i => SvgPlus.is(i, SvgPlus) || i == null));
            }

            if (valid) {
                let [rowStart, colStart] = parseCellPosition(...posArgs);
                items2.forEach((row, r) => {
                    row.forEach((item, c) => {
                        if (item) {
                            this.add(item, rowStart + r, colStart + c);
                        }
                    });
                });
            }
        }
        return items;
    }

    /** Creates a child SvgPlus element, sets its properties and appends it to itself
     * @template {IType extends SvgPlus} IType
     * @param {new (...args: any[]) => IType} classDef class definition of the instances to add.
     * @param {any[] | any[][] } args the first parameter of the class constructor for each instance to create, can be a 2D array where each sub-array represents a row of items.
     * @param {PositionArgs} posArgs position arguments specifying the row and column to place the items, same as in add().
     * 
     * @returns {IType[][]}
     * 
     * Adds multiple instances of a class to the grid at the specified starting row and column.
     * The items can be provided as a 2D array, where each sub-array represents a row of items.
     * @overload
     * @param {new (...args: any[]) => IType} classDef class definition of the instances to add.
     * @param {any[]  } args the first parameter of the class constructor
     * @param {PositionArgs} posArgs position arguments specifying the row and column to place the items, same as in add().
     * @returns {IType[]}
     * 
     * @overload
     * @param {new (...args: any[]) => IType} classDef class definition of the instances to add.
     * @param {any[][]} args the first parameter of the class constructor for each instance to create, can be a 2D array where each sub-array represents a row of items.
     * @param {PositionArgs} posArgs position arguments specifying the row and column to place the items, same as in add().
     * @returns {IType[][]}
     */
    addItemInstances(classDef, items, ...posArgs) {
        let instances = items.map((item, r) => {
            if (item == null) return null;
            else if (Array.isArray(item)) {
                return item.map(i => i == null ? i : new classDef(i, "item-"+r));
            } else {
                return new classDef(item, "item-"+r);
            }
        });
        this.addItems(instances, ...posArgs);
        return instances;
    }

    /**
     * Adds multiple GridIcons to the grid at the specified starting row and column.
     * The items can be provided as a 2D array, where each sub-array represents a row of items.
     * @param {GridIconOptions[][]|GridIconOptions[]} items - A 2D array of GridIcon options or a flat array of GridIcon options.
     * @param {PositionArgs} posArgs - The position arguments specifying the row and column to place the items, same as in add().
     * @return {GridIcon[][]|GridIcon[]} The added GridIcons.
     * 
     * @overload
     * @param {GridIconOptions[]} items - A flat array of GridIcon options.
     * @param {PositionArgs} posArgs - The position arguments specifying the row and column to place the items, same as in add().
     * @return {GridIcon[]} The added GridIcons.
     * 
     * @overload
     * @param {GridIconOptions[][]} items - A 2D array of GridIcon options, where each sub-array represents a row of items.
     * @param {PositionArgs} posArgs - The position arguments specifying the row and column to place the items, same as in add().
     * @return {GridIcon[][]} The added GridIcons.
     */
    addGridIcons(items, ...posArgs) {
        return this.addItemInstances(GridIcon, items, ...posArgs);
    }


    get gridIconBorderWidth() { return this.#gridIconBorderWidth }
    get gridIconBorderRadius() { return this.#gridIconBorderRadius }

    getBorderStyle() {
        return [
            this.clientHeight * this.borderRadiusToCellHeightRatio / Math.max(this.size[0], this.minRowsForBorderRadius),
            Math.min(Math.max(2, Math.ceil(this.clientWidth / 225)), 4)
        ]
    }


    forceResize() {
        this.onresize();
        let recurse = (el) => {
            for (let child of el.children) {
                if (SvgPlus.is(child, GridCard)) {
                    child.onresize();
                } else if (SvgPlus.is(child, GridLayout)) {
                    child.forceResize();
                } else {
                    recurse(child);
                }
            }
        }
        recurse(this);
    }


    onresize() {
        [this.#gridIconBorderRadius, this.#gridIconBorderWidth] = this.getBorderStyle();
        if (this.useAncestorsForResize) {
            const ancestor = this.parentElement?.closest("grid-layout");
            if (ancestor) {
                this.#gridIconBorderRadius = ancestor.gridIconBorderRadius;
                this.#gridIconBorderWidth = ancestor.gridIconBorderWidth;
            }
        }
        this.styles = {
            "--grid-icon-border-radius": `${this.gridIconBorderRadius}px`,
            "--grid-icon-border": `${this.gridIconBorderWidth}px`,
            "--width": `${this.clientWidth}px`,
            "--height": `${this.clientHeight}px`
        }
    }

    static byName(icons) {
        let byName = {};
        for (let row of icons) {
            for (let icon of row) {
                if (icon) {
                    byName[icon.iconName] = icon;
                }
            }
        }
        return byName;
    }

    static get usedStyleSheets() {
        return GridIcon.usedStyleSheets;
    }
}

export { GridCard, GridLayout, GridIcon, GridIconSymbol };