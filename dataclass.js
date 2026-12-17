import { isEqual, findFirstDifference, array2D } from "./shared.js";
 
class DataClass {
    /**
     * Creates an instance of the class and populates its properties based on the provided arguments object.
    * @template {DataClass} T
    * @this {new() => T}
    * @param {Partial<T>} argsObject
    * @returns {T}
    */
    static make(argsObject) {
        const instance = new this();
        for (const key in instance) {
            if (!(instance[key] instanceof Function)) {
                if (key in argsObject) {
                    let parser = key + "_parser";
                    if (parser in this && this[parser] instanceof Function) {
                        instance[key] = this[parser](argsObject[key]);
                    } else {
                        instance[key] = argsObject[key];
                    }
                } else if (instance[key] === undefined) {
                    throw new Error(`${this.constructor.name}: Missing required property: ${key}`);
                }
            }
        }

        if ("validate" in instance && instance.validate instanceof Function) {
            instance.validate();
        }
        return instance;
    }



    toJSON() {
        let json = {}
        let blank = new this.constructor();
        for (let key in this) {
            let value = this[key];
            if (!(value instanceof Function)) {
                let defaultValue = DataClass.toJSON(blank[key]);
                value = DataClass.toJSON(value);
                if (defaultValue === undefined || !isEqual(value, defaultValue)) {
                    json[key] = value;
                }
            }
        }
        return json;
    }

    static toJSON(object) {
        if (object instanceof DataClass) {
            return object.toJSON();
        } else if (Array.isArray(object)) {
            return object.map(item => this.toJSON(item));
        } else if (object && typeof object === 'object') {
            if (object.toJSON instanceof Function) {
                return object.toJSON();
            } else {
                let json = {};
                for (let key in object) {
                    json[key] = this.toJSON(object[key]);
                }
                return json;
            }
        } else {
            return object;
        }
    }

    same(other) {
        return isEqual(this, other);
    }

    diff(other) {
        return findFirstDifference(this, other);
    }
}


export { DataClass, loadFile, array2D, findFirstDifference };