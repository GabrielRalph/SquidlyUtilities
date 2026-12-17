async function delay(time){
  return new Promise((resolve, reject) => {
    if (time) {
      setTimeout(resolve, time);
    } else {
      window.requestAnimationFrame(resolve);
    }
  })
}



function isEqual(obj1, obj2) {
    if (typeof obj1 !== typeof obj2) return false;
    if (obj1 && obj2 && typeof obj1 === 'object') {
        const keys1 = Object.keys(obj1);
        const keys2 = Object.keys(obj2);
        if (keys1.length !== keys2.length) return false;
        for (let key of keys1) {
            if (!isEqual(obj1[key], obj2[key])) return false;
        }
        return true;
    }
    return obj1 === obj2;
}

/**
 * Creates a deep copy of the given object.
 * @template {Object} T
 * @param {T} obj
 * @returns {Partial<T>} a deep copy of the object
 */
function copy(obj) {
    if (obj && typeof obj === 'object') {
        if (obj.clone instanceof Function || obj.copy instanceof Function) {
            return obj.clone ? obj.clone() : obj.copy();
        }
        const c = Array.isArray(obj) ? [] : {};
        for (let key in obj) {
            c[key] = copy(obj[key]);
        }
        return c;
    }
    return obj;
}

/**
 * Returns the differences between two objects or arrays. If there are no differences, it returns null.
 * If there are differences, it returns an object or array that represents the changes needed to transform oldValue into newValue.
 * If a property in newValue is set to null, it indicates that the property should be deleted from oldValue.
 */
function differences(oldValue, newValue) {
    let change = null;
    if (Array.isArray(oldValue) && Array.isArray(newValue)) {
        const maxLength = Math.max(oldValue.length, newValue.length);
        const diff = [];
        let hasChanges = false;
        for (let i = 0; i < maxLength; i++) {
            if (i >= oldValue.length) {
                diff[i] = newValue[i];
                hasChanges = true;
            } else if (i >= newValue.length) {
                diff[i] = null; // Indicate deletion
                hasChanges = true;
            } else {
                const subDiff = differences(oldValue[i], newValue[i]);
                if (subDiff !== null) {
                    diff[i] = subDiff;
                    hasChanges = true;
                }
            }
        }
        if (hasChanges) {
            change = diff;
        }
    } else if ((oldValue && typeof oldValue === "object") && (newValue && typeof newValue === "object")) {
        const oldKeys = Object.keys(oldValue);
        const newKeys = Object.keys(newValue);
        const allKeys = new Set([...oldKeys, ...newKeys]);
        const diff = {};
        let hasChanges = false;

        for (const key of allKeys) {
            if (!(key in oldValue)) {
                diff[key] = newValue[key];
                hasChanges = true;
            } else if (!(key in newValue)) {
                diff[key] = null; // Indicate deletion
                hasChanges = true;
            } else {
                const subDiff = differences(oldValue[key], newValue[key]);
                if (subDiff !== null) {
                    diff[key] = subDiff;
                    hasChanges = true;
                }
            }
        }
        if (hasChanges) {
            change = diff;
        }
    } else if (oldValue !== newValue) {
        change = newValue;
    }
    return change;
}

/**
 * Updates the target object with the changes from the changes object. 
 * If a property in the changes object is set to null, it will be deleted
 * from the target object. If a property in the changes object is an 
 * object or array, it will recursively update the corresponding
 * property in the target object.
 */
function updateObject(target, changes) {
    let updatedValue;
    if (Array.isArray(target) && Array.isArray(changes)) {
        const updatedArray = target.slice();
        let newLength = target.length;

        for (let i = 0; i < changes.length; i++) {
            if (!Object.prototype.hasOwnProperty.call(changes, i)) {
                continue;
            }

            const change = changes[i];
            if (change === null) {
                delete updatedArray[i];
                if (i === newLength - 1) {
                    while (
                        newLength > 0 &&
                        Object.prototype.hasOwnProperty.call(changes, newLength - 1) &&
                        changes[newLength - 1] === null
                    ) {
                        newLength--;
                    }
                }
            } else {
                updatedArray[i] = (i < target.length)
                    ? updateObject(target[i], change)
                    : change;
                if (i >= newLength) {
                    newLength = i + 1;
                }
            }
        }

        updatedArray.length = newLength;
        updatedValue = updatedArray;
    } else if ((target && typeof target === "object") && (changes && typeof changes === "object")) {
        for (const key in changes) {
            if (changes[key] === null) {
                delete target[key];
            } else if (!(key in target)) {
                target[key] = changes[key];
            } else {
                target[key] = updateObject(target[key], changes[key]);
            }
        }
        updatedValue = target;
    } else {
        updatedValue = changes;
    }

    return updatedValue;
}


function array2D(rows, columns, fillValue = null) {
    let func = fillValue instanceof Function ? fillValue : () => fillValue;
    const order = Array.from({length: rows}, (_, r) => Array.from({length: columns}, (_, c) => fillValue(r, c)));
    return order;
}

function findFirstDifference(obj1, obj2, path = "") {
    if (typeof obj1 !== typeof obj2) {
        return [path, obj1, obj2];
    }

    if (obj1 && obj2 && typeof obj1 === 'object') {
        const keys1 = Object.keys(obj1);
        const keys2 = Object.keys(obj2);
        if (keys1.length !== keys2.length) {
            return [path, obj1, obj2];
        }

        for (let key of keys1) {
            let res = findFirstDifference(obj1[key], obj2[key], path ? `${path}.${key}` : key);
            if (res) return res;
        }
        return null;
    }

    return obj1 === obj2 ? null : [path, obj1, obj2];
}


export { delay, updateObject, differences, isEqual, copy, array2D, findFirstDifference };